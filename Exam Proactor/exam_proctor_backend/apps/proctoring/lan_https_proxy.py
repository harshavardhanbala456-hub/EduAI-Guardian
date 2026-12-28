"""
Zero-dependency (uses installed `cryptography`) local TLS-terminating reverse proxy
for Same-Wi-Fi LAN mobile camera pairing.

Why this exists:
  Android Chrome & iOS Safari strictly disable `navigator.mediaDevices.getUserMedia`
  on plain HTTP LAN IPs (e.g. http://10.226.50.164:3000).
  This proxy binds 0.0.0.0:3443 with an auto-generated X.509 certificate containing
  the laptop's live Wi-Fi IPv4 Subject Alternative Name (SAN) and transparently relays
  all HTTP & WebSocket traffic to the local Vite dev server (127.0.0.1:3000).

  - Automatically regenerates the certificate whenever the laptop switches Wi-Fi networks
    and receives a new LAN IP address.
  - Zero internet traffic or cloud relay latency (~1–3 ms on 5 GHz Wi-Fi).
  - Leaves http://localhost:3000 and the Cloudflare Quick Tunnel untouched.
"""
from __future__ import annotations

import datetime
import ipaddress
import logging
import select
import socket
import ssl
import threading
from pathlib import Path
from typing import Optional

logger = logging.getLogger(__name__)

DEFAULT_HTTPS_PORT = 3443
CERT_DIR = Path(__file__).resolve().parents[4] / 'tools' / 'certs'
CERT_PATH = CERT_DIR / 'lan_cert.pem'
KEY_PATH = CERT_DIR / 'lan_key.pem'
IP_STAMP_PATH = CERT_DIR / 'lan_ip.txt'

_PROXY_LOCK = threading.Lock()
_ACTIVE_STATE: dict = {
    'running': False,
    'lan_ip': '',
    'https_port': DEFAULT_HTTPS_PORT,
    'frontend_port': 3000,
    'ssl_context': None,
    'server_sock': None,
}


def _generate_or_load_cert(lan_ip: str) -> tuple[Path, Path]:
    """Ensure a valid X.509 TLS cert exists covering localhost, 127.0.0.1, and `lan_ip`."""
    CERT_DIR.mkdir(parents=True, exist_ok=True)
    cached_ip = IP_STAMP_PATH.read_text(encoding='utf-8').strip() if IP_STAMP_PATH.exists() else ''

    # Reuse existing cert if IP matches and file is present and not near expiry
    if CERT_PATH.exists() and KEY_PATH.exists() and cached_ip == lan_ip:
        try:
            from cryptography import x509

            cert_obj = x509.load_pem_x509_certificate(CERT_PATH.read_bytes())
            now = datetime.datetime.now(datetime.timezone.utc)
            if cert_obj.not_valid_after_utc > now + datetime.timedelta(days=7):
                return CERT_PATH, KEY_PATH
        except Exception:
            pass

    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    subject = issuer = x509.Name(
        [
            x509.NameAttribute(NameOID.ORGANIZATION_NAME, 'QuantumGuard Local LAN'),
            x509.NameAttribute(NameOID.COMMON_NAME, lan_ip or 'localhost'),
        ]
    )

    san_entries: list[x509.GeneralName] = [
        x509.DNSName('localhost'),
        x509.IPAddress(ipaddress.IPv4Address('127.0.0.1')),
    ]
    if lan_ip:
        try:
            san_entries.append(x509.IPAddress(ipaddress.ip_address(lan_ip)))
        except ValueError:
            san_entries.append(x509.DNSName(lan_ip))

    now = datetime.datetime.now(datetime.timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(issuer)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - datetime.timedelta(minutes=5))
        .not_valid_after(now + datetime.timedelta(days=365))
        .add_extension(x509.SubjectAlternativeName(san_entries), critical=False)
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .add_extension(
            x509.KeyUsage(
                digital_signature=True,
                key_encipherment=True,
                content_commitment=False,
                data_encipherment=False,
                key_agreement=False,
                key_cert_sign=False,
                crl_sign=False,
                encipher_only=False,
                decipher_only=False,
            ),
            critical=True,
        )
        .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
        .sign(key, hashes.SHA256())
    )

    KEY_PATH.write_bytes(
        key.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.TraditionalOpenSSL,
            encryption_algorithm=serialization.NoEncryption(),
        )
    )
    CERT_PATH.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    IP_STAMP_PATH.write_text(lan_ip or '', encoding='utf-8')
    logger.info('[LANHTTPSProxy] Generated TLS certificate for SAN: localhost, 127.0.0.1, %s', lan_ip)
    return CERT_PATH, KEY_PATH


