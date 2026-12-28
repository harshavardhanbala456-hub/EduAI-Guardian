"""
High-speed transient in-memory frame & AI telemetry buffer for authorized live dual-camera monitoring.
Live preview frames and normalized bounding-box telemetry are kept strictly in RAM (never persisted
to disk), carry monotonic sequence numbers so receivers skip duplicates, and auto-expire automatically.
"""
import threading
import time
from typing import Dict, Optional, Tuple

_LOCK = threading.Lock()
_MAX_AGE_SECONDS = 120.0
_TELEMETRY_TTL_SECONDS = 15.0
_SECRET_CACHE_TTL = 60.0

# Structure: { session_id: { 'laptop': (data_url, ts, seq), 'mobile': (data_url, ts, seq) } }
_FRAMES: Dict[int, Dict[str, Tuple[str, float, int]]] = {}
_SEQ_COUNTER: int = 0

# Structure: { session_id: { 'laptop': (telemetry_dict, ts, seq), 'mobile': (telemetry_dict, ts, seq) } }
_TELEMETRY: Dict[int, Dict[str, Tuple[Dict[str, object], float, int]]] = {}
_TEL_SEQ_COUNTER: int = 0

# Lightweight RAM cache mapping mobile_session_secret_hash -> (session_id, cached_at)
_MOBILE_SECRET_CACHE: Dict[str, Tuple[int, float]] = {}

# Ultra-fast transient mobile AI alert channel (RAM only, auto-expires after 12s)
# Structure: { session_id: (alert_dict, ts, seq) }
_MOBILE_ALERTS: Dict[int, Tuple[Dict[str, object], float, int]] = {}
_ALERT_TTL_SECONDS = 12.0
_ALERT_SEQ_COUNTER: int = 0


def set_camera_telemetry(session_id: int, source: str, telemetry: Dict[str, object]) -> int:
    """Store latest normalized bounding-box telemetry & counts for 'laptop' or 'mobile' in RAM."""
    global _TEL_SEQ_COUNTER
    if not telemetry or source not in ('laptop', 'mobile'):
        return 0
    sid = int(session_id)
    now = time.time()
    with _LOCK:
        _TEL_SEQ_COUNTER += 1
        seq = _TEL_SEQ_COUNTER
        payload = dict(telemetry)
        payload['seq'] = seq
        payload['ts'] = now
        payload['source'] = source
        bucket = _TELEMETRY.setdefault(sid, {})
        bucket[source] = (payload, now, seq)
        return seq


def get_camera_telemetry(session_id: int, source: str) -> Optional[Dict[str, object]]:
    """Fetch fresh normalized detection telemetry for a camera stream if within TTL."""
    sid = int(session_id)
    now = time.time()
    with _LOCK:
        bucket = _TELEMETRY.get(sid)
        if not bucket or source not in bucket:
            return None
        payload, ts, _ = bucket[source]
        age = now - ts
        if age > _TELEMETRY_TTL_SECONDS:
            bucket.pop(source, None)
            return None
        out = dict(payload)
        out['age_seconds'] = round(age, 2)
        return out


def set_mobile_live_alert(session_id: int, alert: Optional[Dict[str, object]]) -> int:
    """Publish (or clear when None) an instant mobile detection alert in RAM."""
    global _ALERT_SEQ_COUNTER
    sid = int(session_id)
    now = time.time()
    with _LOCK:
        if alert is None:
            existing = _MOBILE_ALERTS.get(sid)
            # Only clear preliminary "detecting" alerts automatically; keep confirmed/blocked alerts briefly
            if existing and existing[0].get('status') == 'detecting':
                _MOBILE_ALERTS.pop(sid, None)
            return 0
        _ALERT_SEQ_COUNTER += 1
        seq = _ALERT_SEQ_COUNTER
        payload = dict(alert)
        payload['seq'] = seq
        payload['ts'] = now
        _MOBILE_ALERTS[sid] = (payload, now, seq)
        return seq


def get_mobile_live_alert(session_id: int) -> Optional[Dict[str, object]]:
    """Fetch the active mobile live alert for a session if still fresh."""
    sid = int(session_id)
    now = time.time()
    with _LOCK:
        entry = _MOBILE_ALERTS.get(sid)
        if not entry:
            return None
        payload, ts, _ = entry
        if now - ts > _ALERT_TTL_SECONDS:
            _MOBILE_ALERTS.pop(sid, None)
            return None
        return dict(payload)


def cache_mobile_secret(secret_hash: str, session_id: int) -> None:
    if not secret_hash:
        return
    with _LOCK:
        _MOBILE_SECRET_CACHE[secret_hash] = (int(session_id), time.time())


def get_cached_mobile_session(secret_hash: str) -> Optional[int]:
    if not secret_hash:
        return None
    now = time.time()
    with _LOCK:
        entry = _MOBILE_SECRET_CACHE.get(secret_hash)
        if not entry:
            return None
        session_id, cached_at = entry
        if now - cached_at > _SECRET_CACHE_TTL:
            _MOBILE_SECRET_CACHE.pop(secret_hash, None)
            return None
        return session_id


def invalidate_mobile_secret(secret_hash: str) -> None:
    with _LOCK:
        _MOBILE_SECRET_CACHE.pop(secret_hash, None)


def set_live_frame(session_id: int, source: str, data_url: str) -> int:
    global _SEQ_COUNTER
    if not data_url or not data_url.startswith('data:image/'):
        return 0
    # Cap size to avoid excessive memory usage (~350KB base64)
    if len(data_url) > 350_000:
        return 0
    now = time.time()
    with _LOCK:
        _SEQ_COUNTER += 1
        seq = _SEQ_COUNTER
        bucket = _FRAMES.setdefault(int(session_id), {})
        bucket[source] = (data_url, now, seq)
        return seq


def get_live_frame(session_id: int, source: str, since_seq: int = 0) -> Optional[Dict[str, object]]:
    now = time.time()
    with _LOCK:
        bucket = _FRAMES.get(int(session_id))
        if not bucket or source not in bucket:
            return None
        data_url, ts, seq = bucket[source]
        age = now - ts
        if age > _MAX_AGE_SECONDS:
            bucket.pop(source, None)
            return None
        if since_seq and seq <= since_seq:
            return {'changed': False, 'seq': seq, 'age_seconds': round(age, 2)}
        return {
            'changed': True,
            'data_url': data_url,
            'timestamp': ts,
            'seq': seq,
            'age_seconds': round(age, 2),
        }


def clear_session_frames(session_id: int) -> None:
    with _LOCK:
        _FRAMES.pop(int(session_id), None)
        _TELEMETRY.pop(int(session_id), None)
        _MOBILE_ALERTS.pop(int(session_id), None)
        stale_keys = [k for k, (sid, _) in _MOBILE_SECRET_CACHE.items() if sid == int(session_id)]
        for k in stale_keys:
            _MOBILE_SECRET_CACHE.pop(k, None)
