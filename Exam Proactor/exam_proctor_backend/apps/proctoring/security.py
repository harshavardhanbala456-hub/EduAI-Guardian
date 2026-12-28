"""
Security utilities for the AI-Powered Multi-Device Exam Proctoring System.
Handles token hashing, Fernet encryption for facial embeddings, cosine similarity,
and immutable audit logging.
"""
import base64
import hashlib
import json
import math
import secrets
from typing import Any, Dict, List, Optional, Tuple

from cryptography.fernet import Fernet, InvalidToken
from django.conf import settings
from django.utils import timezone


def generate_secure_token(nbytes: int = 32) -> str:
    """Generate a cryptographically secure URL-safe random token."""
    return secrets.token_urlsafe(nbytes)


def hash_token(raw_token: str) -> str:
    """Return SHA-256 hex digest of a raw token. Raw tokens are never stored."""
    return hashlib.sha256(raw_token.encode('utf-8')).hexdigest()


def token_prefix(raw_token: str, length: int = 8) -> str:
    return raw_token[:length]


def _get_fernet() -> Fernet:
    """
    Derive a Fernet key from PROCTORING_ENCRYPTION_KEY env var if provided,
    otherwise derive deterministically from Django SECRET_KEY.
    """
    configured = getattr(settings, 'PROCTORING_ENCRYPTION_KEY', None)
    if configured:
        raw = configured.encode('utf-8')
        try:
            return Fernet(raw)
        except Exception:
            derived = base64.urlsafe_b64encode(hashlib.sha256(raw).digest())
            return Fernet(derived)
    derived = base64.urlsafe_b64encode(hashlib.sha256(settings.SECRET_KEY.encode('utf-8')).digest())
    return Fernet(derived)


def encrypt_json(data: Any) -> str:
    """Encrypt a JSON-serializable payload using Fernet symmetric encryption."""
    f = _get_fernet()
    serialized = json.dumps(data, separators=(',', ':')).encode('utf-8')
    return f.encrypt(serialized).decode('utf-8')


def decrypt_json(ciphertext: str) -> Any:
    """Decrypt a Fernet-encrypted JSON string."""
    f = _get_fernet()
    try:
        plaintext = f.decrypt(ciphertext.encode('utf-8'))
        return json.loads(plaintext.decode('utf-8'))
    except (InvalidToken, ValueError, TypeError) as exc:
        raise ValueError(f"Failed to decrypt sensitive proctoring data: {exc}") from exc


def cosine_similarity(vec_a: List[float], vec_b: List[float]) -> Optional[float]:
    """
    Compute cosine similarity between two numeric descriptor vectors.
    Returns value in [-1, 1], or None if inputs are invalid.
    """
    if not vec_a or not vec_b or len(vec_a) != len(vec_b):
        return None
    try:
        dot = sum(float(a) * float(b) for a, b in zip(vec_a, vec_b))
        norm_a = math.sqrt(sum(float(a) * float(a) for a in vec_a))
        norm_b = math.sqrt(sum(float(b) * float(b) for b in vec_b))
        if norm_a == 0.0 or norm_b == 0.0:
            return None
        return dot / (norm_a * norm_b)
    except (TypeError, ValueError):
        return None


def normalized_euclidean_distance(vec_a: List[float], vec_b: List[float]) -> Optional[float]:
    """Compute RMS Euclidean distance between two facial descriptor vectors."""
    if not vec_a or not vec_b or len(vec_a) != len(vec_b):
        return None
    try:
        sq = sum((float(a) - float(b)) ** 2 for a, b in zip(vec_a, vec_b))
        return math.sqrt(sq / len(vec_a))
    except (TypeError, ValueError):
        return None


