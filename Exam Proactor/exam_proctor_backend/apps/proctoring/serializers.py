from rest_framework import serializers
from exam_proctor_backend.apps.proctoring.models import (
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
    ActivityLog,
)


class RegisteredDeviceSerializer(serializers.ModelSerializer):
    class Meta:
        model = RegisteredDevice
        fields = [
            'id', 'device_name', 'device_label', 'token_prefix',
            'platform', 'browser_family', 'screen_signature',
            'is_active', 'is_verified', 'requires_reverification',
            'last_verified_at', 'last_seen_at', 'revoked_at', 'created_at',
        ]
        read_only_fields = ['id', 'token_prefix', 'last_verified_at', 'last_seen_at', 'revoked_at', 'created_at']


class StudentFaceIdentitySerializer(serializers.ModelSerializer):
    has_descriptor = serializers.SerializerMethodField()
    has_reference_image = serializers.SerializerMethodField()
    reference_image_url = serializers.SerializerMethodField()

    class Meta:
        model = StudentFaceIdentity
        fields = [
            'id', 'model_version', 'consent_given', 'consent_timestamp',
            'has_descriptor', 'has_reference_image', 'reference_image_url',
            'enrolled_at', 'updated_at',
        ]
        read_only_fields = fields

    def get_has_descriptor(self, obj):
        return bool(obj.encrypted_descriptor)

    def get_has_reference_image(self, obj):
        return bool(obj.reference_image and obj.reference_image.name)

    def get_reference_image_url(self, obj):
        if obj.reference_image and obj.reference_image.name:
            ts = int(obj.updated_at.timestamp()) if obj.updated_at else 0
            return f"/api/proctoring/student-reference/{obj.student_id}/?v={ts}"
        return None


class ProctoringPolicySerializer(serializers.ModelSerializer):
    exam_title = serializers.CharField(source='exam.title', read_only=True, default='Global Default')

    class Meta:
        model = ProctoringPolicy
        fields = [
            'id', 'exam', 'exam_title',
            'warning_threshold', 'suspension_threshold',
            'absence_grace_seconds', 'mobile_disconnect_grace_seconds',
            'periodic_face_check_seconds', 'face_match_threshold',
            'auto_pause_on_critical', 'auto_terminate_enabled',
            'require_mobile_camera', 'require_device_verification',
            'require_face_verification', 'allow_evidence_snapshots',
            'qr_token_ttl_seconds', 'data_retention_days', 'updated_at',
        ]
        read_only_fields = ['id', 'updated_at']


class ProctoringViolationSerializer(serializers.ModelSerializer):
    violation_type_display = serializers.CharField(source='get_violation_type_display', read_only=True)
    violation_title = serializers.CharField(source='get_violation_type_display', read_only=True)
    student_name = serializers.SerializerMethodField()
    exam_title = serializers.CharField(source='enrollment.exam.title', read_only=True)
    evidence_path = serializers.SerializerMethodField()
    evidence_url = serializers.SerializerMethodField()
    reviewed_by_name = serializers.SerializerMethodField()
    session_id = serializers.SerializerMethodField()

    class Meta:
        model = ProctoringViolation
        fields = [
            'id', 'enrollment', 'session_id', 'violation_type', 'violation_type_display',
            'violation_title', 'camera_source', 'evidence_path', 'evidence_url',
            'description', 'severity', 'confidence', 'is_uncertain',
            'evidence_screenshot', 'evidence_video_frame', 'detections',
            'detected_at', 'reviewed', 'review_decision', 'reviewer_notes',
            'reviewed_by', 'reviewed_by_name', 'reviewed_at',
            'student_name', 'exam_title',
        ]
        read_only_fields = ['id', 'detected_at']

    def get_session_id(self, obj):
        try:
            sess = getattr(obj.enrollment, 'session', None)
            return sess.id if sess else None
        except Exception:
            return None

    def get_student_name(self, obj):
        return obj.enrollment.student.get_full_name() or obj.enrollment.student.username

    def get_evidence_path(self, obj):
        return obj.evidence_screenshot.name if obj.evidence_screenshot else None

    def get_evidence_url(self, obj):
        if obj.evidence_screenshot:
            return f"/api/proctoring/evidence/{obj.id}/"
        return None

    def get_reviewed_by_name(self, obj):
        if obj.reviewed_by:
            return obj.reviewed_by.get_full_name() or obj.reviewed_by.username
        return None


class ActivityLogSerializer(serializers.ModelSerializer):
    activity_type_display = serializers.CharField(source='get_activity_type_display', read_only=True)

    class Meta:
        model = ActivityLog
        fields = ['id', 'activity_type', 'activity_type_display', 'description', 'metadata', 'timestamp']
        read_only_fields = ['id', 'timestamp']


