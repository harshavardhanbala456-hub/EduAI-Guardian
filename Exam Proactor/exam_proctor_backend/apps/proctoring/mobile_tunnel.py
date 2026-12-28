"""
Automatic Cloudflare Quick Tunnel manager for Mobile Second Camera Pairing.

Launches `cloudflared tunnel --url http://127.0.0.1:<port>` on demand when the
student generates a QR code so that Android/iOS phones on 5G or Wi-Fi ALWAYS
receive a real, trusted HTTPS URL (zero password prompt, zero throttling,
full camera permission via getUserMedia).
"""
import logging
import os
import re
import shutil
import subprocess
import threading
import time
from pathlib import Path
from typing import Optional

logger = logging.getLogger(__name__)

_TUNNEL_LOCK = threading.Lock()
_TUNNEL_PROC: Optional[subprocess.Popen] = None
_TUNNEL_URL: Optional[str] = None
_TUNNEL_PORT: Optional[int] = None
_URL_REGEX = re.compile(r'https://[a-z0-9-]+\.trycloudflare\.com', re.IGNORECASE)


def find_cloudflared() -> Optional[str]:
    """Locate cloudflared binary in project tools/, PATH, or standard install folders."""
    base_dir = Path(__file__).resolve().parents[4]  # .../QuantumGuard-AI-Learning-Companion-main
    candidates = [
        base_dir / 'tools' / 'cloudflared.exe',
        base_dir / 'tools' / 'cloudflared',
        Path(r'C:\Program Files (x86)\cloudflared\cloudflared.exe'),
        Path(r'C:\Program Files\cloudflared\cloudflared.exe'),
    ]
    for path in candidates:
        if path.exists():
            return str(path)
    return shutil.which('cloudflared')


def get_active_tunnel_url() -> Optional[str]:
    """Return the live cached Cloudflare HTTPS URL if the process is still alive."""
    global _TUNNEL_PROC, _TUNNEL_URL
    if _TUNNEL_PROC is not None and _TUNNEL_PROC.poll() is None and _TUNNEL_URL:
        return _TUNNEL_URL
    return None


def ensure_https_tunnel(port: int = 3000, wait_seconds: float = 18.0) -> Optional[str]:
    """
    Ensure a live Cloudflare Quick Tunnel is running for the given local frontend port.
    Returns the public https://*.trycloudflare.com URL or None if unavailable.
    """
    global _TUNNEL_PROC, _TUNNEL_URL, _TUNNEL_PORT

    with _TUNNEL_LOCK:
        if (
            _TUNNEL_PROC is not None
            and _TUNNEL_PROC.poll() is None
            and _TUNNEL_URL
            and _TUNNEL_PORT == port
        ):
            return _TUNNEL_URL

        exe = find_cloudflared()
        if not exe:
            logger.warning('[MobileTunnel] cloudflared binary not found.')
            return None

        # Clean up any exited process
        if _TUNNEL_PROC is not None:
            try:
                _TUNNEL_PROC.terminate()
            except Exception:
                pass
            _TUNNEL_PROC = None
            _TUNNEL_URL = None

        cmd = [
            exe, 'tunnel',
            '--url', f'http://127.0.0.1:{port}',
            '--no-autoupdate',
        ]
        logger.info('[MobileTunnel] Starting Cloudflare Quick Tunnel: %s', ' '.join(cmd))

        creationflags = 0
        if os.name == 'nt':
            creationflags = getattr(subprocess, 'CREATE_NO_WINDOW', 0)

        try:
            proc = subprocess.Popen(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding='utf-8',
                errors='replace',
                bufsize=1,
                creationflags=creationflags,
            )
        except Exception as exc:
            logger.exception('[MobileTunnel] Failed to launch cloudflared: %s', exc)
            return None

        _TUNNEL_PROC = proc
        _TUNNEL_PORT = port
        found_url: list[str] = []

        def _reader():
            try:
                if not proc.stdout:
                    return
                for line in proc.stdout:
                    m = _URL_REGEX.search(line)
                    if m and not found_url:
                        found_url.append(m.group(0).rstrip('/'))
                        logger.info('[MobileTunnel] Live HTTPS URL ready: %s', found_url[0])
            except Exception:
                pass

        t = threading.Thread(target=_reader, daemon=True)
        t.start()

        deadline = time.time() + wait_seconds
        while time.time() < deadline:
            if found_url:
                _TUNNEL_URL = found_url[0]
                return _TUNNEL_URL
            if proc.poll() is not None:
                logger.warning('[MobileTunnel] cloudflared exited prematurely with code %s', proc.returncode)
                break
            time.sleep(0.25)

        return _TUNNEL_URL
