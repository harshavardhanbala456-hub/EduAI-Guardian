from django.urls import include, path
from rest_framework.routers import DefaultRouter
from .views import (
    ActivityLogViewSet,
    ExamSessionViewSet,
    ProctoringViolationViewSet,
    RegisteredDeviceViewSet,
    ScreenCaptureViewSet,
    cloud_proctoring_health,
    face_identity_delete,
    face_identity_register,
    face_identity_status,
    faculty_approve_recheck,
    faculty_pause_session,
    faculty_proctoring_overview,
    faculty_reject_recheck,
    faculty_request_reverification,
    faculty_resume_session,
    faculty_review_session,
    faculty_terminate_session,
    mobile_pairing_analyze_frame,
    mobile_pairing_claim,
    mobile_pairing_event,
    mobile_pairing_frame,
    mobile_pairing_heartbeat,
    mobile_pairing_reconnect,
    mobile_pairing_signal,
    mobile_pairing_signals,
    mobile_pairing_verify_face,
    proctoring_policies,
    protected_evidence,
    protected_face_snapshot,
    protected_student_reference,
    retention_cleanup,
    security_audit_logs,
)

router = DefaultRouter()
router.register(r'violations', ProctoringViolationViewSet, basename='violation')
router.register(r'sessions', ExamSessionViewSet, basename='session')
router.register(r'activities', ActivityLogViewSet, basename='activity')
router.register(r'screenshots', ScreenCaptureViewSet, basename='screenshot')
router.register(r'devices', RegisteredDeviceViewSet, basename='device')

urlpatterns = [
    path('', include(router.urls)),
    # Face Identity Enrollment & Management
    path('face-identity/status/', face_identity_status, name='face-identity-status'),
    path('face-identity/register/', face_identity_register, name='face-identity-register'),
    path('face-identity/delete/', face_identity_delete, name='face-identity-delete'),
    # Configurable Policies
    path('policies/', proctoring_policies, name='proctoring-policies'),
    # Public Single-Use Token Mobile Pairing & WebRTC Signaling
    path('cloud-health/', cloud_proctoring_health, name='cloud-proctoring-health'),
    path('pairing/claim/', mobile_pairing_claim, name='mobile-pairing-claim'),
    path('pairing/reconnect/', mobile_pairing_reconnect, name='mobile-pairing-reconnect'),
    path('pairing/heartbeat/', mobile_pairing_heartbeat, name='mobile-pairing-heartbeat'),
    path('pairing/frame/', mobile_pairing_frame, name='mobile-pairing-frame'),
    path('pairing/analyze-frame/', mobile_pairing_analyze_frame, name='mobile-pairing-analyze-frame'),
    path('pairing/signal/', mobile_pairing_signal, name='mobile-pairing-signal'),
    path('pairing/signals/', mobile_pairing_signals, name='mobile-pairing-signals'),
    path('pairing/event/', mobile_pairing_event, name='mobile-pairing-event'),
    path('pairing/verify-face/', mobile_pairing_verify_face, name='mobile-pairing-verify-face'),
    # Faculty AI Exam Proctoring Command Center
    path('faculty/overview/', faculty_proctoring_overview, name='faculty-proctoring-overview'),
    path('faculty/sessions/<int:session_id>/pause/', faculty_pause_session, name='faculty-pause-session'),
    path('faculty/sessions/<int:session_id>/resume/', faculty_resume_session, name='faculty-resume-session'),
    path('faculty/sessions/<int:session_id>/terminate/', faculty_terminate_session, name='faculty-terminate-session'),
    path('faculty/sessions/<int:session_id>/approve_recheck/', faculty_approve_recheck, name='faculty-approve-recheck'),
    path('faculty/sessions/<int:session_id>/reject_recheck/', faculty_reject_recheck, name='faculty-reject-recheck'),
    path('faculty/sessions/<int:session_id>/request_reverification/', faculty_request_reverification, name='faculty-request-reverification'),
    path('faculty/sessions/<int:session_id>/review/', faculty_review_session, name='faculty-review-session'),
    # Protected Evidence, Audit Logs & Retention
    path('evidence/<int:violation_id>/', protected_evidence, name='protected-evidence'),
    path('face-snapshot/<int:record_id>/', protected_face_snapshot, name='protected-face-snapshot'),
    path('student-reference/<int:student_id>/', protected_student_reference, name='protected-student-reference'),
    path('audit-logs/', security_audit_logs, name='security-audit-logs'),
    path('retention/cleanup/', retention_cleanup, name='retention-cleanup'),
]