class ScreenCaptureSerializer(serializers.ModelSerializer):
    class Meta:
        model = ScreenCapture
        fields = ['id', 'image', 'timestamp', 'reason', 'flagged', 'flag_reason']
        read_only_fields = ['id', 'timestamp']


class CameraConnectionEventSerializer(serializers.ModelSerializer):
    class Meta:
        model = CameraConnectionEvent
        fields = ['id', 'camera_source', 'event_type', 'details', 'metadata', 'timestamp']
        read_only_fields = ['id', 'timestamp']


class FaceVerificationRecordSerializer(serializers.ModelSerializer):
    snapshot_url = serializers.SerializerMethodField()

    class Meta:
        model = FaceVerificationRecord
        fields = [
            'id', 'verification_phase', 'result', 'similarity_score',
            'confidence', 'threshold_used', 'face_count', 'notes', 'snapshot_url', 'timestamp',
        ]
        read_only_fields = ['id', 'timestamp']

    def get_snapshot_url(self, obj):
        if obj.snapshot:
            return f"/api/proctoring/face-snapshot/{obj.id}/"
        return None


class MobilePairingTokenSerializer(serializers.ModelSerializer):
    is_expired = serializers.BooleanField(read_only=True)

    class Meta:
        model = MobilePairingToken
        fields = [
            'id', 'token_prefix', 'status', 'expires_at', 'is_expired',
            'paired_at', 'connected_at', 'disconnected_at',
            'mobile_device_info', 'reconnect_count', 'max_reconnects', 'created_at',
        ]
        read_only_fields = fields


class SecurityAuditLogSerializer(serializers.ModelSerializer):
    actor_name = serializers.SerializerMethodField()

    class Meta:
        model = SecurityAuditLog
        fields = [
            'id', 'actor', 'actor_name', 'session', 'action',
            'resource_type', 'resource_id', 'details', 'ip_address', 'timestamp',
        ]
        read_only_fields = fields

    def get_actor_name(self, obj):
        if obj.actor:
            return obj.actor.get_full_name() or obj.actor.username
        return 'System'


class ExamSessionSerializer(serializers.ModelSerializer):
    violations = ProctoringViolationSerializer(source='enrollment.violations', many=True, read_only=True)
    activities = ActivityLogSerializer(many=True, read_only=True)
    screen_captures = ScreenCaptureSerializer(many=True, read_only=True)
    camera_events = CameraConnectionEventSerializer(many=True, read_only=True)
    face_verifications = FaceVerificationRecordSerializer(many=True, read_only=True)
    student_name = serializers.SerializerMethodField()
    student_email = serializers.CharField(source='enrollment.student.email', read_only=True)
    exam_id = serializers.IntegerField(source='enrollment.exam.id', read_only=True)
    exam_title = serializers.CharField(source='enrollment.exam.title', read_only=True)
    device_name = serializers.CharField(source='registered_device.device_name', read_only=True, default=None)
    device_prefix = serializers.CharField(source='registered_device.token_prefix', read_only=True, default=None)
    is_blocked = serializers.BooleanField(source='enrollment.is_blocked', read_only=True)
    integrity_score = serializers.FloatField(source='enrollment.integrity_score', read_only=True)
    reviewed_by_name = serializers.SerializerMethodField()

    class Meta:
        model = ExamSession
        fields = [
            'id', 'enrollment', 'exam_id', 'status',
            'registered_device', 'device_name', 'device_prefix',
            'consent_granted', 'consent_at',
            'device_verified', 'face_verified', 'laptop_camera_connected',
            'mobile_camera_connected', 'monitoring_active',
            'initial_face_confidence', 'initial_face_verified_at',
            'is_paused', 'pause_reason', 'paused_at', 'paused_by_role',
            'total_paused_seconds', 'reverification_requested', 'reverification_reason',
            'remaining_seconds', 'current_question_index', 'total_questions',
            'screen_recording_path', 'video_recording_path', 'audio_recording_path',
            'camera_enabled', 'mic_enabled', 'laptop_last_heartbeat',
            'mobile_last_heartbeat', 'mobile_transport_mode',
            'session_start', 'session_end', 'total_session_duration_seconds',
            'total_violations', 'warning_count', 'critical_event_count', 'total_screenshots',
            'security_status', 'faculty_review_status', 'faculty_remarks',
            'reviewed_by', 'reviewed_by_name', 'reviewed_at',
            'fps_average', 'connection_quality', 'ip_address',
            'device_info', 'student_name', 'student_email', 'exam_title',
            'is_blocked', 'integrity_score',
            'violations', 'activities', 'screen_captures',
            'camera_events', 'face_verifications',
        ]
        read_only_fields = ['id', 'session_start']

    def get_student_name(self, obj):
        return obj.enrollment.student.get_full_name() or obj.enrollment.student.username

    def get_reviewed_by_name(self, obj):
        if obj.reviewed_by:
            return obj.reviewed_by.get_full_name() or obj.reviewed_by.username
        return None