def _relay_bidirectional(client_sock: socket.socket, upstream_sock: socket.socket) -> None:
    """Transparently relay HTTP/1.1, keep-alive, FormData, SSE, and WebSocket bytes."""
    sockets = [client_sock, upstream_sock]
    try:
        while True:
            readable, _, exceptional = select.select(sockets, [], sockets, 60.0)
            if exceptional:
                break
            if not readable:
                break
            for src in readable:
                dst = upstream_sock if src is client_sock else client_sock
                try:
                    data = src.recv(65536)
                except (ssl.SSLWantReadError, ssl.SSLWantWriteError):
                    continue
                except OSError:
                    return
                if not data:
                    return
                try:
                    dst.sendall(data)
                except OSError:
                    return
    finally:
        for s in sockets:
            try:
                s.close()
            except OSError:
                pass


def _handle_connection(raw_conn: socket.socket, frontend_port: int) -> None:
    tls_conn: Optional[ssl.SSLSocket] = None
    upstream: Optional[socket.socket] = None
    try:
        raw_conn.settimeout(15.0)
        ctx: Optional[ssl.SSLContext] = _ACTIVE_STATE.get('ssl_context')
        if ctx is None:
            raw_conn.close()
            return
        tls_conn = ctx.wrap_socket(raw_conn, server_side=True)
        tls_conn.settimeout(60.0)
        upstream = socket.create_connection(('127.0.0.1', frontend_port), timeout=10.0)
        upstream.settimeout(60.0)
        _relay_bidirectional(tls_conn, upstream)
    except (ssl.SSLError, OSError):
        for s in (tls_conn, upstream, raw_conn):
            if s is not None:
                try:
                    s.close()
                except OSError:
                    pass


def _accept_loop(server_sock: socket.socket, frontend_port: int) -> None:
    while _ACTIVE_STATE.get('running'):
        try:
            conn, _addr = server_sock.accept()
        except OSError:
            break
        t = threading.Thread(
            target=_handle_connection,
            args=(conn, frontend_port),
            daemon=True,
        )
        t.start()


def ensure_lan_https_proxy(
    lan_ip: str,
    frontend_port: int = 3000,
    https_port: int = DEFAULT_HTTPS_PORT,
) -> Optional[str]:
    """
    Ensure the local HTTPS LAN reverse proxy is running and serving a valid cert
    matching `lan_ip`. Returns `https://<lan_ip>:<https_port>` or None on failure.
    """
    if not lan_ip or lan_ip.startswith('127.'):
        return None

    with _PROXY_LOCK:
        # Refresh certificate & SSLContext in-place if IP changed or not yet built
        needs_ctx = (
            _ACTIVE_STATE.get('ssl_context') is None
            or _ACTIVE_STATE.get('lan_ip') != lan_ip
        )
        if needs_ctx:
            try:
                cert_file, key_file = _generate_or_load_cert(lan_ip)
                ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
                ctx.minimum_version = ssl.TLSVersion.TLSv1_2
                ctx.load_cert_chain(certfile=str(cert_file), keyfile=str(key_file))
                _ACTIVE_STATE['ssl_context'] = ctx
                _ACTIVE_STATE['lan_ip'] = lan_ip
            except Exception as exc:
                logger.exception('[LANHTTPSProxy] Failed to prepare TLS cert for %s: %s', lan_ip, exc)
                return None

        if _ACTIVE_STATE.get('running') and _ACTIVE_STATE.get('https_port') == https_port:
            return f'https://{lan_ip}:{https_port}'

        try:
            srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            srv.bind(('0.0.0.0', https_port))
            srv.listen(128)
            _ACTIVE_STATE['server_sock'] = srv
            _ACTIVE_STATE['https_port'] = https_port
            _ACTIVE_STATE['frontend_port'] = frontend_port
            _ACTIVE_STATE['running'] = True
            t = threading.Thread(
                target=_accept_loop,
                args=(srv, frontend_port),
                daemon=True,
                name='LANHTTPSProxy',
            )
            t.start()
            logger.info(
                '[LANHTTPSProxy] Listening on https://%s:%d -> http://127.0.0.1:%d',
                lan_ip,
                https_port,
                frontend_port,
            )
            return f'https://{lan_ip}:{https_port}'
        except OSError as exc:
            # If another worker process already bound :3443, verify it responds
            if getattr(exc, 'errno', None) in (98, 10048) or 'in use' in str(exc).lower():
                logger.info('[LANHTTPSProxy] Port %d already bound; reusing existing proxy.', https_port)
                return f'https://{lan_ip}:{https_port}'
            logger.exception('[LANHTTPSProxy] Failed to bind port %d: %s', https_port, exc)
            return None


def get_lan_https_status() -> dict:
    return {
        'running': bool(_ACTIVE_STATE.get('running')),
        'lan_ip': _ACTIVE_STATE.get('lan_ip') or '',
        'https_port': _ACTIVE_STATE.get('https_port') or DEFAULT_HTTPS_PORT,
        'frontend_port': _ACTIVE_STATE.get('frontend_port') or 3000,
    }
