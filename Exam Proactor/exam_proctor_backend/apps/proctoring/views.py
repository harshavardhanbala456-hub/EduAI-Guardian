import json
import logging
import os
import socket
from datetime import timedelta
from urllib.parse import urlparse

from django.core.files.base import ContentFile
from django.db import transaction
from django.db.models import Q
from django.http import FileResponse, Http404
from django.utils import timezone
from rest_framework import status, viewsets
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from exam_proctor_backend.apps.exams.models import Exam, ExamEnrollment, Notification
from .cloud_engine import (
    BOOK_MIN_CONFIDENCE,
    HEADPHONE_MIN_CONFIDENCE,
    PHONE_MIN_CONFIDENCE,
    analyze_proctoring_frame,
    get_cloud_health,
    verify_face_with_v3,
)
from .live_frames import (
    cache_mobile_secret,
    clear_session_frames,
    get_cached_mobile_session,
    get_camera_telemetry,
    get_live_frame,
    get_mobile_live_alert,
    set_camera_telemetry,
    set_live_frame,
    set_mobile_live_alert,
)
from .lan_https_proxy import DEFAULT_HTTPS_PORT, ensure_lan_https_proxy
from .mobile_tunnel import ensure_https_tunnel, get_active_tunnel_url
from .models import (
    ActivityLog,
    CameraConnectionEvent,
    ExamSession,
    FaceVerificationRecord,
    MobilePairingToken,
    ProctoringPolicy,
    ProctoringViolation,
    RegisteredDevice,
    ScreenCapture,
    SecurityAuditLog,
    StudentFaceIdentity,
    WebRTCSignalMessage,
)
from .security import (
    decode_data_url_image,
    decrypt_json,
    encrypt_json,
    enforce_data_retention,
    evaluate_face_match,
    generate_secure_token,
    get_client_ip,
    get_or_default_policy,
    hash_token,
    log_audit,
    token_prefix,
)
from .serializers import (
    ActivityLogSerializer,
    CameraConnectionEventSerializer,
    ExamSessionSerializer,
    FaceVerificationRecordSerializer,
    MobilePairingTokenSerializer,
    ProctoringPolicySerializer,
    ProctoringViolationSerializer,
    RegisteredDeviceSerializer,
    ScreenCaptureSerializer,
    SecurityAuditLogSerializer,
    StudentFaceIdentitySerializer,
)

logger = logging.getLogger(__name__)


def _is_faculty(user) -> bool:
    return bool(user and user.is_authenticated and user.role in ('instructor', 'admin', 'faculty'))


def _violation_alias_group(violation_type: str, description: str = '') -> str:
    vt = str(violation_type or '').lower()
    desc = str(description or '').lower()
    if vt in ('phone_detected', 'mobile_phone', 'gadget_detected') or (
        vt == 'forbidden_item' and any(k in desc for k in ('phone', 'mobile', 'smartphone', 'cell'))
    ):
        return 'phone'
    if vt in ('multiple_people', 'multiple_face'):
        return 'multi_person'
    if vt in ('tab_switch', 'tab_switching', 'fullscreen_exit'):
        return 'tab_focus'
    return vt


def _find_recent_duplicate_violation(enrollment, camera_source: str, violation_type: str, description: str = '', window_seconds: int = 10):
    group = _violation_alias_group(violation_type, description)
    cutoff = timezone.now() - timedelta(seconds=window_seconds)
    recent = ProctoringViolation.objects.filter(
        enrollment=enrollment,
        camera_source=camera_source,
        detected_at__gte=cutoff,
    ).order_by('-detected_at')
    for rv in recent:
        if _violation_alias_group(rv.violation_type, rv.description) == group:
            return rv
    return None


def _save_violation_proof(violation: ProctoringViolation, session: ExamSession, camera_source: str, snapshot_data=None, request_files=None) -> bool:
    """Save explicit violation snapshot or automatically fall back to latest live RAM frame from that camera."""
    try:
        candidate = snapshot_data
        if (not candidate or not isinstance(candidate, str) or ';base64,' not in candidate) and session:
            live = get_live_frame(session.id, camera_source if camera_source in ('laptop', 'mobile') else 'laptop')
            if live and isinstance(live.get('data_url'), str) and ';base64,' in live['data_url']:
                candidate = live['data_url']
        if candidate and isinstance(candidate, str) and ';base64,' in candidate:
            raw_bytes, ext = decode_data_url_image(candidate)
            violation.evidence_screenshot.save(f"proof_{violation.id or 'new'}.{ext}", ContentFile(raw_bytes), save=True)
            return True
        if request_files and 'evidence_screenshot' in request_files:
            violation.evidence_screenshot = request_files['evidence_screenshot']
            violation.save(update_fields=['evidence_screenshot'])
            return True
    except Exception as img_err:
        logger.exception("Failed to save proof image for violation %s (%s): %s", violation.id, camera_source, img_err)
    return False


def _build_session_timeline(session: ExamSession, request=None) -> list:
    """Build a unified, chronological dual-camera proof timeline (laptop + mobile + face checks + rechecks)."""
    enrollment = session.enrollment
    student = enrollment.student
    start_ref = session.session_start

    def _elapsed(ts):
        if not ts or not start_ref:
            return 0
        return int(max(0, (ts - start_ref).total_seconds()))

    items = []

    stu_ref = StudentFaceIdentity.objects.filter(student=student).exclude(reference_image='').first()
    if stu_ref:
        items.append({
            'id': f'ref-{stu_ref.id}',
            'event_kind': 'reference_face',
            'camera_source': 'laptop',
            'title': 'Registered Student Reference Face',
            'description': 'Encrypted baseline identity image used for continuous dual-cam verification.',
            'severity': 'info',
            'confidence': 1.0,
            'timestamp': (stu_ref.updated_at or stu_ref.enrolled_at).isoformat() if (stu_ref.updated_at or stu_ref.enrolled_at) else None,
            'elapsed_seconds': 0,
            'image_url': f'/api/proctoring/student-reference/{student.id}/',
            'review_decision': None,
            'violation_id': None,
        })

    for fv in FaceVerificationRecord.objects.filter(session=session).order_by('timestamp'):
        items.append({
            'id': f'face-{fv.id}',
            'event_kind': 'face_check',
            'camera_source': fv.camera_source if hasattr(fv, 'camera_source') and fv.camera_source else 'laptop',
            'title': f"Face Verification ({fv.verification_phase.replace('_', ' ').title()})",
            'description': f"Result: {fv.result.upper()} • {fv.face_count} face(s) detected",
            'severity': 'high' if fv.result == 'mismatch' else ('medium' if fv.result in ('no_face', 'multiple_faces') else 'ok'),
            'confidence': fv.confidence,
            'timestamp': fv.timestamp.isoformat() if fv.timestamp else None,
            'elapsed_seconds': _elapsed(fv.timestamp),
            'image_url': f'/api/proctoring/face-snapshot/{fv.id}/' if fv.snapshot else None,
            'review_decision': None,
            'violation_id': None,
        })

    for v in ProctoringViolation.objects.filter(enrollment=enrollment).order_by('detected_at'):
        items.append({
            'id': f'viol-{v.id}',
            'event_kind': 'violation',
            'camera_source': v.camera_source or 'laptop',
            'title': v.get_violation_type_display(),
            'description': v.description or '',
            'severity': v.severity,
            'confidence': v.confidence,
            'is_uncertain': v.is_uncertain,
            'timestamp': v.detected_at.isoformat() if v.detected_at else None,
            'elapsed_seconds': _elapsed(v.detected_at),
            'image_url': f'/api/proctoring/evidence/{v.id}/' if v.evidence_screenshot else None,
            'review_decision': v.review_decision,
            'violation_id': v.id,
        })

    if session.recheck_requested_at:
        items.append({
            'id': f'recheck-req-{session.id}',
            'event_kind': 'recheck_requested',
            'camera_source': 'system',
            'title': 'Student Requested Admin Recheck',
            'description': session.recheck_reason or 'Student asked faculty to review the block and restore access.',
            'severity': 'medium',
            'confidence': None,
            'timestamp': session.recheck_requested_at.isoformat(),
            'elapsed_seconds': _elapsed(session.recheck_requested_at),
            'image_url': None,
            'review_decision': session.recheck_status,
            'violation_id': None,
        })

    if session.recheck_reviewed_at:
        items.append({
            'id': f'recheck-rev-{session.id}',
            'event_kind': 'recheck_reviewed',
            'camera_source': 'system',
            'title': f"Admin Recheck {session.recheck_status.title()}",
            'description': session.faculty_remarks or f"Faculty {session.recheck_status} the recheck request.",
            'severity': 'ok' if session.recheck_status == 'approved' else 'high',
            'confidence': None,
            'timestamp': session.recheck_reviewed_at.isoformat(),
            'elapsed_seconds': _elapsed(session.recheck_reviewed_at),
            'image_url': None,
            'review_decision': session.recheck_status,
            'violation_id': None,
        })

    # Keep baseline reference at top, everything else sorted chronologically oldest -> newest
    refs = [it for it in items if it['event_kind'] == 'reference_face']
    rest = sorted(
        [it for it in items if it['event_kind'] != 'reference_face'],
        key=lambda x: x['timestamp'] or '',
    )
    return refs + rest


def _can_manage_exam(user, exam: Exam) -> bool:
    if not user or not user.is_authenticated:
        return False
    if user.role == 'admin':
        return True
    if user.role in ('instructor', 'faculty'):
        return exam.instructor_id == user.id
    return False


def _can_access_session(user, session: ExamSession) -> bool:
    if not user or not user.is_authenticated:
        return False
    if session.enrollment.student_id == user.id:
        return True
    return _can_manage_exam(user, session.enrollment.exam)


def _compute_security_status(session: ExamSession, policy: ProctoringPolicy) -> str:
    """
    Determine a fair, non-accusatory security classification.
    Never marks 'confirmed_violation' solely from AI detections — requires human faculty confirmation.
    """
    if session.faculty_review_status == 'confirmed_violation':
        return 'confirmed_violation'
    if session.faculty_review_status == 'cleared':
        return 'verified'

    violations = ProctoringViolation.objects.filter(enrollment=session.enrollment).exclude(review_decision='dismissed')
    confirmed_count = violations.filter(review_decision='confirmed').count()
    if confirmed_count > 0:
        return 'confirmed_violation'

    high_count = violations.filter(severity='high', is_uncertain=False).count()
    total_count = violations.count()
    if (
        session.faculty_review_status == 'flagged'
        or high_count > 0
        or session.critical_event_count > 0
        or total_count >= (policy.warning_threshold or 3)
        or session.status == 'terminated'
    ):
        return 'requires_review'
    if total_count > 0 or session.warning_count > 0:
        return 'completed_with_warnings'
    return 'verified'


def _notify_faculty(exam: Exam, title: str, message: str, notif_type: str = 'proctoring_alert') -> None:
    try:
        Notification.objects.create(
            user=exam.instructor,
            title=title[:255],
            message=message,
            type=notif_type,
        )
    except Exception as exc:
        logger.warning("Failed to create faculty notification: %s", exc)


def _detect_lan_ip() -> str:
    """Detect the laptop's active Wi-Fi/Ethernet LAN IPv4 address without sending network traffic."""
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(('8.8.8.8', 80))
        ip = s.getsockname()[0]
        s.close()
        if ip and not ip.startswith('127.'):
            return ip
    except Exception:
        pass
    try:
        ip = socket.gethostbyname(socket.gethostname())
        if ip and not ip.startswith('127.'):
            return ip
    except Exception:
        pass
    return ''


def _is_loopback_origin(origin: str) -> bool:
    if not origin:
        return True
    try:
        host = (urlparse(origin).hostname or '').lower()
        return host in ('localhost', '127.0.0.1', '0.0.0.0', '::1', '')
    except Exception:
        return True


def _is_local_port_open(port: int, timeout: float = 0.15) -> bool:
    """Fast loopback probe to confirm a local frontend server is listening before exposing :3443."""
    import socket
    try:
        with socket.create_connection(('127.0.0.1', int(port)), timeout=timeout):
            return True
    except OSError:
        return False


def _get_mobile_pairing_origins(
    requested_origin: str = '',
    auto_start_tunnel: bool = False,
    connection_mode: str = 'auto',
) -> dict:
    """
    Resolve a mobile-reachable pairing origin.
    connection_mode:
      - 'lan': Prefer direct same-Wi-Fi LAN HTTPS (:3443) ONLY when local frontend dev server
               is actually listening on 127.0.0.1:<port>. In hosted Vercel/HTTPS deployments,
               safely stay on the verified public HTTPS origin so phones never hit ERR_CONNECTION_RESET.
      - 'tunnel': Prefer verified HTTPS public origin or Cloudflare Quick Tunnel (Wi-Fi & 5G).
      - 'auto': Prefer verified HTTPS public origin or active Cloudflare tunnel; fall back to LAN IP
                only when a local frontend server is running.
    """
    mode = (connection_mode or 'auto').strip().lower()
    env_public = (os.environ.get('MOBILE_PAIRING_PUBLIC_URL') or '').strip().rstrip('/')
    try:
        from decouple import config as _decouple_cfg
        env_public = env_public or (_decouple_cfg('MOBILE_PAIRING_PUBLIC_URL', default='') or '').strip().rstrip('/')
    except Exception:
        pass

    clean_req = (requested_origin or '').strip().rstrip('/')
    req_is_https_public = bool(clean_req and clean_req.lower().startswith('https://') and not _is_loopback_origin(clean_req))
    req_is_old_lhr = 'lhr.life' in clean_req.lower()

    port = 3000
    if clean_req and not req_is_https_public:
        try:
            parsed = urlparse(clean_req)
            if parsed.port:
                port = parsed.port
        except Exception:
            pass

    # Only probe/start the local LAN HTTPS proxy (:3443 -> 127.0.0.1:3000) when Vite is actually running.
    # When hosted on Vercel (backend-only mode), :3000 is closed and :3443 would cause ERR_CONNECTION_RESET.
    local_frontend_running = _is_local_port_open(port)
    lan_ip = _detect_lan_ip()
    lan_http_url = f'http://{lan_ip}:{port}' if (lan_ip and local_frontend_running) else ''
    lan_https_url = ensure_lan_https_proxy(
        lan_ip=lan_ip,
        frontend_port=port,
        https_port=DEFAULT_HTTPS_PORT,
    ) if (lan_ip and local_frontend_running) else None
    lan_url = lan_https_url or lan_http_url

    active_tunnel = get_active_tunnel_url()
    used_fallback = False

    if req_is_https_public and not req_is_old_lhr and not local_frontend_running:
        # Hosted HTTPS deployment (e.g. Vercel): ALWAYS keep QR on the verified HTTPS frontend origin
        # even if a cached browser tab asks for connection_mode='lan'.
        resolved = clean_req
        effective_mode = 'tunnel'
    elif mode == 'lan':
        if lan_https_url:
            resolved = lan_https_url
            used_fallback = clean_req != lan_https_url
        elif lan_url:
            resolved = lan_url
            used_fallback = clean_req != lan_url
        elif req_is_https_public and not req_is_old_lhr:
            resolved = clean_req
            used_fallback = True
        else:
            resolved = active_tunnel or env_public or clean_req or 'http://localhost:3000'
            used_fallback = True
        effective_mode = 'lan' if (local_frontend_running and resolved == lan_url) else 'tunnel'
    elif req_is_https_public and not req_is_old_lhr:
        resolved = clean_req
        effective_mode = 'tunnel'
    elif active_tunnel:
        resolved = active_tunnel
        used_fallback = True
        effective_mode = 'tunnel'
    elif auto_start_tunnel and local_frontend_running:
        started_tunnel = ensure_https_tunnel(port=port)
        if started_tunnel:
            resolved = started_tunnel
            used_fallback = True
        elif env_public and env_public.lower().startswith('https://') and 'lhr.life' not in env_public.lower():
            resolved = env_public
            used_fallback = True
        elif clean_req and not _is_loopback_origin(clean_req):
            resolved = clean_req
        else:
            resolved = lan_url or 'http://localhost:3000'
            used_fallback = bool(lan_url)
        effective_mode = 'tunnel' if resolved.lower().startswith('https://') else 'auto'
    elif env_public and env_public.lower().startswith('https://') and 'lhr.life' not in env_public.lower():
        resolved = env_public
        used_fallback = True
        effective_mode = 'tunnel'
    elif clean_req and not _is_loopback_origin(clean_req):
        resolved = clean_req
        effective_mode = 'tunnel' if resolved.lower().startswith('https://') else 'auto'
    elif lan_url:
        resolved = lan_url
        used_fallback = True
        effective_mode = 'lan'
    else:
        resolved = clean_req or 'http://localhost:3000'
        effective_mode = 'auto'

    is_https = resolved.lower().startswith('https://')
    note = None
    if _is_loopback_origin(resolved):
        note = 'Could not detect LAN IP or start HTTPS tunnel. Paste a public HTTPS URL so your phone can open the camera.'
    elif not local_frontend_running and is_https:
        note = (
            f'Verified HTTPS mode ({resolved}): works directly on both Wi-Fi and 5G with full phone camera access '
            'and zero certificate warnings.'
        )
    elif effective_mode == 'lan' and is_https:
        note = (
            f'Same Wi-Fi HTTPS mode ({resolved}): direct LAN speed with zero internet relay lag. '
            'Keep laptop & phone on the same Wi-Fi. On first open, your phone may show '
            '"Your connection is not private" once — tap Advanced → Proceed to enable full camera access.'
        )
    elif not is_https:
        note = (
            f'Same Wi-Fi HTTP mode ({resolved}): Android Chrome blocks camera access on plain HTTP. '
            f'Use HTTPS ({lan_https_url or "5G / HTTPS Tunnel"}) or enable '
            f'chrome://flags/#unsafely-treat-insecure-origin-as-secure for {resolved}.'
        )

    return {
        'resolved_origin': resolved,
        'lan_ip': lan_ip,
        'lan_url': lan_url,
        'lan_http_url': lan_http_url,
        'lan_https_enabled': bool(lan_https_url),
        'public_url': active_tunnel or (resolved if is_https and resolved != lan_https_url else env_public),
        'connection_mode': effective_mode,
        'is_https': is_https,
        'used_fallback_lan': used_fallback,
        'mobile_note': note,
    }