def evaluate_face_match(
    reference_vec: List[float],
    live_vec: List[float],
    match_threshold: float = 0.72,
) -> Tuple[str, float, float]:
    """
    Compare a live normalized geometric facial descriptor against a registered one.

    Returns (result, similarity_score, confidence) where result is one of:
    'match' | 'uncertain' | 'mismatch'.

    Uses conservative uncertainty band so uncertain detections never auto-accuse students.
    """
    cos = cosine_similarity(reference_vec, live_vec)
    dist = normalized_euclidean_distance(reference_vec, live_vec)
    if cos is None or dist is None:
        return 'uncertain', 0.0, 0.0

    # Combine sharpened cosine similarity (all geometric ratios are positive,
    # so same-face vectors typically score > 0.96 cosine while distinct shapes drop below 0.90)
    # with RMS Euclidean distance penalty.
    cos_norm = max(0.0, min(1.0, (cos - 0.65) / 0.35))
    dist_score = max(0.0, min(1.0, 1.0 - (dist / 0.14)))
    combined = (0.55 * cos_norm) + (0.45 * dist_score)
    combined = round(max(0.0, min(1.0, combined)), 4)

    effective_match = max(0.50, min(0.95, float(match_threshold)))
    mismatch_cutoff = max(0.25, effective_match - 0.18)

    if combined >= effective_match:
        confidence = round(min(0.99, 0.68 + (combined - effective_match) * 1.1), 4)
        return 'match', combined, confidence
    if combined <= mismatch_cutoff:
        confidence = round(min(0.95, 0.65 + (mismatch_cutoff - combined) * 0.9), 4)
        return 'mismatch', combined, confidence
    # Uncertainty zone: never accuse automatically
    confidence = 0.50
    return 'uncertain', combined, confidence


def get_client_ip(request) -> Optional[str]:
    x_forwarded_for = request.META.get('HTTP_X_FORWARDED_FOR')
    if x_forwarded_for:
        return x_forwarded_for.split(',')[0].strip()
    return request.META.get('REMOTE_ADDR')


def log_audit(
    action: str,
    actor=None,
    session=None,
    resource_type: str = '',
    resource_id: str = '',
    details: Optional[Dict[str, Any]] = None,
    request=None,
):
    """Write an immutable SecurityAuditLog entry without breaking callers on failure."""
    try:
        from .models import SecurityAuditLog
        SecurityAuditLog.objects.create(
            actor=actor if (actor and getattr(actor, 'is_authenticated', False)) else None,
            session=session,
            action=action,
            resource_type=resource_type,
            resource_id=str(resource_id) if resource_id is not None else '',
            details=details or {},
            ip_address=get_client_ip(request) if request else None,
        )
    except Exception:
        pass


def get_or_default_policy(exam=None):
    """Fetch per-exam ProctoringPolicy, falling back to global default or built-in defaults."""
    from .models import ProctoringPolicy
    if exam is not None:
        policy = ProctoringPolicy.objects.filter(exam=exam).first()
        if policy:
            return policy
    global_policy = ProctoringPolicy.objects.filter(exam__isnull=True).first()
    if global_policy:
        return global_policy
    # Return an unsaved default instance so callers always have consistent attributes
    return ProctoringPolicy()


def decode_data_url_image(data_url: str) -> Tuple[bytes, str]:
    """Decode a base64 data URL image into (raw_bytes, file_extension)."""
    if ';base64,' in data_url:
        header, b64 = data_url.split(';base64,', 1)
        ext = header.split('/')[-1].split(';')[0].lower()
        if ext == 'jpeg':
            ext = 'jpg'
        if ext not in ('jpg', 'png', 'webp'):
            ext = 'jpg'
    else:
        b64 = data_url
        ext = 'jpg'
    return base64.b64decode(b64), ext


def enforce_data_retention(days: Optional[int] = None) -> Dict[str, int]:
    """
    Securely delete expired violation snapshots, temporary preview frames,
    stale WebRTC signals, and expired pairing tokens according to retention policy.
    """
    import os
    from datetime import timedelta
    from .models import (
        MobilePairingToken,
        ProctoringViolation,
        WebRTCSignalMessage,
    )

    policy = get_or_default_policy()
    retention_days = int(days if days is not None else policy.data_retention_days or 30)
    cutoff = timezone.now() - timedelta(days=retention_days)

    deleted_snapshots = 0
    old_violations = ProctoringViolation.objects.filter(
        detected_at__lt=cutoff
    ).exclude(evidence_screenshot='')
    for v in old_violations:
        try:
            if v.evidence_screenshot and os.path.isfile(v.evidence_screenshot.path):
                os.remove(v.evidence_screenshot.path)
            v.evidence_screenshot = None
            v.save(update_fields=['evidence_screenshot'])
            deleted_snapshots += 1
        except Exception:
            pass

    signal_cutoff = timezone.now() - timedelta(hours=6)
    deleted_signals, _ = WebRTCSignalMessage.objects.filter(created_at__lt=signal_cutoff).delete()

    token_cutoff = timezone.now() - timedelta(days=7)
    deleted_tokens, _ = MobilePairingToken.objects.filter(expires_at__lt=token_cutoff).delete()

    return {
        'retention_days': retention_days,
        'deleted_snapshots': deleted_snapshots,
        'deleted_signals': deleted_signals,
        'deleted_tokens': deleted_tokens,
    }
