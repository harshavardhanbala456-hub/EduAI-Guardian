from django.contrib import admin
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
)


@admin.register(RegisteredDevice)
class RegisteredDeviceAdmin(admin.ModelAdmin):
    list_display = ['student', 'device_name', 'token_prefix', 'is_active', 'is_verified', 'last_seen_at']
    list_filter = ['is_active', 'is_verified', 'requires_reverification']
    search_fields = ['student__username', 'device_name', 'token_prefix']
    readonly_fields = ['token_hash', 'token_prefix', 'created_at', 'last_seen_at']


@admin.register(StudentFaceIdentity)
class StudentFaceIdentityAdmin(admin.ModelAdmin):
    list_display = ['student', 'model_version', 'consent_given', 'enrolled_at', 'updated_at']
    list_filter = ['consent_given', 'model_version']
    search_fields = ['student__username']
    readonly_fields = ['enrolled_at', 'updated_at']


@admin.register(ProctoringPolicy)
class ProctoringPolicyAdmin(admin.ModelAdmin):
    list_display = ['exam', 'warning_threshold', 'suspension_threshold', 'require_mobile_camera', 'auto_pause_on_critical', 'data_retention_days']
    list_filter = ['require_mobile_camera', 'auto_pause_on_critical', 'auto_terminate_enabled']


@admin.register(ProctoringViolation)
class ProctoringViolationAdmin(admin.ModelAdmin):
    list_display = ['enrollment', 'violation_type', 'camera_source', 'severity', 'review_decision', 'is_uncertain', 'detected_at']
    list_filter = ['violation_type', 'camera_source', 'severity', 'review_decision', 'is_uncertain', 'reviewed']
    search_fields = ['enrollment__student__username', 'description']
    readonly_fields = ['detected_at']


@admin.register(ExamSession)
class ExamSessionAdmin(admin.ModelAdmin):
    list_display = [
        'enrollment', 'status', 'face_verified', 'device_verified',
        'mobile_camera_connected', 'is_paused', 'security_status',
        'faculty_review_status', 'total_violations',
    ]
    list_filter = ['status', 'security_status', 'faculty_review_status', 'is_paused', 'mobile_camera_connected']
    search_fields = ['enrollment__student__username', 'enrollment__exam__title']
    readonly_fields = ['session_start', 'session_end']


@admin.register(MobilePairingToken)
class MobilePairingTokenAdmin(admin.ModelAdmin):
    list_display = ['session', 'token_prefix', 'status', 'expires_at', 'reconnect_count', 'created_at']
    list_filter = ['status']
    readonly_fields = ['token_hash', 'mobile_session_secret_hash', 'created_at']


@admin.register(CameraConnectionEvent)
class CameraConnectionEventAdmin(admin.ModelAdmin):
    list_display = ['session', 'camera_source', 'event_type', 'timestamp']
    list_filter = ['camera_source', 'event_type']
    readonly_fields = ['timestamp']


@admin.register(FaceVerificationRecord)
class FaceVerificationRecordAdmin(admin.ModelAdmin):
    list_display = ['student', 'session', 'verification_phase', 'result', 'similarity_score', 'confidence', 'timestamp']
    list_filter = ['verification_phase', 'result']
    readonly_fields = ['timestamp']


@admin.register(SecurityAuditLog)
class SecurityAuditLogAdmin(admin.ModelAdmin):
    list_display = ['action', 'actor', 'resource_type', 'resource_id', 'ip_address', 'timestamp']
    list_filter = ['action', 'resource_type']
    readonly_fields = ['timestamp']


@admin.register(ActivityLog)
class ActivityLogAdmin(admin.ModelAdmin):
    list_display = ['session', 'activity_type', 'timestamp']
    list_filter = ['activity_type', 'timestamp']
    search_fields = ['description']
    readonly_fields = ['timestamp']


@admin.register(ScreenCapture)
class ScreenCaptureAdmin(admin.ModelAdmin):
    list_display = ['session', 'timestamp', 'reason', 'flagged']
    list_filter = ['reason', 'flagged', 'timestamp']
    readonly_fields = ['timestamp']