def _build_camera_telemetry(result: dict, source: str) -> dict:
    """Compact normalized detection telemetry pushed into RAM so all views render identical boxes."""
    viols = result.get('violations') or {}
    person_cnt = int(result.get('person_count') or 0)
    face_cnt = int(result.get('face_count') or 0)
    laptop_cnt = int(result.get('laptop_count') or 0)
    phone_cnt = int(result.get('phone_count') or 0)
    hp_cnt = int(result.get('headphone_count') or 0)
    mon_cnt = int(result.get('monitor_count') or 0)
    book_cnt = int(result.get('book_count') or (1 if result.get('book_detected') else 0))

    if result.get('identity_checked') and not result.get('identity_uncertain') and not result.get('same_person', True):
        face_status = 'mismatch'
    elif person_cnt > 1 or face_cnt > 1:
        face_status = 'multiple'
    elif person_cnt == 0 and face_cnt == 0:
        face_status = 'absent'
    elif result.get('identity_checked') and result.get('same_person', True):
        face_status = 'verified'
    else:
        face_status = 'checking'

    if phone_cnt > 0:
        ai_status = f"Phone detected ({round(float(result.get('phone_confidence') or 0) * 100)}%)"
    elif hp_cnt > 0:
        ai_status = f"Headphones detected ({round(float(result.get('headphone_confidence') or 0) * 100)}%)"
    elif person_cnt > 1 or face_cnt > 1:
        ai_status = f"{max(person_cnt, face_cnt)} people in frame"
    elif source == 'mobile' and laptop_cnt > 1:
        ai_status = f"{laptop_cnt} laptops detected (1 allowed)"
    elif source == 'mobile' and laptop_cnt == 0:
        ai_status = 'Desk Check: 0 laptops visible (1 required)'
    elif book_cnt > 0:
        ai_status = 'Book/notes detected in desk view'
    elif mon_cnt > 0:
        ai_status = f'Secondary monitor/TV detected ({mon_cnt})'
    elif viols.get('head_turned'):
        ai_status = f"Head turned {str(viols.get('head_pose') or '').upper()}"
    else:
        ai_status = 'Clear • 1 Laptop • 0 Phones • 1 Student' if source == 'mobile' else 'Monitoring • Clear'

    return {
        'frame_w': int(result.get('frame_w') or 0),
        'frame_h': int(result.get('frame_h') or 0),
        'person_count': person_cnt,
        'face_count': face_cnt,
        'laptop_count': laptop_cnt,
        'phone_count': phone_cnt,
        'headphone_count': hp_cnt,
        'monitor_count': mon_cnt,
        'keyboard_count': int(result.get('keyboard_count') or 0),
        'mouse_count': int(result.get('mouse_count') or 0),
        'book_count': book_cnt,
        'remote_count': int(result.get('remote_count') or 0),
        'phone_confidence': float(result.get('phone_confidence') or 0.0),
        'laptop_confidence': float(result.get('laptop_confidence') or 0.0),
        'headphone_confidence': float(result.get('headphone_confidence') or 0.0),
        'head_pose': str(viols.get('head_pose') or 'center'),
        'yaw': float(viols.get('yaw') or 0.0),
        'pitch': float(viols.get('pitch') or 0.0),
        'student_face_status': face_status,
        'ai_status': ai_status,
        'latency_ms': float(result.get('latency_ms') or 0.0),
        'model_version': str(result.get('hf_version') or result.get('model_version') or ''),
        'engine_name': str(result.get('engine_name') or result.get('engine_source') or ''),
        'electronics_items': list(result.get('electronics_items') or []),
        'detections': list(result.get('detections') or []),
        'violations': dict(viols),
        'thresholds': dict(result.get('thresholds') or {}),
        'same_person': bool(result.get('same_person', True)),
        'identity_checked': bool(result.get('identity_checked', False)),
        'identity_uncertain': bool(result.get('identity_uncertain', False)),
    }


def _resolve_student_reference_path(student) -> str:
    try:
        identity = StudentFaceIdentity.objects.filter(student=student).first()
        if identity and identity.reference_image and identity.reference_image.name:
            path = identity.reference_image.path
            if path and os.path.isfile(path):
                return path
    except Exception:
        pass
    return ''


def _policy_to_dict(policy: ProctoringPolicy) -> dict:
    return {
        'id': policy.id,
        'exam': policy.exam_id,
        'warning_threshold': policy.warning_threshold,
        'suspension_threshold': policy.suspension_threshold,
        'absence_grace_seconds': policy.absence_grace_seconds,
        'mobile_disconnect_grace_seconds': policy.mobile_disconnect_grace_seconds,
        'periodic_face_check_seconds': policy.periodic_face_check_seconds,
        'face_match_threshold': policy.face_match_threshold,
        'auto_pause_on_critical': policy.auto_pause_on_critical,
        'auto_terminate_enabled': policy.auto_terminate_enabled,
        'require_mobile_camera': policy.require_mobile_camera,
        'require_device_verification': policy.require_device_verification,
        'require_face_verification': policy.require_face_verification,
        'allow_evidence_snapshots': policy.allow_evidence_snapshots,
        'qr_token_ttl_seconds': policy.qr_token_ttl_seconds,
        'data_retention_days': policy.data_retention_days,
    }


def _compute_violation_breakdown(qs) -> dict:
    return {
        'phone_detected': qs.filter(violation_type__in=('phone_detected', 'mobile_phone', 'gadget_detected')).count(),
        'multiple_people': qs.filter(violation_type__in=('multiple_people', 'multiple_face')).count(),
        'gaze_aversion': qs.filter(violation_type='gaze_aversion').count(),
        'identity_mismatch': qs.filter(violation_type='identity_mismatch').count(),
        'forbidden_item': qs.filter(violation_type__in=('forbidden_item', 'suspicious_environment')).count(),
        'tab_switch': qs.filter(violation_type__in=('tab_switch', 'tab_switching', 'fullscreen_exit')).count(),
        'absence': qs.filter(violation_type__in=('absence', 'no_face', 'partial_face', 'face_covering')).count(),
        'camera_disconnect': qs.filter(violation_type__in=('camera_off', 'laptop_disconnected', 'mobile_disconnected')).count(),
    }


def _evaluate_auto_terminate(session: ExamSession, policy: ProctoringPolicy, request=None) -> bool:
    """
    When countable warnings reach the configured limit (default 5/5), immediately:
    - Block & terminate the exam session with exact timeframe
    - Auto-grade & auto-submit saved MCQ/coding answers on the enrollment
    - Expire mobile pairing tokens & clear transient RAM frames
    - Write immutable audit log and notify faculty
    """
    if session.status == 'terminated':
        return False

    max_violations = max(1, int(policy.suspension_threshold or 5))
    if not policy.auto_terminate_enabled or session.warning_count < max_violations:
        return False

    now = timezone.now()
    enrollment = session.enrollment
    exam = enrollment.exam
    reason = (
        f"Maximum violation limit reached ({session.warning_count}/{max_violations}). "
        "Examination blocked and automatically submitted."
    )

    session.status = 'terminated'
    session.is_paused = True
    session.monitoring_active = False
    if not session.paused_at:
        session.paused_at = now
    session.session_end = now
    session.paused_by_role = 'security_engine'
    session.pause_reason = reason
    session.total_session_duration_seconds = int(
        max(0, (now - session.session_start).total_seconds() - (session.total_paused_seconds or 0))
    )
    session.security_status = _compute_security_status(session, policy)
    session.save(update_fields=[
        'status', 'is_paused', 'monitoring_active', 'paused_at', 'session_end',
        'paused_by_role', 'pause_reason', 'total_session_duration_seconds', 'security_status',
    ])

    # Auto-grade saved answers & mark enrollment completed/blocked/auto-submitted
    try:
        from exam_proctor_backend.apps.questions.models import Question, MCQOption
        from exam_proctor_backend.apps.submissions.models import QuestionSubmission, MCQSubmission, CodingSubmission
        answers = session.saved_answers_json if isinstance(session.saved_answers_json, dict) else {}
        total_earned = 0.0
        for q in Question.objects.filter(exam=exam):
            ans = answers.get(str(q.id))
            qs_rec, _ = QuestionSubmission.objects.get_or_create(enrollment=enrollment, question=q)
            qs_rec.status = 'submitted'
            is_corr = False
            earned = 0.0
            if q.question_type == 'mcq':
                mcq_q = getattr(q, 'mcq', None)
                if mcq_q:
                    mcq_sub, _ = MCQSubmission.objects.get_or_create(submission=qs_rec)
                    if ans:
                        try:
                            opt = MCQOption.objects.get(id=int(str(ans)), mcq_question=mcq_q)
                            mcq_sub.selected_option = opt
                            mcq_sub.save()
                            if opt.is_correct:
                                is_corr = True
                                earned = float(q.marks)
                            else:
                                earned = -float(exam.negative_marking or 0)
                        except Exception:
                            pass
            elif q.question_type == 'coding':
                c_sub, _ = CodingSubmission.objects.get_or_create(submission=qs_rec)
                if ans:
                    c_sub.submitted_code = str(ans)
                    c_sub.save()
            qs_rec.is_correct = is_corr
            qs_rec.marks_obtained = earned
            qs_rec.save()
            total_earned += earned

        total_marks = float(exam.total_marks or 0)
        final_pct = max(0.0, (total_earned / total_marks) * 100.0) if total_marks > 0 else 0.0
        enrollment.score = max(0.0, total_earned)
        enrollment.percentage = round(final_pct, 2)
        enrollment.result = 'pass' if final_pct >= float(exam.passing_marks or 0) else 'fail'
    except Exception as grade_exc:
        logger.warning("Auto-grade during termination failed gracefully: %s", grade_exc)

    enrollment.is_blocked = True
    enrollment.is_auto_submitted = True
    enrollment.status = 'completed'
    enrollment.submitted_at = now
    enrollment.time_taken_seconds = session.total_session_duration_seconds
    enrollment.final_violations = session.total_violations
    enrollment.save(update_fields=[
        'is_blocked', 'is_auto_submitted', 'status', 'submitted_at',
        'time_taken_seconds', 'final_violations', 'score', 'percentage', 'result',
    ])

    MobilePairingToken.objects.filter(session=session, status__in=('pending', 'paired', 'connected')).update(
        status='expired',
        disconnected_at=now,
    )
    clear_session_frames(session.id)

    ActivityLog.objects.create(
        session=session,
        activity_type='security_control',
        description=reason,
        metadata={'warning_count': session.warning_count, 'max_violations': max_violations},
    )
    log_audit(
        action='session_auto_terminated',
        actor=(request.user if request and getattr(request, 'user', None) and request.user.is_authenticated else None),
        session=session,
        resource_type='ExamSession',
        resource_id=session.id,
        details={'warning_count': session.warning_count, 'max_violations': max_violations, 'reason': reason},
        request=request,
    )
    _notify_faculty(
        exam,
        'Exam Auto-Blocked & Submitted (5/5 Violations)',
        f"{enrollment.student.get_full_name() or enrollment.student.username}: {reason}",
    )
    return True


def _recompute_session_metrics(session: ExamSession) -> None:
    enrollment = session.enrollment
    qs = ProctoringViolation.objects.filter(enrollment=enrollment).exclude(review_decision='dismissed')
    total = qs.count()
    high = qs.filter(severity='high', is_uncertain=False).count()
    med = qs.filter(severity='medium', is_uncertain=False).count()
    low = qs.filter(severity='low').count()

    enrollment.total_violations = total
    enrollment.integrity_score = max(0, 100 - (high * 20 + med * 10 + low * 5))
    enrollment.save(update_fields=['total_violations', 'integrity_score'])

    session.total_violations = total
    session.warning_count = qs.filter(is_uncertain=False).count()
    session.critical_event_count = high
    policy = get_or_default_policy(enrollment.exam)
    session.security_status = _compute_security_status(session, policy)
    session.save(update_fields=['total_violations', 'warning_count', 'critical_event_count', 'security_status'])


def _authenticate_mobile_secret(raw_secret: str) -> MobilePairingToken:
    if not raw_secret:
        raise ValueError('Mobile session secret is required.')
    digest = hash_token(raw_secret)
    pairing = (
        MobilePairingToken.objects.select_related('session', 'session__enrollment', 'session__enrollment__exam', 'session__enrollment__student')
        .filter(mobile_session_secret_hash=digest)
        .exclude(status__in=('revoked', 'expired'))
        .first()
    )
    if not pairing:
        raise ValueError('Invalid or revoked mobile pairing session.')
    return pairing


def _apply_heartbeat_staleness(session: ExamSession) -> None:
    now = timezone.now()
    if session.mobile_camera_connected and session.mobile_last_heartbeat:
        if (now - session.mobile_last_heartbeat).total_seconds() > 18:
            session.mobile_camera_connected = False
            session.save(update_fields=['mobile_camera_connected'])
            CameraConnectionEvent.objects.create(
                session=session,
                camera_source='mobile',
                event_type='disconnected',
                details='Mobile camera heartbeat timed out.',
            )


# ─── Device Registration & Verification ──────────────────────────────
class RegisteredDeviceViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = RegisteredDeviceSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        user = self.request.user
        if user.role == 'admin':
            return RegisteredDevice.objects.all()
        if _is_faculty(user):
            return RegisteredDevice.objects.filter(
                student__exam_enrollments__exam__instructor=user
            ).distinct()
        return RegisteredDevice.objects.filter(student=user)

    @action(detail=False, methods=['post'])
    def register(self, request):
        """Register the current laptop and return the raw device secret ONCE."""
        device_name = (request.data.get('device_name') or 'Primary Examination Laptop').strip()[:120]
        platform = (request.data.get('platform') or '').strip()[:100]
        browser_family = (request.data.get('browser_family') or '').strip()[:100]
        screen_signature = (request.data.get('screen_signature') or '').strip()[:80]
        user_agent = (request.META.get('HTTP_USER_AGENT') or '')[:500]
        replace_existing = bool(request.data.get('replace_existing', False))

        raw_token = generate_secure_token(32)
        digest = hash_token(raw_token)
        prefix = token_prefix(raw_token, 8)
        label = " • ".join([p for p in [platform, browser_family] if p]) or 'Registered Laptop'

        with transaction.atomic():
            if replace_existing:
                RegisteredDevice.objects.filter(student=request.user, is_active=True).update(
                    is_active=False,
                    revoked_at=timezone.now(),
                )
            device = RegisteredDevice.objects.create(
                student=request.user,
                device_name=device_name,
                device_label=label,
                token_hash=digest,
                token_prefix=prefix,
                platform=platform,
                browser_family=browser_family,
                screen_signature=screen_signature,
                user_agent=user_agent,
                is_active=True,
                is_verified=True,
                last_verified_at=timezone.now(),
            )

        log_audit(
            action='device_registered',
            actor=request.user,
            resource_type='RegisteredDevice',
            resource_id=device.id,
            details={'device_name': device_name, 'token_prefix': prefix, 'replaced_existing': replace_existing},
            request=request,
        )

        return Response({
            'device': RegisteredDeviceSerializer(device).data,
            'device_token': raw_token,
            'message': 'Device registered securely. Store this token on this device only.',
        }, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=['post'])
    def verify(self, request):
        """Verify an authorized device token and check for unrecognized devices or concurrent sessions."""
        raw_token = (request.data.get('device_token') or '').strip()
        enrollment_id = request.data.get('enrollment_id')
        active_devices = RegisteredDevice.objects.filter(student=request.user, is_active=True)

        if not active_devices.exists():
            return Response({
                'verified': False,
                'status': 'no_device_registered',
                'message': 'No authorized examination laptop is registered to this account yet.',
                'requires_registration': True,
            })

        if not raw_token:
            return Response({
                'verified': False,
                'status': 'unrecognized_device',
                'message': 'Unrecognized device. This browser does not hold an authorized device token.',
                'requires_additional_verification': True,
                'registered_device_count': active_devices.count(),
            })

        digest = hash_token(raw_token)
        device = active_devices.filter(token_hash=digest).first()
        if not device:
            log_audit(
                action='device_verification_failed',
                actor=request.user,
                resource_type='RegisteredDevice',
                details={'reason': 'token_mismatch'},
                request=request,
            )
            return Response({
                'verified': False,
                'status': 'unauthorized_device',
                'message': 'Presented device token does not match any active registered laptop.',
                'requires_additional_verification': True,
            }, status=status.HTTP_403_FORBIDDEN)

        # Check for unauthorized concurrent active sessions on another device
        concurrent = ExamSession.objects.filter(
            enrollment__student=request.user,
            status__in=('active', 'paused', 'resumed'),
        ).exclude(registered_device=device).exclude(registered_device__isnull=True)
        if enrollment_id:
            concurrent = concurrent.exclude(enrollment_id=enrollment_id)

        concurrent_session = concurrent.first()
        if concurrent_session:
            log_audit(
                action='concurrent_session_blocked',
                actor=request.user,
                session=concurrent_session,
                resource_type='ExamSession',
                resource_id=concurrent_session.id,
                details={'other_device_id': concurrent_session.registered_device_id},
                request=request,
            )
            return Response({
                'verified': False,
                'status': 'concurrent_session',
                'message': 'An active examination session is already running on another device.',
            }, status=status.HTTP_409_CONFLICT)

        device.last_verified_at = timezone.now()
        device.requires_reverification = False
        device.save(update_fields=['last_verified_at', 'requires_reverification', 'last_seen_at'])

        log_audit(
            action='device_verified',
            actor=request.user,
            resource_type='RegisteredDevice',
            resource_id=device.id,
            request=request,
        )

        return Response({
            'verified': True,
            'status': 'verified',
            'device': RegisteredDeviceSerializer(device).data,
            'message': 'Authorized examination device verified.',
        })

    @action(detail=True, methods=['post'])
    def revoke(self, request, pk=None):
        device = self.get_object()
        if device.student_id != request.user.id and request.user.role != 'admin':
            return Response({'error': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)

        device.is_active = False
        device.revoked_at = timezone.now()
        device.save(update_fields=['is_active', 'revoked_at'])

        log_audit(
            action='device_revoked',
            actor=request.user,
            resource_type='RegisteredDevice',
            resource_id=device.id,
            request=request,
        )
        return Response({'message': 'Device revoked successfully.', 'device': RegisteredDeviceSerializer(device).data})


# ─── Face Identity Registration (Biometric Consent & Encryption) ─────
@api_view(['GET'])
@permission_classes([IsAuthenticated])
def face_identity_status(request):
    identity = StudentFaceIdentity.objects.filter(student=request.user).first()
    if not identity or not identity.encrypted_descriptor:
        return Response({'enrolled': False, 'identity': None})
    return Response({
        'enrolled': True,
        'identity': StudentFaceIdentitySerializer(identity).data,
    })


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def face_identity_register(request):
    consent_given = bool(request.data.get('consent_given', False))
    descriptor = request.data.get('descriptor')
    reference_image = request.data.get('reference_image')
    model_version = (request.data.get('model_version') or 'mediapipe_facemesh_geo_v1')[:64]

    if not consent_given:
        return Response(
            {'error': 'Explicit biometric consent is required before registering facial identity.'},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if not isinstance(descriptor, list) or len(descriptor) < 12:
        return Response(
            {'error': 'Valid AI facial descriptor vector is required.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    try:
        numeric_descriptor = [float(x) for x in descriptor]
    except (TypeError, ValueError):
        return Response({'error': 'Facial descriptor must contain numeric values.'}, status=status.HTTP_400_BAD_REQUEST)

    encrypted = encrypt_json(numeric_descriptor)
    identity, _ = StudentFaceIdentity.objects.update_or_create(
        student=request.user,
        defaults={
            'encrypted_descriptor': encrypted,
            'model_version': model_version,
            'consent_given': True,
            'consent_timestamp': timezone.now(),
        },
    )

    if reference_image and isinstance(reference_image, str) and reference_image.startswith('data:image/'):
        try:
            raw_bytes, ext = decode_data_url_image(reference_image)
            identity.reference_image.save(f"identity_{request.user.id}.{ext}", ContentFile(raw_bytes), save=True)
        except Exception as exc:
            logger.warning("Failed to save face identity reference image: %s", exc)

    FaceVerificationRecord.objects.create(
        student=request.user,
        verification_phase='enrollment',
        result='match',
        similarity_score=1.0,
        confidence=1.0,
        threshold_used=0.0,
        face_count=1,
        notes='Student facial identity enrolled with explicit consent.',
    )

    log_audit(
        action='face_identity_enrolled',
        actor=request.user,
        resource_type='StudentFaceIdentity',
        resource_id=identity.id,
        details={'model_version': model_version, 'descriptor_len': len(numeric_descriptor)},
        request=request,
    )

    return Response({
        'enrolled': True,
        'identity': StudentFaceIdentitySerializer(identity).data,
        'message': 'Facial identity registered and encrypted securely.',
    }, status=status.HTTP_201_CREATED)


@api_view(['DELETE', 'POST'])
@permission_classes([IsAuthenticated])
def face_identity_delete(request):
    identity = StudentFaceIdentity.objects.filter(student=request.user).first()
    if not identity:
        return Response({'deleted': False, 'message': 'No registered facial identity found.'})
    try:
        if identity.reference_image and os.path.isfile(identity.reference_image.path):
            os.remove(identity.reference_image.path)
    except Exception:
        pass
    identity_id = identity.id
    identity.delete()
    log_audit(
        action='face_identity_deleted',
        actor=request.user,
        resource_type='StudentFaceIdentity',
        resource_id=identity_id,
        request=request,
    )
    return Response({'deleted': True, 'message': 'Biometric facial identity securely deleted.'})


# ─── Proctoring Policies ─────────────────────────────────────────────
@api_view(['GET', 'POST'])
@permission_classes([IsAuthenticated])
def proctoring_policies(request):
    exam_id = request.query_params.get('exam_id') or request.data.get('exam')

    if request.method == 'GET':
        if exam_id:
            exam = Exam.objects.filter(id=exam_id).first()
            if not exam:
                return Response({'error': 'Exam not found.'}, status=status.HTTP_404_NOT_FOUND)
            policy = get_or_default_policy(exam)
            return Response(_policy_to_dict(policy))
        policy = get_or_default_policy()
        return Response(_policy_to_dict(policy))

    if not _is_faculty(request.user):
        return Response({'error': 'Only faculty or administrators can modify proctoring policies.'}, status=status.HTTP_403_FORBIDDEN)

    exam = None
    if exam_id:
        exam = Exam.objects.filter(id=exam_id).first()
        if not exam:
            return Response({'error': 'Exam not found.'}, status=status.HTTP_404_NOT_FOUND)
        if not _can_manage_exam(request.user, exam):
            return Response({'error': 'You are not authorized to configure policies for this exam.'}, status=status.HTTP_403_FORBIDDEN)

    allowed_fields = [
        'warning_threshold', 'suspension_threshold',
        'absence_grace_seconds', 'mobile_disconnect_grace_seconds',
        'periodic_face_check_seconds', 'face_match_threshold',
        'auto_pause_on_critical', 'auto_terminate_enabled',
        'require_mobile_camera', 'require_device_verification',
        'require_face_verification', 'allow_evidence_snapshots',
        'qr_token_ttl_seconds', 'data_retention_days',
    ]
    defaults = {'updated_by': request.user}
    for field in allowed_fields:
        if field in request.data:
            defaults[field] = request.data[field]

    policy, created = ProctoringPolicy.objects.update_or_create(exam=exam, defaults=defaults)
    log_audit(
        action='policy_updated',
        actor=request.user,
        resource_type='ProctoringPolicy',
        resource_id=policy.id,
        details={'exam_id': exam.id if exam else None, 'created': created},
        request=request,
    )
    return Response(ProctoringPolicySerializer(policy).data)


# ─── Violations ViewSet (Extended) ───────────────────────────────────
class ProctoringViolationViewSet(viewsets.ModelViewSet):
    queryset = ProctoringViolation.objects.all()
    serializer_class = ProctoringViolationSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        user = self.request.user
        if user.role == 'admin':
            return ProctoringViolation.objects.all()
        if _is_faculty(user):
            return ProctoringViolation.objects.filter(enrollment__exam__instructor=user)
        return ProctoringViolation.objects.filter(enrollment__student=user)

    @action(detail=False, methods=['post'])
    def report_violation(self, request):
        """Report a security event/violation with optional evidence snapshot and automatic policy enforcement."""
        violation_type = request.data.get('violation_type')
        enrollment_id = request.data.get('enrollment_id')
        description = request.data.get('description', '')
        severity = request.data.get('severity', 'medium')
        camera_source = request.data.get('camera_source', 'laptop')
        is_uncertain = str(request.data.get('is_uncertain', 'false')).lower() in ('true', '1', 'yes')
        confidence_raw = request.data.get('confidence')
        confidence = None
        if confidence_raw is not None and confidence_raw != '':
            try:
                confidence = float(confidence_raw)
            except (TypeError, ValueError):
                confidence = None

        detections = request.data.get('detections', {})
        if isinstance(detections, str):
            try:
                detections = json.loads(detections)
            except Exception:
                detections = {}

        if camera_source not in ('laptop', 'mobile', 'system'):
            camera_source = 'laptop'
        if severity not in ('low', 'medium', 'high'):
            severity = 'medium'

        snapshot_data = request.data.get('snapshot')

        try:
            enrollment = ExamEnrollment.objects.select_related('exam', 'student').get(id=enrollment_id)
            if enrollment.student_id != request.user.id and not _can_manage_exam(request.user, enrollment.exam):
                return Response({'error': 'Unauthorized enrollment access.'}, status=status.HTTP_403_FORBIDDEN)

            policy = get_or_default_policy(enrollment.exam)

            session, _ = ExamSession.objects.get_or_create(
                enrollment=enrollment,
                defaults={
                    'status': 'active',
                    'ip_address': get_client_ip(request),
                    'user_agent': request.META.get('HTTP_USER_AGENT', ''),
                },
            )

            dup = _find_recent_duplicate_violation(enrollment, camera_source, violation_type, description, window_seconds=10)
            if dup:
                if not dup.evidence_screenshot and policy.allow_evidence_snapshots:
                    _save_violation_proof(dup, session, camera_source, snapshot_data, request.FILES)
                return Response({
                    'recorded': False,
                    'deduplicated': True,
                    'violation': ProctoringViolationSerializer(dup, context={'request': request}).data,
                    'security_action': {
                        'auto_paused': session.is_paused,
                        'auto_terminated': session.status == 'terminated',
                        'pause_reason': session.pause_reason,
                        'warning_count': session.warning_count,
                        'max_violations': int(policy.suspension_threshold or 5),
                    },
                })

            violation = ProctoringViolation.objects.create(
                enrollment=enrollment,
                violation_type=violation_type,
                camera_source=camera_source,
                description=description,
                severity=severity,
                confidence=confidence,
                is_uncertain=is_uncertain,
                detections=detections,
            )

            if policy.allow_evidence_snapshots:
                _save_violation_proof(violation, session, camera_source, snapshot_data, request.FILES)

            _recompute_session_metrics(session)

            # Log activity
            ActivityLog.objects.create(
                session=session,
                activity_type='violation_detected',
                description=f"[{camera_source.upper()}] {violation.get_violation_type_display()} - {description}",
                metadata={
                    'violation_id': violation.id,
                    'type': violation_type,
                    'severity': severity,
                    'camera_source': camera_source,
                    'is_uncertain': is_uncertain,
                    'confidence': confidence,
                },
            )

            # Notify faculty for medium/high non-uncertain events
            if severity == 'high' and not is_uncertain:
                _notify_faculty(
                    enrollment.exam,
                    f"Security Alert: {violation.get_violation_type_display()}",
                    f"{enrollment.student.get_full_name() or enrollment.student.username} in {enrollment.exam.title}: {description}",
                )

            # Automatic Examination Security Control Engine (never auto-punishes uncertain AI detections!)
            auto_paused = False
            auto_terminated = False
            critical_types = {
                'multiple_people', 'multiple_face', 'identity_mismatch',
                'unauthorized_device', 'concurrent_session', 'mobile_disconnected',
                'laptop_disconnected', 'phone_detected', 'mobile_phone',
                'suspicious_environment',
            }

            if not is_uncertain and session.status not in ('ended', 'terminated'):
                should_pause = (
                    policy.auto_pause_on_critical
                    and (
                        (severity == 'high' and violation_type in critical_types)
                        or session.warning_count >= policy.suspension_threshold
                    )
                )
                if should_pause and not session.is_paused:
                    session.is_paused = True
                    session.status = 'paused'
                    session.paused_at = timezone.now()
                    session.paused_by_role = 'security_engine'
                    session.pause_reason = (
                        f"Security alert ({violation.get_violation_type_display()}): "
                        f"{description or 'Awaiting review before continuing.'}"
                    )
                    if violation_type == 'identity_mismatch':
                        session.reverification_requested = True
                        session.reverification_reason = 'Live face differed from registered identity. Please re-verify.'
                    session.save(update_fields=[
                        'is_paused', 'status', 'paused_at', 'paused_by_role',
                        'pause_reason', 'reverification_requested', 'reverification_reason',
                    ])
                    auto_paused = True
                    ActivityLog.objects.create(
                        session=session,
                        activity_type='security_control',
                        description=f"Auto-paused examination due to {violation.get_violation_type_display()}.",
                        metadata={'violation_id': violation.id, 'warning_count': session.warning_count},
                    )
                    log_audit(
                        action='session_auto_paused',
                        actor=request.user,
                        session=session,
                        resource_type='ExamSession',
                        resource_id=session.id,
                        details={'violation_id': violation.id, 'type': violation_type},
                        request=request,
                    )

                auto_terminated = _evaluate_auto_terminate(session, policy, request=request)

            data = ProctoringViolationSerializer(violation, context={'request': request}).data
            data['security_action'] = {
                'auto_paused': auto_paused,
                'auto_terminated': auto_terminated or session.status == 'terminated',
                'is_paused': session.is_paused,
                'is_blocked': session.enrollment.is_blocked,
                'pause_reason': session.pause_reason,
                'paused_at': session.paused_at.isoformat() if session.paused_at else None,
                'terminated_at': session.session_end.isoformat() if session.status == 'terminated' and session.session_end else None,
                'warning_count': session.warning_count,
                'warning_threshold': policy.warning_threshold,
                'suspension_threshold': policy.suspension_threshold,
                'max_violations': int(policy.suspension_threshold or 5),
                'security_status': session.security_status,
            }
            return Response(data, status=status.HTTP_201_CREATED)
        except ExamEnrollment.DoesNotExist:
            return Response({'error': 'Enrollment not found.'}, status=status.HTTP_404_NOT_FOUND)
        except Exception as e:
            logger.exception("Error in report_violation: %s", e)
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=True, methods=['post'])
    def review(self, request, pk=None):
        """Faculty incident review decision on a specific violation."""
        if not _is_faculty(request.user):
            return Response({'error': 'Only authorized faculty can review incidents.'}, status=status.HTTP_403_FORBIDDEN)

        violation = self.get_object()
        if not _can_manage_exam(request.user, violation.enrollment.exam):
            return Response({'error': 'You are not authorized to review incidents for this exam.'}, status=status.HTTP_403_FORBIDDEN)

        decision = request.data.get('decision', 'pending')
        notes = (request.data.get('reviewer_notes') or '').strip()
        if decision not in ('pending', 'dismissed', 'needs_followup', 'confirmed'):
            return Response({'error': 'Invalid review decision.'}, status=status.HTTP_400_BAD_REQUEST)

        violation.review_decision = decision
        violation.reviewer_notes = notes
        violation.reviewed = decision != 'pending'
        violation.reviewed_by = request.user
        violation.reviewed_at = timezone.now()
        violation.save()

        session = ExamSession.objects.filter(enrollment=violation.enrollment).first()
        if session:
            _recompute_session_metrics(session)
            log_audit(
                action='violation_reviewed',
                actor=request.user,
                session=session,
                resource_type='ProctoringViolation',
                resource_id=violation.id,
                details={'decision': decision, 'notes': notes},
                request=request,
            )

        return Response(ProctoringViolationSerializer(violation, context={'request': request}).data)

    @action(detail=False, methods=['post'], permission_classes=[IsAuthenticated])
    def clear_violations(self, request):
        """Faculty can clear violations for a student (unblock)."""
        user = request.user
        enrollment_id = request.data.get('enrollment_id')
        if not _is_faculty(user):
            return Response({'error': 'Only instructors can clear violations'}, status=status.HTTP_403_FORBIDDEN)

        try:
            enrollment = ExamEnrollment.objects.select_related('exam').get(id=enrollment_id)
            if not _can_manage_exam(user, enrollment.exam):
                return Response({'error': 'You can only manage your own exam violations'}, status=status.HTTP_403_FORBIDDEN)

            ProctoringViolation.objects.filter(enrollment=enrollment).update(
                review_decision='dismissed',
                reviewed=True,
                reviewed_by=user,
                reviewed_at=timezone.now(),
                reviewer_notes='Dismissed by faculty clear action.',
            )
            enrollment.total_violations = 0
            enrollment.final_violations = 0
            enrollment.score_reduction = 0
            enrollment.integrity_score = 100.0
            enrollment.is_blocked = False
            enrollment.save()

            session = ExamSession.objects.filter(enrollment=enrollment).first()
            if session:
                session.is_paused = False
                session.pause_reason = ''
                session.warning_count = 0
                session.critical_event_count = 0
                session.security_status = 'verified'
                session.save()
                log_audit('violations_cleared', actor=user, session=session, resource_type='ExamEnrollment', resource_id=enrollment.id, request=request)

            return Response({'message': 'Violations dismissed for student. They can now continue the exam.'})
        except Exception as e:
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)


# ─── ExamSession ViewSet (Multi-Device Proctoring Core) ──────────────
class ExamSessionViewSet(viewsets.ModelViewSet):
    queryset = ExamSession.objects.all()
    serializer_class = ExamSessionSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        user = self.request.user
        if user.role == 'admin':
            return ExamSession.objects.all()
        if _is_faculty(user):
            return ExamSession.objects.filter(enrollment__exam__instructor=user)
        return ExamSession.objects.filter(enrollment__student=user)

    @action(detail=False, methods=['post'])
    def start_session(self, request):
        """Start or resume an exam proctoring session with optional device token binding."""
        enrollment_id = request.data.get('enrollment_id')
        device_token = (request.data.get('device_token') or '').strip()
        device_info = request.data.get('device_info', {})

        try:
            enrollment = ExamEnrollment.objects.select_related('exam', 'student').get(id=enrollment_id)
            if enrollment.student_id != request.user.id and not _can_manage_exam(request.user, enrollment.exam):
                return Response({'error': 'Unauthorized enrollment access.'}, status=status.HTTP_403_FORBIDDEN)

            device = None
            device_verified = False
            if device_token:
                device = RegisteredDevice.objects.filter(
                    student=enrollment.student,
                    token_hash=hash_token(device_token),
                    is_active=True,
                ).first()
                if device:
                    device_verified = True
                    device.last_verified_at = timezone.now()
                    device.save(update_fields=['last_verified_at', 'last_seen_at'])

            session, created = ExamSession.objects.get_or_create(
                enrollment=enrollment,
                defaults={
                    'ip_address': get_client_ip(request),
                    'user_agent': request.META.get('HTTP_USER_AGENT', ''),
                    'device_info': device_info,
                    'registered_device': device,
                    'device_verified': device_verified,
                    'remaining_seconds': (enrollment.exam.duration_minutes or 60) * 60,
                    'laptop_last_heartbeat': timezone.now(),
                },
            )

            if not created:
                updates = ['laptop_last_heartbeat', 'ip_address', 'user_agent']
                session.laptop_last_heartbeat = timezone.now()
                session.ip_address = get_client_ip(request)
                session.user_agent = request.META.get('HTTP_USER_AGENT', '')
                if device and not session.registered_device_id:
                    session.registered_device = device
                    session.device_verified = True
                    updates.extend(['registered_device', 'device_verified'])
                elif device and session.registered_device_id == device.id:
                    session.device_verified = True
                    updates.append('device_verified')
                if session.status == 'ended' and enrollment.status not in ('submitted', 'completed'):
                    session.status = 'active'
                    updates.append('status')
                session.save(update_fields=updates)

            # Bind session token hash to prevent concurrent tab hijacking
            raw_session_token = generate_secure_token(24)
            session.session_token_hash = hash_token(raw_session_token)
            session.save(update_fields=['session_token_hash'])

            policy = get_or_default_policy(enrollment.exam)
            serializer = ExamSessionSerializer(session, context={'request': request})
            data = dict(serializer.data)
            data['session_token'] = raw_session_token
            data['policy'] = _policy_to_dict(policy)
            data['saved_answers'] = session.saved_answers_json or {}
            return Response(data, status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)
        except ExamEnrollment.DoesNotExist:
            return Response({'error': 'Enrollment not found.'}, status=status.HTTP_404_NOT_FOUND)
        except Exception as e:
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=True, methods=['post'])
    def consent(self, request, pk=None):
        """Record explicit student consent for webcam, microphone, mobile camera, and AI monitoring."""
        session = self.get_object()
        if session.enrollment.student_id != request.user.id:
            return Response({'error': 'Only the student can grant monitoring consent.'}, status=status.HTTP_403_FORBIDDEN)
        granted = bool(request.data.get('consent_granted', False))
        if not granted:
            return Response({'error': 'Consent must be explicitly granted to begin proctored exam.'}, status=status.HTTP_400_BAD_REQUEST)
        session.consent_granted = True
        session.consent_at = timezone.now()
        session.save(update_fields=['consent_granted', 'consent_at'])
        log_audit('monitoring_consent_granted', actor=request.user, session=session, resource_type='ExamSession', resource_id=session.id, request=request)
        return Response({'consent_granted': True, 'consent_at': session.consent_at})

    @action(detail=True, methods=['post'])
    def verify_face(self, request, pk=None):
        """
        Compare live AI facial descriptor against encrypted registered identity.
        Returns match | mismatch | uncertain | no_face | multiple_faces.
        Never accuses on uncertain results.
        """
        session = self.get_object()
        if not _can_access_session(request.user, session):
            return Response({'error': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)

        phase = request.data.get('verification_phase', 'pre_exam')
        if phase not in ('pre_exam', 'periodic', 'reverification'):
            phase = 'periodic'
        descriptor = request.data.get('descriptor')
        face_count = int(request.data.get('face_count', 1))
        snapshot_data = request.data.get('snapshot') or request.data.get('current_image')

        policy = get_or_default_policy(session.enrollment.exam)
        threshold = float(policy.face_match_threshold or 0.72)

        # Prefer high-accuracy server-side YuNet + SFace ONNX verification whenever an image frame is sent
        ref_path = _resolve_student_reference_path(session.enrollment.student)
        if isinstance(snapshot_data, str) and ';base64,' in snapshot_data and ref_path:
            v3_res = verify_face_with_v3(snapshot_data, ref_path)
            if v3_res is not None:
                res_code = v3_res['result']
                rec = FaceVerificationRecord.objects.create(
                    session=session,
                    student=session.enrollment.student,
                    verification_phase=phase,
                    result=res_code,
                    similarity_score=v3_res['similarity'],
                    confidence=v3_res['confidence'],
                    threshold_used=0.363,
                    face_count=v3_res['face_count'],
                    notes=v3_res['notes'],
                )
                if policy.allow_evidence_snapshots:
                    try:
                        raw_bytes, ext = decode_data_url_image(snapshot_data)
                        rec.snapshot.save(f"fv_{rec.id}.{ext}", ContentFile(raw_bytes), save=True)
                    except Exception:
                        pass
                if res_code == 'match':
                    updates = []
                    if not session.face_verified:
                        session.face_verified = True
                        session.initial_face_confidence = v3_res['confidence']
                        session.initial_face_verified_at = timezone.now()
                        updates.extend(['face_verified', 'initial_face_confidence', 'initial_face_verified_at'])
                    if phase == 'reverification' and session.reverification_requested:
                        session.reverification_requested = False
                        session.reverification_reason = ''
                        updates.extend(['reverification_requested', 'reverification_reason'])
                    if updates:
                        session.save(update_fields=updates)
                return Response({
                    'result': res_code,
                    'verified': res_code == 'match',
                    'similarity_score': v3_res['similarity'],
                    'confidence': v3_res['confidence'],
                    'threshold_used': 0.363,
                    'is_uncertain': res_code == 'uncertain',
                    'method': 'sface_onnx',
                    'record': FaceVerificationRecordSerializer(rec).data,
                    'message': v3_res['notes'],
                })

        if face_count <= 0:
            rec = FaceVerificationRecord.objects.create(
                session=session,
                student=session.enrollment.student,
                verification_phase=phase,
                result='no_face',
                similarity_score=0.0,
                confidence=0.9,
                threshold_used=threshold,
                face_count=0,
                notes='No face detected in frame.',
            )
            return Response({'result': 'no_face', 'record': FaceVerificationRecordSerializer(rec).data, 'verified': False})

        if face_count > 1:
            rec = FaceVerificationRecord.objects.create(
                session=session,
                student=session.enrollment.student,
                verification_phase=phase,
                result='multiple_faces',
                similarity_score=0.0,
                confidence=0.92,
                threshold_used=threshold,
                face_count=face_count,
                notes=f'{face_count} faces detected during identity verification.',
            )
            return Response({'result': 'multiple_faces', 'record': FaceVerificationRecordSerializer(rec).data, 'verified': False})

        identity = StudentFaceIdentity.objects.filter(student=session.enrollment.student).first()
        if not identity or not identity.encrypted_descriptor:
            return Response({
                'result': 'not_enrolled',
                'verified': False,
                'message': 'No registered facial identity found. Please enroll your face identity first.',
            }, status=status.HTTP_400_BAD_REQUEST)

        if not isinstance(descriptor, list) or len(descriptor) < 12:
            return Response({'error': 'Valid live facial descriptor is required.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            ref_vec = decrypt_json(identity.encrypted_descriptor)
            live_vec = [float(x) for x in descriptor]
        except Exception as exc:
            return Response({'error': f'Failed to evaluate facial descriptor: {exc}'}, status=status.HTTP_400_BAD_REQUEST)

        result, similarity, confidence = evaluate_face_match(ref_vec, live_vec, match_threshold=threshold)
        notes_map = {
            'match': 'Live face matches registered student facial identity.',
            'uncertain': 'Lighting, angle, or occlusion caused an uncertain match score. Human review recommended if repeated.',
            'mismatch': 'Significant facial geometry difference detected relative to registered student identity.',
        }

        rec = FaceVerificationRecord.objects.create(
            session=session,
            student=session.enrollment.student,
            verification_phase=phase,
            result=result,
            similarity_score=similarity,
            confidence=confidence,
            threshold_used=threshold,
            face_count=1,
            notes=notes_map.get(result, ''),
        )

        if snapshot_data and policy.allow_evidence_snapshots and isinstance(snapshot_data, str) and ';base64,' in snapshot_data:
            try:
                raw_bytes, ext = decode_data_url_image(snapshot_data)
                rec.snapshot.save(f"fv_{rec.id}.{ext}", ContentFile(raw_bytes), save=True)
            except Exception:
                pass

        if result == 'match':
            updates = []
            if not session.face_verified:
                session.face_verified = True
                session.initial_face_confidence = confidence
                session.initial_face_verified_at = timezone.now()
                updates.extend(['face_verified', 'initial_face_confidence', 'initial_face_verified_at'])
            if phase == 'reverification' and session.reverification_requested:
                session.reverification_requested = False
                session.reverification_reason = ''
                updates.extend(['reverification_requested', 'reverification_reason'])
            if updates:
                session.save(update_fields=updates)

        return Response({
            'result': result,
            'verified': result == 'match',
            'similarity_score': similarity,
            'confidence': confidence,
            'threshold_used': threshold,
            'is_uncertain': result == 'uncertain',
            'record': FaceVerificationRecordSerializer(rec).data,
            'message': notes_map.get(result, ''),
        })

    @action(detail=True, methods=['post'])
    def analyze_frame(self, request, pk=None):
        """
        Cloud-only AI frame analysis for the student's laptop webcam.
        Routes frames to Hugging Face Cloud YOLOv8+MediaPipe (with v2.0 NMS upgrade)
        and selective Gemini 2026 Flash-Lite Cloud Vision verification & identity lock.
        """
        session = self.get_object()
        if not _can_access_session(request.user, session):
            return Response({'error': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)

        image_data = request.data.get('current_image') or request.data.get('frame')
        if not isinstance(image_data, str) or len(image_data) < 64:
            return Response({'error': 'Valid base64 image frame is required.'}, status=status.HTTP_400_BAD_REQUEST)

        verify_identity = bool(request.data.get('verify_identity', False))
        ref_path = _resolve_student_reference_path(session.enrollment.student) if verify_identity else ''

        try:
            result = analyze_proctoring_frame(
                image_data=image_data,
                mode='laptop',
                session_id=session.id,
                reference_image_path=ref_path or None,
                verify_identity=verify_identity,
            )
            if result.get('ok'):
                if bool(request.data.get('push_preview', False)):
                    set_live_frame(session.id, 'laptop', image_data)
                tel = _build_camera_telemetry(result, 'laptop')
                set_camera_telemetry(session.id, 'laptop', tel)
                result['telemetry'] = tel
            if result.get('identity_checked'):
                is_same = bool(result.get('same_person', True))
                is_unc = bool(result.get('identity_uncertain', False))
                conf = float(result.get('same_person_confidence', 0.9))
                FaceVerificationRecord.objects.create(
                    session=session,
                    student=session.enrollment.student,
                    verification_phase='periodic',
                    result='uncertain' if is_unc else ('match' if is_same else 'mismatch'),
                    similarity_score=conf if is_same else round(1.0 - conf, 3),
                    confidence=conf,
                    face_count=int(result.get('face_count', 1)),
                    notes=result.get('identity_reason') or 'Cloud Identity Lock check.',
                )
            return Response(result)
        except Exception as exc:
            logger.exception("Laptop cloud analyze_frame failed: %s", exc)
            return Response({'ok': False, 'error': 'Cloud AI analysis temporarily unavailable.'}, status=status.HTTP_502_BAD_GATEWAY)

    @action(detail=True, methods=['post'])
    def generate_qr(self, request, pk=None):
        """
        Generate a unique, short-lived, single-use QR pairing token for this exam session.
        Invalidates previous pending tokens to keep the session locked down.
        """
        session = self.get_object()
        if session.enrollment.student_id != request.user.id:
            return Response({'error': 'Only the exam candidate can generate a pairing QR code.'}, status=status.HTTP_403_FORBIDDEN)

        policy = get_or_default_policy(session.enrollment.exam)
        ttl_seconds = max(60, min(900, int(policy.qr_token_ttl_seconds or 300)))

        # Revoke any previously pending unconsumed tokens
        MobilePairingToken.objects.filter(session=session, status='pending').update(status='revoked')

        raw_token = generate_secure_token(24)
        expires_at = timezone.now() + timedelta(seconds=ttl_seconds)

        pairing = MobilePairingToken.objects.create(
            session=session,
            token_hash=hash_token(raw_token),
            token_prefix=token_prefix(raw_token, 8),
            status='pending',
            expires_at=expires_at,
        )

        # Build mobile-reachable URL — NEVER leave localhost/127.0.0.1 inside the QR code!
        raw_origin = (request.data.get('origin') or request.META.get('HTTP_ORIGIN') or '').rstrip('/')
        connection_mode = (request.data.get('connection_mode') or 'auto').strip().lower()
        if connection_mode not in ('auto', 'tunnel', 'lan'):
            connection_mode = 'auto'
        if not raw_origin:
            scheme = 'https' if request.is_secure() else 'http'
            raw_origin = f"{scheme}://{request.get_host()}"
        origin_info = _get_mobile_pairing_origins(
            raw_origin,
            auto_start_tunnel=(connection_mode != 'lan'),
            connection_mode=connection_mode,
        )
        public_origin = origin_info['resolved_origin']
        pair_url = f"{public_origin}/#/mobile-camera?token={raw_token}"

        log_audit(
            action='qr_token_generated',
            actor=request.user,
            session=session,
            resource_type='MobilePairingToken',
            resource_id=pairing.id,
            details={
                'expires_at': expires_at.isoformat(),
                'token_prefix': pairing.token_prefix,
                'resolved_origin': public_origin,
            },
            request=request,
        )

        return Response({
            'pairing_id': pairing.id,
            'token': raw_token,
            'token_prefix': pairing.token_prefix,
            'pair_url': pair_url,
            'expires_at': expires_at.isoformat(),
            'ttl_seconds': ttl_seconds,
            'status': pairing.status,
            **origin_info,
        }, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['get'])
    def verification_status(self, request, pk=None):
        """Return live status of all mandatory pre-exam security gates."""
        session = self.get_object()
        _apply_heartbeat_staleness(session)
        policy = get_or_default_policy(session.enrollment.exam)
        latest_pairing = session.pairing_tokens.first()
        mobile_frame_obj = get_live_frame(session.id, 'mobile')
        origin_info = _get_mobile_pairing_origins(request.META.get('HTTP_ORIGIN') or '')

        laptop_cam = bool(session.laptop_camera_connected)
        face_ok = bool(session.face_verified) if policy.require_face_verification else True
        device_ok = bool(session.device_verified) if policy.require_device_verification else True
        mobile_ok = bool(session.mobile_camera_connected) if policy.require_mobile_camera else True
        consent_ok = bool(session.consent_granted)
        all_ready = consent_ok and laptop_cam and face_ok and device_ok and mobile_ok

        return Response({
            'session_id': session.id,
            'consent_granted': consent_ok,
            'laptop_camera_connected': session.laptop_camera_connected,
            'face_verified': session.face_verified,
            'device_verified': session.device_verified,
            'mobile_camera_connected': session.mobile_camera_connected,
            'monitoring_active': session.monitoring_active,
            'is_paused': session.is_paused,
            'pause_reason': session.pause_reason,
            'all_mandatory_passed': all_ready,
            'mobile_transport_mode': session.mobile_transport_mode,
            'mobile_frame': mobile_frame_obj.get('data_url') if mobile_frame_obj else None,
            'mobile_frame_seq': mobile_frame_obj.get('seq', 0) if mobile_frame_obj else 0,
            'mobile_telemetry': get_camera_telemetry(session.id, 'mobile'),
            'laptop_telemetry': get_camera_telemetry(session.id, 'laptop'),
            'live_mobile_alert': get_mobile_live_alert(session.id),
            'recommended_mobile_origin': origin_info['resolved_origin'],
            'lan_ip': origin_info.get('lan_ip', ''),
            'lan_url': origin_info['lan_url'],
            'public_url': origin_info['public_url'],
            'mobile_note': origin_info['mobile_note'],
            'latest_pairing': MobilePairingTokenSerializer(latest_pairing).data if latest_pairing else None,
            'policy': _policy_to_dict(policy),
        })

    @action(detail=True, methods=['post'])
    def activate_monitoring(self, request, pk=None):
        """Activate security monitoring once all mandatory verification gates pass."""
        session = self.get_object()
        if session.enrollment.student_id != request.user.id:
            return Response({'error': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)

        policy = get_or_default_policy(session.enrollment.exam)
        missing = []
        if not session.consent_granted:
            missing.append('Explicit Monitoring Consent')
        if not session.laptop_camera_connected:
            missing.append('Laptop Camera Connected')
        if policy.require_face_verification and not session.face_verified:
            missing.append('Face Verified')
        if policy.require_device_verification and not session.device_verified:
            missing.append('Device Verified')
        if policy.require_mobile_camera and not session.mobile_camera_connected:
            missing.append('Mobile Camera Connected')

        if missing:
            return Response({
                'activated': False,
                'missing_steps': missing,
                'error': f"Mandatory verification incomplete: {', '.join(missing)}.",
            }, status=status.HTTP_400_BAD_REQUEST)

        session.monitoring_active = True
        session.status = 'active'
        session.save(update_fields=['monitoring_active', 'status'])

        ActivityLog.objects.create(
            session=session,
            activity_type='security_control',
            description='All mandatory multi-device verification checks passed. Security monitoring active.',
        )
        log_audit('monitoring_activated', actor=request.user, session=session, resource_type='ExamSession', resource_id=session.id, request=request)

        return Response({
            'activated': True,
            'monitoring_active': True,
            'message': 'Security Monitoring Active.',
        })

    @action(detail=True, methods=['post'])
    def camera_event(self, request, pk=None):
        """Record camera connect, disconnect, reconnect, or permission denial."""
        session = self.get_object()
        source = request.data.get('camera_source', 'laptop')
        event_type = request.data.get('event_type', 'connected')
        details = (request.data.get('details') or '')[:500]
        metadata = request.data.get('metadata') or {}

        if source not in ('laptop', 'mobile'):
            return Response({'error': 'Invalid camera_source.'}, status=status.HTTP_400_BAD_REQUEST)
        if event_type not in ('connected', 'disconnected', 'reconnected', 'permission_denied', 'error', 'paused'):
            return Response({'error': 'Invalid event_type.'}, status=status.HTTP_400_BAD_REQUEST)

        ev = CameraConnectionEvent.objects.create(
            session=session,
            camera_source=source,
            event_type=event_type,
            details=details,
            metadata=metadata,
        )

        is_up = event_type in ('connected', 'reconnected')
        if source == 'laptop':
            session.laptop_camera_connected = is_up
            session.camera_enabled = is_up
            session.laptop_last_heartbeat = timezone.now()
            session.save(update_fields=['laptop_camera_connected', 'camera_enabled', 'laptop_last_heartbeat'])
        else:
            session.mobile_camera_connected = is_up
            if is_up:
                session.mobile_last_heartbeat = timezone.now()
            session.save(update_fields=['mobile_camera_connected', 'mobile_last_heartbeat'])

        return Response(CameraConnectionEventSerializer(ev).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['post'])
    def heartbeat(self, request, pk=None):
        """
        Laptop examination heartbeat: updates timer, autosaved answers, optional live RAM preview frame,
        and returns live server commands (pause/resume/reverification/terminate).
        """
        session = self.get_object()
        if session.enrollment.student_id != request.user.id:
            return Response({'error': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)

        now = timezone.now()
        updates = ['laptop_last_heartbeat']
        session.laptop_last_heartbeat = now

        if 'remaining_seconds' in request.data and request.data['remaining_seconds'] is not None:
            try:
                session.remaining_seconds = max(0, int(request.data['remaining_seconds']))
                updates.append('remaining_seconds')
            except (TypeError, ValueError):
                pass
        if 'current_question_index' in request.data:
            try:
                session.current_question_index = max(0, int(request.data['current_question_index']))
                updates.append('current_question_index')
            except (TypeError, ValueError):
                pass
        if 'total_questions' in request.data:
            try:
                session.total_questions = max(0, int(request.data['total_questions']))
                updates.append('total_questions')
            except (TypeError, ValueError):
                pass
        if isinstance(request.data.get('answers'), dict):
            session.saved_answers_json = request.data['answers']
            updates.append('saved_answers_json')
        if 'laptop_camera_connected' in request.data:
            session.laptop_camera_connected = bool(request.data['laptop_camera_connected'])
            updates.append('laptop_camera_connected')
        if request.data.get('mobile_transport_mode') in ('webrtc', 'relay', 'none'):
            session.mobile_transport_mode = request.data['mobile_transport_mode']
            updates.append('mobile_transport_mode')

        session.save(update_fields=updates)

        preview_frame = request.data.get('preview_frame')
        if preview_frame and isinstance(preview_frame, str):
            set_live_frame(session.id, 'laptop', preview_frame)

        _apply_heartbeat_staleness(session)
        mobile_frame = get_live_frame(session.id, 'mobile') if request.data.get('include_mobile_frame') else None
        policy = get_or_default_policy(session.enrollment.exam)

        recent_viols_qs = ProctoringViolation.objects.filter(
            enrollment=session.enrollment
        ).order_by('-detected_at')[:12]
        recent_violations = ProctoringViolationSerializer(
            recent_viols_qs, many=True, context={'request': request}
        ).data
        latest_mobile_alert = next(
            (v for v in recent_violations if v.get('camera_source') == 'mobile'),
            None,
        )

        return Response({
            'session_id': session.id,
            'status': session.status,
            'is_paused': session.is_paused,
            'pause_reason': session.pause_reason,
            'paused_at': session.paused_at.isoformat() if session.paused_at else None,
            'paused_by_role': session.paused_by_role,
            'recheck_status': session.recheck_status,
            'recheck_requested_at': session.recheck_requested_at.isoformat() if session.recheck_requested_at else None,
            'recheck_reason': session.recheck_reason,
            'recheck_reviewed_at': session.recheck_reviewed_at.isoformat() if session.recheck_reviewed_at else None,
            'faculty_remarks': session.faculty_remarks,
            'session_start': session.session_start.isoformat() if session.session_start else None,
            'session_end': session.session_end.isoformat() if session.session_end else None,
            'is_blocked': session.enrollment.is_blocked,
            'is_auto_submitted': session.enrollment.is_auto_submitted,
            'terminated': session.status == 'terminated',
            'reverification_requested': session.reverification_requested,
            'reverification_reason': session.reverification_reason,
            'mobile_camera_connected': session.mobile_camera_connected,
            'mobile_last_heartbeat': session.mobile_last_heartbeat,
            'mobile_frame': mobile_frame.get('data_url') if mobile_frame else None,
            'warning_count': session.warning_count,
            'max_violations': int(policy.suspension_threshold or 5),
            'critical_event_count': session.critical_event_count,
            'security_status': session.security_status,
            'recent_violations': recent_violations,
            'latest_mobile_alert': latest_mobile_alert,
            'live_mobile_alert': get_mobile_live_alert(session.id),
            'mobile_telemetry': get_camera_telemetry(session.id, 'mobile'),
            'laptop_telemetry': get_camera_telemetry(session.id, 'laptop'),
            'policy': _policy_to_dict(policy),
        })

    @action(detail=True, methods=['post'])
    def request_recheck(self, request, pk=None):
        """Allow a blocked/paused student to request an admin/faculty recheck & access restoration."""
        session = self.get_object()
        if session.enrollment.student_id != request.user.id:
            return Response({'error': 'Only the exam candidate can request a recheck.'}, status=status.HTTP_403_FORBIDDEN)
        reason = (request.data.get('reason') or 'Requesting faculty review of the proctoring alert to continue the exam.').strip()[:500]
        session.recheck_status = 'pending'
        session.recheck_requested_at = timezone.now()
        session.recheck_reason = reason
        session.recheck_reviewed_at = None
        session.recheck_reviewed_by = None
        session.save(update_fields=[
            'recheck_status', 'recheck_requested_at', 'recheck_reason',
            'recheck_reviewed_at', 'recheck_reviewed_by',
        ])
        ActivityLog.objects.create(
            session=session,
            activity_type='recheck_requested',
            description=f"Student requested admin recheck: {reason}",
        )
        log_audit(
            action='student_requested_recheck',
            actor=request.user,
            session=session,
            resource_type='ExamSession',
            resource_id=session.id,
            details={'reason': reason},
            request=request,
        )
        _notify_faculty(
            session.enrollment.exam,
            f"Recheck Requested: {session.enrollment.student.get_full_name() or session.enrollment.student.username}",
            f"{session.enrollment.exam.title} — {reason}",
        )
        return Response({
            'recheck_status': session.recheck_status,
            'recheck_requested_at': session.recheck_requested_at.isoformat(),
            'recheck_reason': session.recheck_reason,
        })

    @action(detail=True, methods=['get'])
    def mobile_frame(self, request, pk=None):
        """Ultra-fast frame poll returning the latest mobile camera frame only if changed."""
        session = self.get_object()
        if not _can_access_session(request.user, session):
            return Response({'error': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)
        try:
            since = int(request.query_params.get('since', 0) or 0)
        except (TypeError, ValueError):
            since = 0

        frame = get_live_frame(session.id, 'mobile', since_seq=since)
        live_alert = get_mobile_live_alert(session.id)
        lan_ip = _detect_lan_ip()
        lan_url = (
            ensure_lan_https_proxy(lan_ip=lan_ip, frontend_port=3000, https_port=DEFAULT_HTTPS_PORT)
            if lan_ip else ''
        ) or (f'https://{lan_ip}:{DEFAULT_HTTPS_PORT}' if lan_ip else '')
        sync_meta = {
            'live_mobile_alert': live_alert,
            'mobile_telemetry': get_camera_telemetry(session.id, 'mobile'),
            'laptop_telemetry': get_camera_telemetry(session.id, 'laptop'),
            'lan_ip': lan_ip,
            'lan_url': lan_url,
            'is_paused': session.is_paused,
            'pause_reason': session.pause_reason,
            'warning_count': session.warning_count,
            'terminated': session.status == 'terminated',
            'recheck_status': session.recheck_status,
            'mobile_camera_connected': session.mobile_camera_connected,
        }
        if not frame:
            return Response({'changed': False, 'seq': since, 'frame': None, **sync_meta})
        if not frame.get('changed'):
            return Response({'changed': False, 'seq': frame.get('seq', since), **sync_meta})
        return Response({
            'changed': True,
            'seq': frame.get('seq', 0),
            'frame': frame.get('data_url'),
            'age_seconds': frame.get('age_seconds', 0),
            **sync_meta,
        })

    @action(detail=True, methods=['post'])
    def save_progress(self, request, pk=None):
        """Explicitly persist current answers and remaining timer (e.g. during auto-pause)."""
        session = self.get_object()
        if session.enrollment.student_id != request.user.id:
            return Response({'error': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)
        if isinstance(request.data.get('answers'), dict):
            session.saved_answers_json = request.data['answers']
        if 'remaining_seconds' in request.data and request.data['remaining_seconds'] is not None:
            session.remaining_seconds = max(0, int(request.data['remaining_seconds']))
        if 'current_question_index' in request.data:
            session.current_question_index = max(0, int(request.data['current_question_index']))
        session.save(update_fields=['saved_answers_json', 'remaining_seconds', 'current_question_index'])
        return Response({'saved': True, 'remaining_seconds': session.remaining_seconds})

    @action(detail=True, methods=['post'])
    def signal(self, request, pk=None):
        """Send WebRTC SDP offer/answer/ICE signal from laptop or faculty."""
        session = self.get_object()
        if not _can_access_session(request.user, session):
            return Response({'error': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)

        sender_role = 'faculty' if _is_faculty(request.user) and session.enrollment.student_id != request.user.id else 'laptop'
        target_role = request.data.get('target_role', 'mobile')
        signal_type = request.data.get('signal_type', 'ice')
        payload = request.data.get('payload') or {}

        if target_role not in ('laptop', 'mobile', 'faculty'):
            return Response({'error': 'Invalid target_role.'}, status=status.HTTP_400_BAD_REQUEST)
        if signal_type not in ('offer', 'answer', 'ice', 'control', 'reset'):
            return Response({'error': 'Invalid signal_type.'}, status=status.HTTP_400_BAD_REQUEST)

        msg = WebRTCSignalMessage.objects.create(
            session=session,
            sender_role=sender_role,
            target_role=target_role,
            signal_type=signal_type,
            payload=payload,
        )
        return Response({'id': msg.id, 'sent': True}, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['get'])
    def signals(self, request, pk=None):
        """Poll and consume pending WebRTC signaling messages for laptop or faculty."""
        session = self.get_object()
        if not _can_access_session(request.user, session):
            return Response({'error': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)

        target_role = 'faculty' if _is_faculty(request.user) and session.enrollment.student_id != request.user.id else 'laptop'
        qs = WebRTCSignalMessage.objects.filter(
            session=session,
            target_role=target_role,
            consumed=False,
        ).order_by('id')[:40]
        items = list(qs)
        if items:
            WebRTCSignalMessage.objects.filter(id__in=[m.id for m in items]).update(consumed=True)

        return Response({
            'messages': [
                {
                    'id': m.id,
                    'sender_role': m.sender_role,
                    'signal_type': m.signal_type,
                    'payload': m.payload,
                    'created_at': m.created_at.isoformat(),
                }
                for m in items
            ]
        })

    @action(detail=True, methods=['get'])
    def live_frames(self, request, pk=None):
        """Authorized faculty (or owning student) live RAM preview frames for dual-cam view."""
        session = self.get_object()
        if not _can_access_session(request.user, session):
            return Response({'error': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)
        _apply_heartbeat_staleness(session)
        return Response({
            'session_id': session.id,
            'laptop': get_live_frame(session.id, 'laptop'),
            'mobile': get_live_frame(session.id, 'mobile'),
            'laptop_camera_connected': session.laptop_camera_connected,
            'mobile_camera_connected': session.mobile_camera_connected,
            'mobile_transport_mode': session.mobile_transport_mode,
        })

    @action(detail=True, methods=['post'])
    def end_session(self, request, pk=None):
        """End exam session and finalize security status."""
        session = self.get_object()
        if session.enrollment.student_id != request.user.id and not _can_manage_exam(request.user, session.enrollment.exam):
            return Response({'error': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)

        if session.status != 'terminated':
            session.status = 'ended'
        session.session_end = timezone.now()
        session.monitoring_active = False
        session.is_paused = False
        session.total_session_duration_seconds = int(
            max(0, (session.session_end - session.session_start).total_seconds() - session.total_paused_seconds)
        )
        policy = get_or_default_policy(session.enrollment.exam)
        session.security_status = _compute_security_status(session, policy)
        session.save()

        # Expire active mobile pairing tokens & wipe transient RAM preview frames
        MobilePairingToken.objects.filter(session=session, status__in=('pending', 'paired', 'connected')).update(
            status='expired',
            disconnected_at=timezone.now(),
        )
        clear_session_frames(session.id)

        log_audit('session_ended', actor=request.user, session=session, resource_type='ExamSession', resource_id=session.id, request=request)
        serializer = ExamSessionSerializer(session, context={'request': request})
        return Response(serializer.data)

    @action(detail=True, methods=['get'])
    def security_report(self, request, pk=None):
        """Generate a complete, non-accusatory Examination Security Report."""
        session = self.get_object()
        if not _can_access_session(request.user, session):
            return Response({'error': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)

        enrollment = session.enrollment
        student = enrollment.student
        exam = enrollment.exam
        policy = get_or_default_policy(exam)

        violations = ProctoringViolation.objects.filter(enrollment=enrollment).order_by('detected_at')
        face_records = FaceVerificationRecord.objects.filter(session=session).order_by('timestamp')
        camera_events = CameraConnectionEvent.objects.filter(session=session).order_by('timestamp')

        duration_seconds = session.total_session_duration_seconds
        if not duration_seconds:
            end_ref = session.session_end or timezone.now()
            duration_seconds = int(max(0, (end_ref - session.session_start).total_seconds() - session.total_paused_seconds))

        final_status = _compute_security_status(session, policy)
        status_labels = {
            'verified': 'Verified',
            'completed_with_warnings': 'Completed with Warnings',
            'requires_review': 'Requires Faculty Review',
            'confirmed_violation': 'Confirmed Security Violation',
        }

        initial_fv = face_records.filter(verification_phase='pre_exam').first()

        return Response({
            'session_id': session.id,
            'student': {
                'id': student.id,
                'name': student.get_full_name() or student.username,
                'username': student.username,
                'email': student.email,
                'department': student.department,
            },
            'examination': {
                'id': exam.id,
                'title': exam.title,
                'course_name': exam.course_name or (exam.course.title if exam.course else ''),
                'duration_minutes': exam.duration_minutes,
                'instructor': exam.instructor.get_full_name() or exam.instructor.username,
            },
            'initial_face_verification': {
                'verified': session.face_verified,
                'confidence': session.initial_face_confidence,
                'verified_at': session.initial_face_verified_at,
                'record': FaceVerificationRecordSerializer(initial_fv).data if initial_fv else None,
            },
            'device_verification': {
                'verified': session.device_verified,
                'device_name': session.registered_device.device_name if session.registered_device else None,
                'device_label': session.registered_device.device_label if session.registered_device else None,
                'token_prefix': session.registered_device.token_prefix if session.registered_device else None,
            },
            'monitoring_duration_seconds': duration_seconds,
            'total_paused_seconds': session.total_paused_seconds,
            'started_at': session.session_start,
            'paused_at': session.paused_at,
            'blocked_at': session.paused_at or (session.session_end if session.status == 'terminated' else None),
            'ended_at': session.session_end,
            'status': session.status,
            'is_paused': session.is_paused,
            'is_blocked': enrollment.is_blocked,
            'is_auto_submitted': enrollment.is_auto_submitted,
            'pause_reason': session.pause_reason,
            'warning_count': session.warning_count,
            'max_violations': int(policy.suspension_threshold or 5),
            'exam_score': enrollment.score,
            'exam_percentage': enrollment.percentage,
            'exam_result': enrollment.result,
            'answered_count': len(session.saved_answers_json or {}),
            'total_questions': session.total_questions or exam.questions.count(),
            'integrity_score': enrollment.integrity_score,
            'violation_breakdown': _compute_violation_breakdown(violations.exclude(review_decision='dismissed')),
            'counts': {
                'total_warnings': violations.exclude(review_decision='dismissed').count(),
                'uncertain_events': violations.filter(is_uncertain=True).count(),
                'face_mismatch_events': violations.filter(violation_type='identity_mismatch').count(),
                'multiple_person_events': violations.filter(violation_type__in=('multiple_people', 'multiple_face')).count(),
                'camera_disconnection_events': (
                    camera_events.filter(event_type='disconnected').count()
                    + violations.filter(violation_type__in=('camera_off', 'laptop_disconnected', 'mobile_disconnected')).count()
                ),
                'phone_detection_events': violations.filter(violation_type__in=('phone_detected', 'mobile_phone')).count(),
                'absence_events': violations.filter(violation_type__in=('absence', 'no_face')).count(),
                'tab_switch_events': violations.filter(violation_type__in=('tab_switch', 'tab_switching', 'fullscreen_exit')).count(),
            },
            'laptop_camera_history': CameraConnectionEventSerializer(
                camera_events.filter(camera_source='laptop'), many=True
            ).data,
            'mobile_camera_history': CameraConnectionEventSerializer(
                camera_events.filter(camera_source='mobile'), many=True
            ).data,
            'face_verification_history': FaceVerificationRecordSerializer(face_records, many=True).data,
            'security_events': ProctoringViolationSerializer(violations, many=True, context={'request': request}).data,
            'timeline': _build_session_timeline(session, request=request),
            'recheck': {
                'status': session.recheck_status,
                'requested_at': session.recheck_requested_at,
                'reason': session.recheck_reason,
                'reviewed_at': session.recheck_reviewed_at,
                'reviewed_by': (session.recheck_reviewed_by.get_full_name() or session.recheck_reviewed_by.username) if session.recheck_reviewed_by else None,
            },
            'faculty_review': {
                'status': session.faculty_review_status,
                'remarks': session.faculty_remarks,
                'reviewed_by': (session.reviewed_by.get_full_name() or session.reviewed_by.username) if session.reviewed_by else None,
                'reviewed_at': session.reviewed_at,
            },
            'final_security_status': final_status,
            'final_security_status_label': status_labels.get(final_status, 'Verified'),
            'disclaimer': (
                'Automated AI proctoring signals are advisory indicators only and do not constitute '
                'proof of academic misconduct. Final determinations require review by authorized faculty.'
            ),
        })

    @action(detail=False, methods=['post'])
    def upload_id_card(self, request):
        """Legacy-compatible ID/reference frame upload."""
        import base64
        from django.conf import settings
        from django.core.files.storage import FileSystemStorage

        image_data = request.data.get('image')
        if not image_data:
            return Response({'error': 'No image provided'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            if ';base64,' in image_data:
                fmt, imgstr = image_data.split(';base64,', 1)
                ext = fmt.split('/')[-1]
            else:
                imgstr = image_data
                ext = 'jpg'

            username = request.user.username
            timestamp = timezone.now().strftime('%Y%m%d_%H%M%S')
            filename = f"{username}_{timestamp}.{ext}"

            data = ContentFile(base64.b64decode(imgstr), name=filename)
            verification_dir = os.path.join(settings.MEDIA_ROOT, 'captures', 'verification')
            os.makedirs(verification_dir, exist_ok=True)
            fs = FileSystemStorage(location=verification_dir)
            saved_filename = fs.save(filename, data)
            return Response({'message': 'Reference image uploaded successfully', 'file': saved_filename}, status=status.HTTP_201_CREATED)
        except Exception as e:
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)


# ─── Public Token-Authenticated Mobile Camera Pairing Endpoints ──────
@api_view(['POST'])
@permission_classes([AllowAny])
def mobile_pairing_claim(request):
    """
    Atomically claim a short-lived, single-use QR pairing token from a mobile browser.
    Prevents replay and prevents unauthorized devices from joining an active session.
    """
    raw_token = (request.data.get('token') or '').strip()
    mobile_info = request.data.get('device_info') or {}

    if not raw_token:
        return Response({'error': 'Pairing token is required.'}, status=status.HTTP_400_BAD_REQUEST)

    digest = hash_token(raw_token)
    with transaction.atomic():
        pairing = (
            MobilePairingToken.objects.select_for_update()
            .select_related('session', 'session__enrollment', 'session__enrollment__exam', 'session__enrollment__student')
            .filter(token_hash=digest)
            .first()
        )
        if not pairing:
            log_audit(action='qr_claim_invalid', details={'reason': 'token_not_found'}, request=request)
            return Response({'error': 'Invalid or unrecognized QR pairing code.'}, status=status.HTTP_404_NOT_FOUND)

        if pairing.is_expired:
            pairing.status = 'expired'
            pairing.save(update_fields=['status'])
            log_audit(action='qr_claim_expired', session=pairing.session, resource_type='MobilePairingToken', resource_id=pairing.id, request=request)
            return Response({'error': 'This QR code has expired. Please refresh the QR code on your laptop.'}, status=status.HTTP_410_GONE)

        if pairing.status != 'pending':
            log_audit(action='qr_claim_reused', session=pairing.session, resource_type='MobilePairingToken', resource_id=pairing.id, details={'status': pairing.status}, request=request)
            return Response({'error': 'This single-use QR code has already been used or revoked.'}, status=status.HTTP_409_CONFLICT)

        mobile_secret = generate_secure_token(32)
        now = timezone.now()
        pairing.status = 'paired'
        pairing.paired_at = now
        pairing.mobile_session_secret_hash = hash_token(mobile_secret)
        pairing.mobile_device_info = mobile_info
        pairing.save(update_fields=['status', 'paired_at', 'mobile_session_secret_hash', 'mobile_device_info'])

        # Reset old unconsumed mobile signals so WebRTC negotiates cleanly
        WebRTCSignalMessage.objects.filter(session=pairing.session, target_role='mobile', consumed=False).update(consumed=True)

        CameraConnectionEvent.objects.create(
            session=pairing.session,
            camera_source='mobile',
            event_type='connected',
            details='Mobile camera authenticated and paired via single-use QR token.',
            metadata=mobile_info,
        )

    session = pairing.session
    student = session.enrollment.student
    log_audit(
        action='mobile_paired',
        session=session,
        resource_type='MobilePairingToken',
        resource_id=pairing.id,
        details={'device': mobile_info},
        request=request,
    )

    return Response({
        'paired': True,
        'session_id': session.id,
        'mobile_session_secret': mobile_secret,
        'exam_title': session.enrollment.exam.title,
        'student_first_name': student.first_name or student.username,
        'session_status': session.status,
    })


@api_view(['POST'])
@permission_classes([AllowAny])
def mobile_pairing_reconnect(request):
    """Reconnect an already-paired mobile phone after a transient network interruption."""
    raw_secret = (request.data.get('mobile_session_secret') or '').strip()
    try:
        pairing = _authenticate_mobile_secret(raw_secret)
    except ValueError as exc:
        return Response({'error': str(exc)}, status=status.HTTP_401_UNAUTHORIZED)

    if pairing.reconnect_count >= pairing.max_reconnects:
        return Response({'error': 'Maximum reconnection attempts reached. Please generate a new QR code.'}, status=status.HTTP_403_FORBIDDEN)

    if pairing.session.status in ('ended', 'terminated'):
        return Response({'error': 'Examination session has already ended.'}, status=status.HTTP_410_GONE)

    pairing.reconnect_count += 1
    pairing.status = 'connected'
    pairing.connected_at = timezone.now()
    pairing.save(update_fields=['reconnect_count', 'status', 'connected_at'])

    session = pairing.session
    session.mobile_camera_connected = True
    session.mobile_last_heartbeat = timezone.now()
    session.save(update_fields=['mobile_camera_connected', 'mobile_last_heartbeat'])

    CameraConnectionEvent.objects.create(
        session=session,
        camera_source='mobile',
        event_type='reconnected',
        details=f'Mobile camera reconnected (attempt {pairing.reconnect_count}).',
    )
    return Response({
        'reconnected': True,
        'session_id': session.id,
        'reconnect_count': pairing.reconnect_count,
        'session_status': session.status,
    })


@api_view(['POST'])
@permission_classes([AllowAny])
def mobile_pairing_heartbeat(request):
    """Mobile camera heartbeat, live preview frame relay (RAM only), and status sync."""
    raw_secret = (request.data.get('mobile_session_secret') or '').strip()
    try:
        pairing = _authenticate_mobile_secret(raw_secret)
    except ValueError as exc:
        return Response({'error': str(exc)}, status=status.HTTP_401_UNAUTHORIZED)

    now = timezone.now()
    session = pairing.session
    camera_active = bool(request.data.get('camera_active', True))
    transport_mode = request.data.get('transport_mode')

    if pairing.status == 'paired' and camera_active:
        pairing.status = 'connected'
        pairing.connected_at = now
        pairing.save(update_fields=['status', 'connected_at'])

    updates = ['mobile_last_heartbeat', 'mobile_camera_connected']
    session.mobile_last_heartbeat = now
    session.mobile_camera_connected = camera_active
    if transport_mode in ('webrtc', 'relay', 'none'):
        session.mobile_transport_mode = transport_mode
        updates.append('mobile_transport_mode')
    session.save(update_fields=updates)

    frame = request.data.get('frame')
    if frame and isinstance(frame, str) and camera_active:
        set_live_frame(session.id, 'mobile', frame)

    # Warm RAM secret cache for ultra-fast zero-DB /pairing/frame/ pushes
    cache_mobile_secret(hash_token(raw_secret), session.id)

    return Response({
        'ok': True,
        'session_status': session.status,
        'monitoring_active': session.monitoring_active,
        'is_paused': session.is_paused,
        'pause_reason': session.pause_reason,
        'recheck_status': session.recheck_status,
        'warning_count': session.warning_count,
        'ended': session.status in ('ended', 'terminated'),
    })


@api_view(['POST'])
@permission_classes([AllowAny])
def mobile_pairing_frame(request):
    """
    Ultra-fast RAM-only mobile camera frame upload endpoint.
    Skips SQLite reads/writes on every frame when the mobile session secret is cached in RAM.
    """
    raw_secret = (request.data.get('mobile_session_secret') or '').strip()
    frame = request.data.get('frame')
    if not raw_secret or not isinstance(frame, str) or not frame.startswith('data:image/'):
        return Response({'ok': False}, status=status.HTTP_400_BAD_REQUEST)

    digest = hash_token(raw_secret)
    session_id = get_cached_mobile_session(digest)
    if session_id is None:
        try:
            pairing = _authenticate_mobile_secret(raw_secret)
            session_id = pairing.session_id
            cache_mobile_secret(digest, session_id)
        except ValueError as exc:
            return Response({'error': str(exc)}, status=status.HTTP_401_UNAUTHORIZED)

    seq = set_live_frame(session_id, 'mobile', frame)
    return Response({'ok': True, 'seq': seq})


@api_view(['POST'])
@permission_classes([AllowAny])
def mobile_pairing_signal(request):
    """Send WebRTC SDP/ICE signal from authenticated mobile camera to laptop or faculty."""
    raw_secret = (request.data.get('mobile_session_secret') or '').strip()
    try:
        pairing = _authenticate_mobile_secret(raw_secret)
    except ValueError as exc:
        return Response({'error': str(exc)}, status=status.HTTP_401_UNAUTHORIZED)

    target_role = request.data.get('target_role', 'laptop')
    signal_type = request.data.get('signal_type', 'ice')
    payload = request.data.get('payload') or {}
    if target_role not in ('laptop', 'faculty'):
        return Response({'error': 'Invalid target_role.'}, status=status.HTTP_400_BAD_REQUEST)
    if signal_type not in ('offer', 'answer', 'ice', 'control', 'reset'):
        return Response({'error': 'Invalid signal_type.'}, status=status.HTTP_400_BAD_REQUEST)

    msg = WebRTCSignalMessage.objects.create(
        session=pairing.session,
        sender_role='mobile',
        target_role=target_role,
        signal_type=signal_type,
        payload=payload,
    )
    return Response({'id': msg.id, 'sent': True}, status=status.HTTP_201_CREATED)


@api_view(['GET'])
@permission_classes([AllowAny])
def mobile_pairing_signals(request):
    """Fetch and consume WebRTC signaling messages directed to the paired mobile camera."""
    raw_secret = (request.query_params.get('mobile_session_secret') or request.headers.get('X-Mobile-Secret') or '').strip()
    try:
        pairing = _authenticate_mobile_secret(raw_secret)
    except ValueError as exc:
        return Response({'error': str(exc)}, status=status.HTTP_401_UNAUTHORIZED)

    qs = WebRTCSignalMessage.objects.filter(
        session=pairing.session,
        target_role='mobile',
        consumed=False,
    ).order_by('id')[:40]
    items = list(qs)
    if items:
        WebRTCSignalMessage.objects.filter(id__in=[m.id for m in items]).update(consumed=True)

    return Response({
        'messages': [
            {
                'id': m.id,
                'sender_role': m.sender_role,
                'signal_type': m.signal_type,
                'payload': m.payload,
                'created_at': m.created_at.isoformat(),
            }
            for m in items
        ]
    })


@api_view(['POST'])
@permission_classes([AllowAny])
def mobile_pairing_event(request):
    """Report mobile camera disconnect, permission denied, or environmental AI detection."""
    raw_secret = (request.data.get('mobile_session_secret') or '').strip()
    try:
        pairing = _authenticate_mobile_secret(raw_secret)
    except ValueError as exc:
        return Response({'error': str(exc)}, status=status.HTTP_401_UNAUTHORIZED)

    session = pairing.session
    event_type = request.data.get('event_type', 'disconnected')
    details = (request.data.get('details') or '')[:500]
    snapshot = request.data.get('snapshot')
    detections = request.data.get('detections') or {}
    severity = request.data.get('severity', 'medium')

    if event_type in ('disconnected', 'permission_denied', 'error'):
        session.mobile_camera_connected = False
        session.save(update_fields=['mobile_camera_connected'])
        pairing.status = 'disconnected'
        pairing.disconnected_at = timezone.now()
        pairing.save(update_fields=['status', 'disconnected_at'])
        CameraConnectionEvent.objects.create(
            session=session,
            camera_source='mobile',
            event_type=event_type,
            details=details or f'Mobile camera {event_type}.',
        )
        if session.monitoring_active and session.status not in ('ended', 'terminated'):
            ProctoringViolation.objects.create(
                enrollment=session.enrollment,
                violation_type='mobile_disconnected',
                camera_source='mobile',
                severity='high' if event_type == 'permission_denied' else 'medium',
                description=details or 'Mobile invigilation camera disconnected.',
            )
            _recompute_session_metrics(session)
        return Response({'recorded': True})

    if event_type in (
        'multiple_people', 'multiple_face', 'identity_mismatch',
        'suspicious_environment', 'phone_detected', 'mobile_phone',
        'forbidden_item', 'gadget_detected',
    ):
        policy = get_or_default_policy(session.enrollment.exam)
        eff_severity = severity if severity in ('low', 'medium', 'high') else 'high'
        is_uncertain = str(request.data.get('is_uncertain', 'false')).lower() in ('true', '1', 'yes')

        dup = _find_recent_duplicate_violation(session.enrollment, 'mobile', event_type, details, window_seconds=10)
        if dup:
            if not dup.evidence_screenshot and policy.allow_evidence_snapshots:
                _save_violation_proof(dup, session, 'mobile', snapshot)
            return Response({
                'recorded': False,
                'deduplicated': True,
                'violation_id': dup.id,
                'security_action': {
                    'auto_paused': session.is_paused,
                    'auto_terminated': session.status == 'terminated',
                    'pause_reason': session.pause_reason,
                    'warning_count': session.warning_count,
                    'max_violations': int(policy.suspension_threshold or 5),
                },
            })

        v = ProctoringViolation.objects.create(
            enrollment=session.enrollment,
            violation_type=event_type,
            camera_source='mobile',
            severity=eff_severity,
            description=details or f'Mobile camera detected {event_type.replace("_", " ")}.',
            detections=detections,
            confidence=request.data.get('confidence'),
            is_uncertain=is_uncertain,
        )
        if policy.allow_evidence_snapshots:
            _save_violation_proof(v, session, 'mobile', snapshot)
        _recompute_session_metrics(session)

        # Immediately warn AND block/pause the exam when a confirmed critical violation occurs on mobile camera
        auto_paused = False
        should_block = (
            not is_uncertain
            and eff_severity == 'high'
            and session.monitoring_active
            and session.status not in ('ended', 'terminated')
        )
        if should_block and not session.is_paused:
            session.is_paused = True
            session.status = 'paused'
            session.paused_at = timezone.now()
            session.paused_by_role = 'security_engine'
            session.pause_reason = (
                f"Test blocked (Mobile Cam — {v.get_violation_type_display()}): {v.description}"
            )
            if event_type == 'identity_mismatch':
                session.reverification_requested = True
                session.reverification_reason = 'Unauthorized person detected on mobile camera. Registered student must verify identity.'
            session.save(update_fields=[
                'is_paused', 'status', 'paused_at', 'paused_by_role',
                'pause_reason', 'reverification_requested', 'reverification_reason',
            ])
            auto_paused = True
            log_audit(
                action='exam_auto_paused_mobile',
                session=session,
                resource_type='ProctoringViolation',
                resource_id=v.id,
                details={'event_type': event_type, 'description': v.description},
                request=request,
            )

        _notify_faculty(
            session.enrollment.exam,
            f"Mobile Cam Alert: {v.get_violation_type_display()}",
            f"{session.enrollment.student.get_full_name() or session.enrollment.student.username}: {v.description}",
        )
        auto_terminated = _evaluate_auto_terminate(session, policy, request=request) if not is_uncertain else False
        set_mobile_live_alert(session.id, {
            'violation_id': v.id,
            'type': event_type,
            'title': v.get_violation_type_display(),
            'message': v.description,
            'severity': eff_severity,
            'camera_source': 'mobile',
            'confidence': request.data.get('confidence'),
            'status': 'blocked' if (auto_paused or session.is_paused or auto_terminated) else 'confirmed',
        })
        return Response({
            'recorded': True,
            'violation_id': v.id,
            'security_action': {
                'auto_paused': auto_paused or session.is_paused,
                'auto_terminated': auto_terminated or session.status == 'terminated',
                'pause_reason': session.pause_reason,
                'warning_count': session.warning_count,
                'max_violations': int(policy.suspension_threshold or 5),
            },
        })

    return Response({'recorded': False, 'error': 'Unknown mobile event_type.'}, status=status.HTTP_400_BAD_REQUEST)


@api_view(['POST'])
@permission_classes([AllowAny])
def mobile_pairing_verify_face(request):
    """
    Verify the face seen on the paired mobile camera against the enrolled student's
    Fernet-encrypted StudentFaceIdentity descriptor.
    - Allows ONLY the registered student.
    - If another student/person is detected (mismatch) or >1 face is present, immediately
      records a high-severity violation and blocks/pauses the test session!
    """
    raw_secret = (request.data.get('mobile_session_secret') or '').strip()
    try:
        pairing = _authenticate_mobile_secret(raw_secret)
    except ValueError as exc:
        return Response({'error': str(exc)}, status=status.HTTP_401_UNAUTHORIZED)

    session = pairing.session
    student = session.enrollment.student
    policy = get_or_default_policy(session.enrollment.exam)

    try:
        face_count = int(request.data.get('face_count', 0))
    except (TypeError, ValueError):
        face_count = 0

    descriptor = request.data.get('descriptor')
    snapshot = request.data.get('snapshot')

    if face_count > 1:
        v = ProctoringViolation.objects.create(
            enrollment=session.enrollment,
            violation_type='multiple_face',
            camera_source='mobile',
            severity='high',
            confidence=0.92,
            is_uncertain=False,
            description=f'Mobile camera detected {face_count} people/faces. Only the registered student is allowed.',
            detections={'face_count': face_count},
        )
        if snapshot and policy.allow_evidence_snapshots and isinstance(snapshot, str) and ';base64,' in snapshot:
            try:
                raw_bytes, ext = decode_data_url_image(snapshot)
                v.evidence_screenshot.save(f"mobile_face_{v.id}.{ext}", ContentFile(raw_bytes), save=True)
            except Exception:
                pass
        _recompute_session_metrics(session)
        if session.monitoring_active and session.status not in ('ended', 'terminated'):
            session.is_paused = True
            session.status = 'paused'
            session.paused_at = timezone.now()
            session.paused_by_role = 'security_engine'
            session.pause_reason = f'Test blocked: {face_count} faces detected on mobile camera. Only the registered student is allowed.'
            session.save(update_fields=['is_paused', 'status', 'paused_at', 'paused_by_role', 'pause_reason'])
        _notify_faculty(session.enrollment.exam, 'Mobile Cam: Multiple People Detected', session.pause_reason)
        auto_terminated = _evaluate_auto_terminate(session, policy, request=request)
        return Response({
            'verified': False,
            'result': 'multiple_faces',
            'blocked': bool(session.monitoring_active or auto_terminated or session.status == 'terminated'),
            'auto_terminated': auto_terminated or session.status == 'terminated',
            'warning_count': session.warning_count,
            'max_violations': int(policy.suspension_threshold or 5),
            'message': f'Warning: {face_count} faces detected on mobile camera!' + (' Exam auto-submitted (5/5).' if auto_terminated else ' Test blocked.' if session.monitoring_active else ' Ensure only 1 person is visible before starting.'),
            'pause_reason': session.pause_reason,
        })

    if face_count == 0 or not descriptor or not isinstance(descriptor, list):
        return Response({
            'verified': False,
            'result': 'no_face',
            'blocked': False,
            'message': 'No face visible in mobile camera frame.',
        })

    identity = StudentFaceIdentity.objects.filter(student=student).first()
    if not identity or not identity.encrypted_descriptor:
        return Response({
            'verified': False,
            'result': 'not_enrolled',
            'blocked': False,
            'message': 'Student face identity is not enrolled yet on the laptop.',
        })

    try:
        ref_vec = decrypt_json(identity.encrypted_descriptor)
    except ValueError:
        return Response({'verified': False, 'result': 'error', 'blocked': False, 'message': 'Unable to decrypt registered identity.'}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    result, similarity, confidence = evaluate_face_match(
        ref_vec,
        [float(x) for x in descriptor],
        match_threshold=policy.face_match_threshold or 0.72,
    )

    FaceVerificationRecord.objects.create(
        session=session,
        student=student,
        verification_phase='periodic',
        result=result,
        similarity_score=similarity,
        confidence=confidence,
        face_count=face_count,
    )

    if result == 'mismatch':
        v = ProctoringViolation.objects.create(
            enrollment=session.enrollment,
            violation_type='identity_mismatch',
            camera_source='mobile',
            severity='high',
            confidence=confidence,
            is_uncertain=False,
            description=f'Unauthorized student/person detected on mobile camera ({round(similarity * 100)}% match with registered student).',
            detections={'similarity_score': similarity, 'face_count': face_count, 'source': 'mobile'},
        )
        if snapshot and policy.allow_evidence_snapshots and isinstance(snapshot, str) and ';base64,' in snapshot:
            try:
                raw_bytes, ext = decode_data_url_image(snapshot)
                v.evidence_screenshot.save(f"mobile_mismatch_{v.id}.{ext}", ContentFile(raw_bytes), save=True)
            except Exception:
                pass
        _recompute_session_metrics(session)
        if session.monitoring_active and session.status not in ('ended', 'terminated'):
            session.is_paused = True
            session.status = 'paused'
            session.paused_at = timezone.now()
            session.paused_by_role = 'security_engine'
            session.pause_reason = 'Test blocked: Unauthorized person detected on mobile camera. Only the registered student is allowed.'
            session.reverification_requested = True
            session.reverification_reason = session.pause_reason
            session.save(update_fields=[
                'is_paused', 'status', 'paused_at', 'paused_by_role',
                'pause_reason', 'reverification_requested', 'reverification_reason',
            ])
        _notify_faculty(session.enrollment.exam, 'Mobile Cam: Unauthorized Person Detected', session.pause_reason)
        auto_terminated = _evaluate_auto_terminate(session, policy, request=request)
        return Response({
            'verified': False,
            'result': 'mismatch',
            'blocked': bool(session.monitoring_active or auto_terminated or session.status == 'terminated'),
            'auto_terminated': auto_terminated or session.status == 'terminated',
            'warning_count': session.warning_count,
            'max_violations': int(policy.suspension_threshold or 5),
            'similarity_score': similarity,
            'confidence': confidence,
            'message': 'Unauthorized person detected on mobile camera! Only the registered student is allowed.' + (' Exam auto-submitted (5/5).' if auto_terminated else ' Test blocked.' if session.monitoring_active else ''),
            'pause_reason': session.pause_reason,
        })

    return Response({
        'verified': result == 'match',
        'result': result,
        'blocked': False,
        'similarity_score': similarity,
        'confidence': confidence,
        'message': 'Registered student verified on mobile camera.' if result == 'match' else 'Face check uncertain — keep face visible.',
    })


@api_view(['GET'])
@permission_classes([AllowAny])
def cloud_proctoring_health(request):
    """Public diagnostic health check for the Cloud AI Proctoring Gateway (no secrets exposed)."""
    force = str(request.query_params.get('refresh', '')).lower() in ('1', 'true')
    return Response(get_cloud_health(force=force))


@api_view(['POST'])
@permission_classes([AllowAny])
def mobile_pairing_analyze_frame(request):
    """
    Cloud-only AI frame analysis for the paired mobile invigilation camera.
    Authenticated by mobile_session_secret (uses RAM cache when possible to stay low-latency).
    """
    raw_secret = (request.data.get('mobile_session_secret') or '').strip()
    image_data = request.data.get('current_image') or request.data.get('frame')
    if not raw_secret or not isinstance(image_data, str) or len(image_data) < 64:
        return Response({'ok': False, 'error': 'Valid secret and image frame required.'}, status=status.HTTP_400_BAD_REQUEST)

    verify_identity = bool(request.data.get('verify_identity', False))
    digest = hash_token(raw_secret)
    session_id = get_cached_mobile_session(digest)
    ref_path = ''
    session_obj = None

    if session_id is None or verify_identity:
        try:
            pairing = _authenticate_mobile_secret(raw_secret)
            session_obj = pairing.session
            session_id = session_obj.id
            cache_mobile_secret(digest, session_id)
            if verify_identity:
                ref_path = _resolve_student_reference_path(session_obj.enrollment.student)
        except ValueError as exc:
            return Response({'error': str(exc)}, status=status.HTTP_401_UNAUTHORIZED)

    try:
        # Unified single upload: update live preview frame in RAM inside the SAME request!
        if bool(request.data.get('push_preview', True)):
            set_live_frame(session_id, 'mobile', image_data)

        result = analyze_proctoring_frame(
            image_data=image_data,
            mode='mobile',
            session_id=session_id,
            reference_image_path=ref_path or None,
            verify_identity=verify_identity,
        )
        if result.get('identity_checked') and session_obj is not None:
            is_same = bool(result.get('same_person', True))
            is_unc = bool(result.get('identity_uncertain', False))
            conf = float(result.get('same_person_confidence', 0.9))
            FaceVerificationRecord.objects.create(
                session=session_obj,
                student=session_obj.enrollment.student,
                verification_phase='periodic',
                result='uncertain' if is_unc else ('match' if is_same else 'mismatch'),
                similarity_score=conf if is_same else round(1.0 - conf, 3),
                confidence=conf,
                face_count=int(result.get('face_count', 1)),
                notes=result.get('identity_reason') or 'Cloud Identity Lock check (mobile cam).',
            )

        # Publish FULL normalized telemetry + bounding boxes + instant alert to RAM (<250ms sync!)
        if result.get('ok'):
            tel = _build_camera_telemetry(result, 'mobile')
            set_camera_telemetry(session_id, 'mobile', tel)
            result['telemetry'] = tel

            viols = result.get('violations') or {}
            thr = result.get('thresholds') or {}
            phone_soft = float(thr.get('phone_soft', 0.35))
            phone_block = float(thr.get('phone_block', PHONE_MIN_CONFIDENCE))
            hp_block = float(thr.get('headphone_block', HEADPHONE_MIN_CONFIDENCE))
            book_block = float(thr.get('book_block', BOOK_MIN_CONFIDENCE))

            phone_cnt = int(result.get('phone_count') or 0)
            phone_conf = float(result.get('phone_confidence') or 0.0)
            hp_cnt = int(result.get('headphone_count') or 0)
            hp_conf = float(result.get('headphone_confidence') or 0.0)
            mon_cnt = int(result.get('monitor_count') or 0)
            person_cnt = int(result.get('person_count') or 0)
            face_cnt = int(result.get('face_count') or 0)
            laptop_cnt = int(result.get('laptop_count') or 0)
            susp_items = result.get('suspicious_items') or []
            cloud_ver = bool(result.get('cloud_verified'))

            live_alert = None
            if phone_cnt > 0 and phone_conf >= phone_soft:
                live_alert = {
                    'type': 'phone_detected',
                    'title': 'Phone Detected (Mobile Cam)',
                    'message': f"Secondary mobile phone spotted on mobile camera ({round(phone_conf * 100)}% conf.)! Remove it immediately.",
                    'severity': 'high' if (cloud_ver and phone_conf >= phone_block) else 'medium',
                    'camera_source': 'mobile',
                    'confidence': round(phone_conf, 3),
                    'cloud_verified': cloud_ver,
                    'status': 'detecting',
                }
            elif hp_cnt > 0 and hp_conf >= hp_block * 0.8:
                live_alert = {
                    'type': 'forbidden_item',
                    'title': 'Headphones Detected (Mobile Cam)',
                    'message': f"Headphones/earpiece detected on mobile camera ({round(hp_conf * 100)}% conf.)! Remove immediately.",
                    'severity': 'high' if (cloud_ver and hp_conf >= hp_block) else 'medium',
                    'camera_source': 'mobile',
                    'confidence': round(hp_conf, 3),
                    'cloud_verified': cloud_ver,
                    'status': 'detecting',
                }
            elif viols.get('multiple_people'):
                cnt = max(person_cnt, face_cnt)
                live_alert = {
                    'type': 'multiple_people',
                    'title': 'Multiple People (Mobile Cam)',
                    'message': f"{cnt} people detected on mobile camera! Only the registered student is allowed.",
                    'severity': 'high' if cloud_ver else 'medium',
                    'camera_source': 'mobile',
                    'confidence': 0.90 if cloud_ver else 0.75,
                    'cloud_verified': cloud_ver,
                    'status': 'detecting',
                }
            elif viols.get('multiple_laptops') and cloud_ver:
                live_alert = {
                    'type': 'suspicious_environment',
                    'title': 'Extra Laptop (Mobile Cam)',
                    'message': f"{laptop_cnt} laptops detected on mobile camera (only 1 allowed).",
                    'severity': 'high',
                    'camera_source': 'mobile',
                    'confidence': round(float(result.get('laptop_confidence') or 0.85), 3),
                    'cloud_verified': True,
                    'status': 'detecting',
                }
            elif mon_cnt > 0 and cloud_ver:
                live_alert = {
                    'type': 'suspicious_environment',
                    'title': 'Secondary Screen/TV (Mobile Cam)',
                    'message': f"External monitor/TV detected in desk view ({mon_cnt}). Only 1 laptop is allowed.",
                    'severity': 'medium',
                    'camera_source': 'mobile',
                    'confidence': 0.78,
                    'cloud_verified': True,
                    'status': 'detecting',
                }
            elif result.get('book_detected') and cloud_ver:
                item_label = susp_items[0].get('label', 'book/notes') if susp_items else 'book/notes'
                live_alert = {
                    'type': 'forbidden_item',
                    'title': 'Prohibited Item (Mobile Cam)',
                    'message': f"Suspicious item ({item_label}) detected on desk via mobile camera.",
                    'severity': 'high' if book_block <= 0.65 else 'medium',
                    'camera_source': 'mobile',
                    'confidence': 0.82,
                    'cloud_verified': True,
                    'status': 'detecting',
                }
            elif result.get('identity_checked') and not result.get('identity_uncertain', False) and not result.get('same_person', True):
                conf = float(result.get('same_person_confidence') or 0.8)
                if conf >= 0.78:
                    live_alert = {
                        'type': 'identity_mismatch',
                        'title': 'Identity Mismatch (Mobile Cam)',
                        'message': result.get('identity_reason') or 'Unauthorized person detected on mobile camera.',
                        'severity': 'high',
                        'camera_source': 'mobile',
                        'confidence': round(conf, 3),
                        'cloud_verified': cloud_ver,
                        'status': 'detecting',
                    }
            set_mobile_live_alert(session_id, live_alert)
            if live_alert:
                result['live_mobile_alert'] = live_alert

        return Response(result)
    except Exception as exc:
        logger.exception("Mobile cloud analyze_frame failed: %s", exc)
        return Response({'ok': False, 'error': 'Cloud AI analysis temporarily unavailable.'}, status=status.HTTP_502_BAD_GATEWAY)


# ─── Faculty "AI Exam Proctoring" Dashboard APIs ─────────────────────
@api_view(['GET'])
@permission_classes([IsAuthenticated])
def faculty_proctoring_overview(request):
    """Role-scoped overview for the Faculty AI Exam Proctoring command center."""
    if not _is_faculty(request.user):
        return Response({'error': 'Authorized faculty access required.'}, status=status.HTTP_403_FORBIDDEN)

    exam_filter = request.query_params.get('exam_id')
    if request.user.role == 'admin':
        exams_qs = Exam.objects.all()
        sessions_qs = ExamSession.objects.select_related(
            'enrollment', 'enrollment__exam', 'enrollment__student', 'registered_device'
        ).all()
    else:
        exams_qs = Exam.objects.filter(instructor=request.user)
        sessions_qs = ExamSession.objects.select_related(
            'enrollment', 'enrollment__exam', 'enrollment__student', 'registered_device'
        ).filter(enrollment__exam__instructor=request.user)

    if exam_filter:
        sessions_qs = sessions_qs.filter(enrollment__exam_id=exam_filter)

    sessions = list(sessions_qs.order_by('-session_start'))
    for s in sessions:
        _apply_heartbeat_staleness(s)

    active_sessions = [s for s in sessions if s.status in ('active', 'paused', 'resumed')]
    active_exam_ids = {s.enrollment.exam_id for s in active_sessions}

    # Dashboard analytics strictly scoped to instructor's students & exams
    pending_rechecks = sum(1 for s in sessions if s.recheck_status == 'pending')
    analytics = {
        'active_examinations': len(active_exam_ids) or exams_qs.filter(status__in=('published', 'active')).count(),
        'total_monitored_students': len(sessions),
        'verified_students': sum(1 for s in sessions if s.security_status == 'verified' and s.face_verified),
        'students_with_warnings': sum(1 for s in sessions if s.warning_count > 0),
        'students_requiring_review': sum(
            1 for s in sessions if s.security_status == 'requires_review' or s.faculty_review_status == 'flagged' or s.recheck_status == 'pending'
        ),
        'confirmed_violations': sum(
            1 for s in sessions if s.security_status == 'confirmed_violation' or s.faculty_review_status == 'confirmed_violation'
        ),
        'pending_rechecks': pending_rechecks,
    }

    session_cards = []
    for s in sessions:
        enrollment = s.enrollment
        student = enrollment.student
        exam = enrollment.exam
        total_q = s.total_questions or exam.questions.count() or 1
        answered_q = len(s.saved_answers_json or {})
        progress_pct = min(100, round((answered_q / total_q) * 100)) if total_q > 0 else 0
        if enrollment.status in ('submitted', 'completed'):
            progress_pct = 100

        latest_alert = ProctoringViolation.objects.filter(enrollment=enrollment).order_by('-detected_at').first()
        all_viols = ProctoringViolation.objects.filter(enrollment=enrollment)
        active_viols = all_viols.exclude(review_decision='dismissed')
        policy = get_or_default_policy(exam)

        laptop_frame = get_live_frame(s.id, 'laptop')
        mobile_frame = get_live_frame(s.id, 'mobile')

        # Guaranteed image preview fallback so Admin Panel NEVER shows blank boxes when evidence/ref exists!
        laptop_preview_url = None
        laptop_preview_type = 'none'
        if laptop_frame and laptop_frame.get('data_url'):
            laptop_preview_url = laptop_frame['data_url']
            laptop_preview_type = 'live'
        else:
            latest_lap_ev = all_viols.filter(camera_source='laptop').exclude(evidence_screenshot='').order_by('-detected_at').first()
            if latest_lap_ev:
                laptop_preview_url = f"/api/proctoring/evidence/{latest_lap_ev.id}/"
                laptop_preview_type = 'evidence'
            else:
                latest_fv = FaceVerificationRecord.objects.filter(session=s).exclude(snapshot='').order_by('-timestamp').first()
                if latest_fv:
                    laptop_preview_url = f"/api/proctoring/face-snapshot/{latest_fv.id}/"
                    laptop_preview_type = 'face_snapshot'
                else:
                    stu_ref = StudentFaceIdentity.objects.filter(student=student).exclude(reference_image='').first()
                    if stu_ref:
                        laptop_preview_url = f"/api/proctoring/student-reference/{student.id}/"
                        laptop_preview_type = 'reference'

        mobile_preview_url = None
        mobile_preview_type = 'none'
        if mobile_frame and mobile_frame.get('data_url'):
            mobile_preview_url = mobile_frame['data_url']
            mobile_preview_type = 'live'
        else:
            latest_mob_ev = all_viols.filter(camera_source='mobile').exclude(evidence_screenshot='').order_by('-detected_at').first()
            if latest_mob_ev:
                mobile_preview_url = f"/api/proctoring/evidence/{latest_mob_ev.id}/"
                mobile_preview_type = 'evidence'

        session_cards.append({
            'id': s.id,
            'enrollment_id': enrollment.id,
            'exam_id': exam.id,
            'exam_title': exam.title,
            'course_name': exam.course_name or (exam.course.title if exam.course else ''),
            'student_id': student.id,
            'student_name': student.get_full_name() or student.username,
            'student_email': student.email,
            'status': s.status,
            'enrollment_status': enrollment.status,
            'is_paused': s.is_paused,
            'paused_at': s.paused_at,
            'pause_reason': s.pause_reason,
            'is_blocked': enrollment.is_blocked,
            'is_auto_submitted': enrollment.is_auto_submitted,
            'score_percent': round(enrollment.percentage or 0, 1) if enrollment.status in ('submitted', 'completed') else None,
            'exam_result': enrollment.result if enrollment.status in ('submitted', 'completed') else None,
            'reverification_requested': s.reverification_requested,
            'recheck_status': s.recheck_status,
            'recheck_requested_at': s.recheck_requested_at,
            'recheck_reason': s.recheck_reason,
            'recheck_reviewed_at': s.recheck_reviewed_at,
            'face_verified': s.face_verified,
            'initial_face_confidence': s.initial_face_confidence,
            'device_verified': s.device_verified,
            'device_name': s.registered_device.device_name if s.registered_device else None,
            'laptop_camera_connected': s.laptop_camera_connected,
            'mobile_camera_connected': s.mobile_camera_connected,
            'mobile_transport_mode': s.mobile_transport_mode,
            'monitoring_active': s.monitoring_active,
            'progress_percent': progress_pct,
            'answered_count': answered_q,
            'total_questions': total_q,
            'remaining_seconds': s.remaining_seconds,
            'warning_count': s.warning_count,
            'max_violations': int(policy.suspension_threshold or 5),
            'critical_event_count': s.critical_event_count,
            'total_violations': s.total_violations,
            'violation_breakdown': _compute_violation_breakdown(active_viols),
            'integrity_score': enrollment.integrity_score,
            'security_status': s.security_status,
            'faculty_review_status': s.faculty_review_status,
            'faculty_remarks': s.faculty_remarks,
            'session_start': s.session_start,
            'session_end': s.session_end,
            'laptop_frame': laptop_preview_url,
            'laptop_preview_type': laptop_preview_type,
            'laptop_telemetry': get_camera_telemetry(s.id, 'laptop') if laptop_preview_type == 'live' else None,
            'mobile_frame': mobile_preview_url,
            'mobile_preview_type': mobile_preview_type,
            'mobile_telemetry': get_camera_telemetry(s.id, 'mobile') if mobile_preview_type == 'live' else None,
            'live_mobile_alert': get_mobile_live_alert(s.id),
            'latest_alert': ProctoringViolationSerializer(latest_alert, context={'request': request}).data if latest_alert else None,
            'student_reference_url': f"/api/proctoring/student-reference/{student.id}/" if StudentFaceIdentity.objects.filter(student=student).exclude(reference_image='').exists() else None,
        })

    recent_alerts_qs = ProctoringViolation.objects.filter(
        enrollment__exam__in=exams_qs
    ).select_related('enrollment', 'enrollment__student', 'enrollment__exam').order_by('-detected_at')[:100]

    exam_list_payload = []
    for e in exams_qs.order_by('-created_at'):
        exam_list_payload.append({
            'id': e.id,
            'title': e.title,
            'status': e.status,
            'session_count': ExamSession.objects.filter(enrollment__exam=e).count(),
            'alert_count': ProctoringViolation.objects.filter(enrollment__exam=e).count(),
        })

    recheck_queue = [
        sc for sc in session_cards if sc.get('recheck_status') == 'pending'
    ]
    return Response({
        'analytics': analytics,
        'exams': exam_list_payload,
        'sessions': session_cards,
        'recheck_queue': recheck_queue,
        'recent_alerts': ProctoringViolationSerializer(recent_alerts_qs, many=True, context={'request': request}).data,
    })


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def faculty_pause_session(request, session_id):
    session = ExamSession.objects.select_related('enrollment', 'enrollment__exam').filter(id=session_id).first()
    if not session:
        return Response({'error': 'Session not found.'}, status=status.HTTP_404_NOT_FOUND)
    if not _can_manage_exam(request.user, session.enrollment.exam):
        return Response({'error': 'Unauthorized.'}, status=status.HTTP_403_FORBIDDEN)

    reason = (request.data.get('reason') or 'Examination paused by faculty proctor for verification.').strip()
    session.is_paused = True
    session.status = 'paused'
    session.paused_at = timezone.now()
    session.paused_by_role = 'faculty'
    session.pause_reason = reason
    session.save(update_fields=['is_paused', 'status', 'paused_at', 'paused_by_role', 'pause_reason'])

    ActivityLog.objects.create(session=session, activity_type='faculty_action', description=f"Faculty paused exam: {reason}")
    log_audit('faculty_paused_session', actor=request.user, session=session, resource_type='ExamSession', resource_id=session.id, details={'reason': reason}, request=request)
    return Response({'status': 'paused', 'is_paused': True, 'pause_reason': reason})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def faculty_resume_session(request, session_id):
    session = ExamSession.objects.select_related('enrollment', 'enrollment__exam').filter(id=session_id).first()
    if not session:
        return Response({'error': 'Session not found.'}, status=status.HTTP_404_NOT_FOUND)
    if not _can_manage_exam(request.user, session.enrollment.exam):
        return Response({'error': 'Unauthorized.'}, status=status.HTTP_403_FORBIDDEN)

    remarks = (request.data.get('remarks') or '').strip()
    if session.paused_at:
        session.total_paused_seconds += int(max(0, (timezone.now() - session.paused_at).total_seconds()))
    session.is_paused = False
    session.status = 'resumed'
    session.paused_at = None
    session.pause_reason = ''
    if remarks:
        session.faculty_remarks = remarks
    session.save(update_fields=['is_paused', 'status', 'paused_at', 'pause_reason', 'total_paused_seconds', 'faculty_remarks'])

    ActivityLog.objects.create(session=session, activity_type='faculty_action', description=f"Faculty resumed exam. {remarks}")
    log_audit('faculty_resumed_session', actor=request.user, session=session, resource_type='ExamSession', resource_id=session.id, details={'remarks': remarks}, request=request)
    return Response({'status': 'resumed', 'is_paused': False})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def faculty_terminate_session(request, session_id):
    session = ExamSession.objects.select_related('enrollment', 'enrollment__exam').filter(id=session_id).first()
    if not session:
        return Response({'error': 'Session not found.'}, status=status.HTTP_404_NOT_FOUND)
    if not _can_manage_exam(request.user, session.enrollment.exam):
        return Response({'error': 'Unauthorized.'}, status=status.HTTP_403_FORBIDDEN)

    reason = (request.data.get('reason') or 'Terminated by authorized faculty proctor.').strip()
    session.status = 'terminated'
    session.is_paused = True
    session.pause_reason = reason
    session.faculty_remarks = reason
    session.faculty_review_status = request.data.get('review_status', 'flagged')
    session.session_end = timezone.now()
    session.monitoring_active = False
    session.reviewed_by = request.user
    session.reviewed_at = timezone.now()
    policy = get_or_default_policy(session.enrollment.exam)
    session.security_status = _compute_security_status(session, policy)
    session.save()

    session.enrollment.is_blocked = True
    session.enrollment.save(update_fields=['is_blocked'])
    clear_session_frames(session.id)

    ActivityLog.objects.create(session=session, activity_type='faculty_action', description=f"Faculty terminated exam: {reason}")
    log_audit('faculty_terminated_session', actor=request.user, session=session, resource_type='ExamSession', resource_id=session.id, details={'reason': reason}, request=request)
    return Response({'status': 'terminated', 'is_blocked': True, 'security_status': session.security_status})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def faculty_approve_recheck(request, session_id):
    """Approve a student's recheck request: restore access immediately & optionally forgive unreviewed violations."""
    session = ExamSession.objects.select_related('enrollment', 'enrollment__exam').filter(id=session_id).first()
    if not session:
        return Response({'error': 'Session not found.'}, status=status.HTTP_404_NOT_FOUND)
    if not _can_manage_exam(request.user, session.enrollment.exam):
        return Response({'error': 'Unauthorized.'}, status=status.HTTP_403_FORBIDDEN)

    remarks = (request.data.get('remarks') or 'Approved after admin dual-camera timeline review.').strip()
    forgive_latest = bool(request.data.get('forgive_latest', True))

    if forgive_latest:
        latest_pending = ProctoringViolation.objects.filter(
            enrollment=session.enrollment,
            review_decision='pending',
        ).order_by('-detected_at').first()
        if latest_pending:
            latest_pending.review_decision = 'dismissed'
            latest_pending.reviewed = True
            latest_pending.reviewed_by = request.user
            latest_pending.reviewed_at = timezone.now()
            latest_pending.reviewer_notes = f'Dismissed on recheck approval. {remarks}'.strip()
            latest_pending.save(update_fields=['review_decision', 'reviewed', 'reviewed_by', 'reviewed_at', 'reviewer_notes'])

    if session.paused_at:
        session.total_paused_seconds += int(max(0, (timezone.now() - session.paused_at).total_seconds()))
    session.is_paused = False
    session.status = 'resumed'
    session.paused_at = None
    session.pause_reason = ''
    session.reverification_requested = False
    session.recheck_status = 'approved'
    session.recheck_reviewed_at = timezone.now()
    session.recheck_reviewed_by = request.user
    session.monitoring_active = True
    session.faculty_remarks = remarks
    if session.enrollment.is_blocked and session.enrollment.status not in ('submitted', 'completed'):
        session.enrollment.is_blocked = False
        session.enrollment.save(update_fields=['is_blocked'])
    session.save(update_fields=[
        'is_paused', 'status', 'paused_at', 'pause_reason', 'total_paused_seconds',
        'reverification_requested', 'recheck_status', 'recheck_reviewed_at',
        'recheck_reviewed_by', 'monitoring_active', 'faculty_remarks',
    ])
    _recompute_session_metrics(session)
    ActivityLog.objects.create(session=session, activity_type='faculty_action', description=f"Recheck APPROVED — exam access restored. {remarks}")
    log_audit('faculty_approved_recheck', actor=request.user, session=session, resource_type='ExamSession', resource_id=session.id, details={'remarks': remarks, 'forgive_latest': forgive_latest}, request=request)
    return Response({'status': 'resumed', 'recheck_status': 'approved', 'is_paused': False, 'is_blocked': session.enrollment.is_blocked, 'warning_count': session.warning_count})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def faculty_reject_recheck(request, session_id):
    """Reject a student's recheck request: keep blocked & finalize exam so student moves to results."""
    session = ExamSession.objects.select_related('enrollment', 'enrollment__exam').filter(id=session_id).first()
    if not session:
        return Response({'error': 'Session not found.'}, status=status.HTTP_404_NOT_FOUND)
    if not _can_manage_exam(request.user, session.enrollment.exam):
        return Response({'error': 'Unauthorized.'}, status=status.HTTP_403_FORBIDDEN)

    remarks = (request.data.get('remarks') or 'Violation confirmed after admin review. Examination finalized.').strip()
    now = timezone.now()
    session.status = 'terminated'
    session.is_paused = True
    session.monitoring_active = False
    session.pause_reason = remarks
    session.recheck_status = 'rejected'
    session.recheck_reviewed_at = now
    session.recheck_reviewed_by = request.user
    session.faculty_remarks = remarks
    session.faculty_review_status = 'confirmed_violation'
    session.session_end = session.session_end or now
    session.reviewed_by = request.user
    session.reviewed_at = now
    policy = get_or_default_policy(session.enrollment.exam)
    session.security_status = _compute_security_status(session, policy)
    session.save()

    session.enrollment.is_blocked = True
    session.enrollment.is_auto_submitted = True
    session.enrollment.save(update_fields=['is_blocked', 'is_auto_submitted'])
    clear_session_frames(session.id)

    ActivityLog.objects.create(session=session, activity_type='faculty_action', description=f"Recheck REJECTED — exam finalized. {remarks}")
    log_audit('faculty_rejected_recheck', actor=request.user, session=session, resource_type='ExamSession', resource_id=session.id, details={'remarks': remarks}, request=request)
    return Response({'status': 'terminated', 'recheck_status': 'rejected', 'is_blocked': True})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def faculty_request_reverification(request, session_id):
    session = ExamSession.objects.select_related('enrollment', 'enrollment__exam').filter(id=session_id).first()
    if not session:
        return Response({'error': 'Session not found.'}, status=status.HTTP_404_NOT_FOUND)
    if not _can_manage_exam(request.user, session.enrollment.exam):
        return Response({'error': 'Unauthorized.'}, status=status.HTTP_403_FORBIDDEN)

    reason = (request.data.get('reason') or 'Faculty requested live identity re-verification.').strip()
    session.reverification_requested = True
    session.reverification_reason = reason
    session.save(update_fields=['reverification_requested', 'reverification_reason'])

    ActivityLog.objects.create(session=session, activity_type='faculty_action', description=f"Requested identity re-verification: {reason}")
    log_audit('faculty_requested_reverification', actor=request.user, session=session, resource_type='ExamSession', resource_id=session.id, details={'reason': reason}, request=request)
    return Response({'reverification_requested': True, 'reason': reason})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def faculty_review_session(request, session_id):
    session = ExamSession.objects.select_related('enrollment', 'enrollment__exam').filter(id=session_id).first()
    if not session:
        return Response({'error': 'Session not found.'}, status=status.HTTP_404_NOT_FOUND)
    if not _can_manage_exam(request.user, session.enrollment.exam):
        return Response({'error': 'Unauthorized.'}, status=status.HTTP_403_FORBIDDEN)

    review_status = request.data.get('faculty_review_status', session.faculty_review_status)
    remarks = request.data.get('faculty_remarks', session.faculty_remarks)
    if review_status not in ('pending', 'cleared', 'flagged', 'confirmed_violation'):
        return Response({'error': 'Invalid faculty_review_status.'}, status=status.HTTP_400_BAD_REQUEST)

    session.faculty_review_status = review_status
    session.faculty_remarks = (remarks or '').strip()
    session.reviewed_by = request.user
    session.reviewed_at = timezone.now()
    policy = get_or_default_policy(session.enrollment.exam)
    session.security_status = _compute_security_status(session, policy)
    session.save()

    log_audit(
        action='faculty_reviewed_session',
        actor=request.user,
        session=session,
        resource_type='ExamSession',
        resource_id=session.id,
        details={'review_status': review_status, 'security_status': session.security_status},
        request=request,
    )
    return Response(ExamSessionSerializer(session, context={'request': request}).data)


# ─── Protected Evidence Snapshot Endpoint (RBAC) ─────────────────────
@api_view(['GET'])
@permission_classes([IsAuthenticated])
def protected_evidence(request, violation_id):
    violation = ProctoringViolation.objects.select_related('enrollment', 'enrollment__exam', 'enrollment__student').filter(id=violation_id).first()
    if not violation or not violation.evidence_screenshot:
        raise Http404('Evidence snapshot not found.')

    if violation.enrollment.student_id != request.user.id and not _can_manage_exam(request.user, violation.enrollment.exam):
        return Response({'error': 'Forbidden'}, status=status.HTTP_403_FORBIDDEN)

    path = violation.evidence_screenshot.path
    if not os.path.isfile(path):
        raise Http404('Evidence file unavailable.')
    return FileResponse(open(path, 'rb'), content_type='image/jpeg')


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def protected_face_snapshot(request, record_id):
    rec = FaceVerificationRecord.objects.select_related('session', 'session__enrollment', 'session__enrollment__exam').filter(id=record_id).first()
    if not rec or not rec.snapshot:
        raise Http404('Face snapshot not found.')
    if rec.student_id != request.user.id and not (
        rec.session and _can_manage_exam(request.user, rec.session.enrollment.exam)
    ) and not _is_faculty(request.user):
        return Response({'error': 'Forbidden'}, status=status.HTTP_403_FORBIDDEN)
    path = rec.snapshot.path
    if not os.path.isfile(path):
        raise Http404('Snapshot file unavailable.')
    return FileResponse(open(path, 'rb'), content_type='image/jpeg')


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def protected_student_reference(request, student_id):
    if request.user.id != student_id and not _is_faculty(request.user):
        return Response({'error': 'Forbidden'}, status=status.HTTP_403_FORBIDDEN)
    ident = StudentFaceIdentity.objects.filter(student_id=student_id).exclude(reference_image='').first()
    if not ident or not ident.reference_image:
        raise Http404('Reference photo not found.')
    path = ident.reference_image.path
    if not os.path.isfile(path):
        raise Http404('Reference file unavailable.')
    response = FileResponse(open(path, 'rb'), content_type='image/jpeg')
    response['Cache-Control'] = 'private, no-store, max-age=0'
    return response


# ─── Audit Logs & Data Retention ─────────────────────────────────────
@api_view(['GET'])
@permission_classes([IsAuthenticated])
def security_audit_logs(request):
    if not _is_faculty(request.user):
        return Response({'error': 'Authorized faculty access required.'}, status=status.HTTP_403_FORBIDDEN)
    if request.user.role == 'admin':
        qs = SecurityAuditLog.objects.all()
    else:
        qs = SecurityAuditLog.objects.filter(
            Q(session__enrollment__exam__instructor=request.user) | Q(actor=request.user)
        )
    return Response(SecurityAuditLogSerializer(qs[:100], many=True).data)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def retention_cleanup(request):
    if not _is_faculty(request.user):
        return Response({'error': 'Authorized faculty/admin access required.'}, status=status.HTTP_403_FORBIDDEN)
    days = request.data.get('retention_days')
    result = enforce_data_retention(days=int(days) if days else None)
    log_audit('retention_cleanup_executed', actor=request.user, resource_type='System', details=result, request=request)
    return Response(result)


# ─── Activity & ScreenCapture ViewSets (Preserved) ───────────────────
class ActivityLogViewSet(viewsets.ModelViewSet):
    queryset = ActivityLog.objects.all()
    serializer_class = ActivityLogSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        user = self.request.user
        if user.role == 'admin':
            return ActivityLog.objects.all()
        if _is_faculty(user):
            return ActivityLog.objects.filter(session__enrollment__exam__instructor=user)
        return ActivityLog.objects.filter(session__enrollment__student=user)

    @action(detail=False, methods=['post'])
    def log_activity(self, request):
        session_id = request.data.get('session_id')
        activity_type = request.data.get('activity_type')
        description = request.data.get('description', '')
        metadata = request.data.get('metadata', {})
        try:
            activity = ActivityLog.objects.create(
                session_id=session_id,
                activity_type=activity_type,
                description=description,
                metadata=metadata,
            )
            return Response(ActivityLogSerializer(activity).data, status=status.HTTP_201_CREATED)
        except Exception as e:
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)


class ScreenCaptureViewSet(viewsets.ModelViewSet):
    queryset = ScreenCapture.objects.all()
    serializer_class = ScreenCaptureSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        user = self.request.user
        if user.role == 'admin':
            return ScreenCapture.objects.all()
        if _is_faculty(user):
            return ScreenCapture.objects.filter(session__enrollment__exam__instructor=user)
        return ScreenCapture.objects.filter(session__enrollment__student=user)

    @action(detail=False, methods=['post'])
    def capture_screenshot(self, request):
        session_id = request.data.get('session_id')
        reason = request.data.get('reason', 'random')
        try:
            if 'image' not in request.FILES:
                return Response({'error': 'No image provided'}, status=status.HTTP_400_BAD_REQUEST)
            capture = ScreenCapture.objects.create(
                session_id=session_id,
                image=request.FILES['image'],
                reason=reason,
            )
            session = capture.session
            session.total_screenshots += 1
            session.save(update_fields=['total_screenshots'])
            return Response(ScreenCaptureSerializer(capture).data, status=status.HTTP_201_CREATED)
        except Exception as e:
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
