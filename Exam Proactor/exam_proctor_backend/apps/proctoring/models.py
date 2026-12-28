from django.conf import settings
from django.db import models
from exam_proctor_backend.apps.exams.models import Exam, ExamEnrollment
import re
from django.utils import timezone


def violation_screenshot_path(instance, filename):
    """
    Short, collision-proof path that never exceeds ImageField max_length:
    media/violations/u{student_id}/e{exam_id}/{timestamp}_{rand}.{ext}
    """
    import uuid
    ext = filename.rsplit('.', 1)[-1].lower() if '.' in filename else 'jpg'
    if ext not in ('jpg', 'jpeg', 'png', 'webp'):
        ext = 'jpg'
    student_id = instance.enrollment.student_id or 0
    exam_id = instance.enrollment.exam_id or 0
    timestamp = timezone.now().strftime('%Y%m%d_%H%M%S')
    rand = uuid.uuid4().hex[:6]
    return f"violations/u{student_id}/e{exam_id}/{timestamp}_{rand}.{ext}"


def face_identity_photo_path(instance, filename):
    ext = filename.split('.')[-1].lower()
    if ext not in ('jpg', 'jpeg', 'png', 'webp'):
        ext = 'jpg'
    timestamp = timezone.now().strftime('%Y%m%d_%H%M%S')
    return f"face_identities/user_{instance.student_id}/{timestamp}.{ext}"


def face_verification_snapshot_path(instance, filename):
    ext = filename.split('.')[-1].lower()
    if ext not in ('jpg', 'jpeg', 'png', 'webp'):
        ext = 'jpg'
    timestamp = timezone.now().strftime('%Y%m%d_%H%M%S_%f')[:18]
    return f"face_verifications/session_{instance.session_id}/{timestamp}.{ext}"


class RegisteredDevice(models.Model):
    """
    Authorized examination laptop device registered to a student account.
    Uses a cryptographically random token stored as a SHA-256 hash — does not
    rely solely on IP address or browser fingerprinting.
    """
    student = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='registered_devices',
    )
    device_name = models.CharField(max_length=120, default='Primary Examination Laptop')
    device_label = models.CharField(max_length=255, blank=True, default='')
    token_hash = models.CharField(max_length=64, unique=True, db_index=True)
    token_prefix = models.CharField(max_length=12, blank=True, default='')

    # Informational metadata (never used alone as physical identity proof)
    platform = models.CharField(max_length=100, blank=True, default='')
    browser_family = models.CharField(max_length=100, blank=True, default='')
    screen_signature = models.CharField(max_length=80, blank=True, default='')
    user_agent = models.TextField(blank=True, default='')

    is_active = models.BooleanField(default=True)
    is_verified = models.BooleanField(default=True)
    requires_reverification = models.BooleanField(default=False)
    last_verified_at = models.DateTimeField(blank=True, null=True)
    last_seen_at = models.DateTimeField(auto_now=True)
    revoked_at = models.DateTimeField(blank=True, null=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'registered_exam_devices'
        ordering = ['-last_seen_at']
        indexes = [
            models.Index(fields=['student', 'is_active']),
            models.Index(fields=['token_hash']),
        ]

    def __str__(self):
        return f"{self.device_name} ({self.student.username}) [{self.token_prefix}...]"


class StudentFaceIdentity(models.Model):
    """
    Encrypted registered facial identity for a student.
    Stored only after explicit consent; biometric descriptor is Fernet-encrypted.
    """
    student = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='face_identity',
    )
    encrypted_descriptor = models.TextField(
        help_text='Fernet-encrypted normalized facial landmark embedding vector'
    )
    reference_image = models.ImageField(
        upload_to=face_identity_photo_path,
        blank=True,
        null=True,
    )
    model_version = models.CharField(max_length=64, default='mediapipe_facemesh_geo_v1')
    consent_given = models.BooleanField(default=False)
    consent_timestamp = models.DateTimeField(blank=True, null=True)
    enrolled_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'student_face_identities'

    def __str__(self):
        return f"FaceIdentity - {self.student.username} ({self.model_version})"


class ProctoringPolicy(models.Model):
    """
    Configurable examination security policy (global default when exam is null,
    or per-exam override).
    """
    exam = models.OneToOneField(
        Exam,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name='proctoring_policy',
    )
    warning_threshold = models.IntegerField(default=3)
    suspension_threshold = models.IntegerField(default=5)
    absence_grace_seconds = models.IntegerField(default=8)
    mobile_disconnect_grace_seconds = models.IntegerField(default=20)
    periodic_face_check_seconds = models.IntegerField(default=15)
    face_match_threshold = models.FloatField(
        default=0.72,
        help_text='Minimum combined facial similarity score (0.50-0.95) for a verified match.',
    )
    auto_pause_on_critical = models.BooleanField(default=True)
    auto_terminate_enabled = models.BooleanField(
        default=True,
        help_text='Automatically block and submit exam when violation limit (suspension_threshold) is reached.',
    )
    require_mobile_camera = models.BooleanField(default=True)
    require_device_verification = models.BooleanField(default=False)
    require_face_verification = models.BooleanField(default=True)
    allow_evidence_snapshots = models.BooleanField(default=True)
    qr_token_ttl_seconds = models.IntegerField(default=300)
    data_retention_days = models.IntegerField(default=30)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='updated_proctoring_policies',
    )
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'proctoring_policies'

    def __str__(self):
        return f"Policy - {self.exam.title if self.exam else 'Global Default'}"


class ProctoringViolation(models.Model):
    """Model to track proctoring violations / security events."""
    VIOLATION_TYPE_CHOICES = (
        ('phone_detected', 'Phone/Mobile Device Detected'),
        ('mobile_phone', 'Mobile Phone Identified'),
        ('gadget_detected', 'Electric Gadget Detected'),
        ('tab_switch', 'Tab/Window Switched'),
        ('tab_switching', 'Tab Switching Activity'),
        ('fullscreen_exit', 'Exited Fullscreen'),
        ('camera_off', 'Camera Turned Off'),
        ('laptop_disconnected', 'Laptop Camera Disconnected'),
        ('mobile_disconnected', 'Mobile Camera Disconnected'),
        ('mic_off', 'Microphone Turned Off'),
        ('speaking_noise', 'Speech or High Ambient Noise'),
        ('suspicious_activity', 'Suspicious Activity Detected'),
        ('suspicious_environment', 'Suspicious Environmental Activity'),
        ('unusual_behavior', 'Unusual Behavior'),
        ('multiple_people', 'Multiple People Detected'),
        ('multiple_face', 'Multiple Faces Detected'),
        ('identity_mismatch', 'Identity Verification Mismatch'),
        ('unauthorized_device', 'Unauthorized Device Access'),
        ('concurrent_session', 'Concurrent Session Detected'),
        ('qr_pairing_failed', 'QR Pairing Failed'),
        ('session_change', 'Suspicious Session Change'),
        ('absence', 'Candidate Absence'),
        ('no_face', 'Face Not Detected'),
        ('forbidden_item', 'Forbidden Item Detected'),
        ('partial_face', 'Partial Face Visibility'),
        ('face_covering', 'Face Covered or Occluded'),
        ('gaze_aversion', 'Gaze Aversion (Looking Away)'),
    )

    CAMERA_SOURCE_CHOICES = (
        ('laptop', 'Laptop Webcam'),
        ('mobile', 'Mobile Camera'),
        ('system', 'System / Security Engine'),
    )

    REVIEW_DECISION_CHOICES = (
        ('pending', 'Pending Review'),
        ('dismissed', 'Dismissed (False Positive)'),
        ('needs_followup', 'Needs Follow-up'),
        ('confirmed', 'Confirmed Incident'),
    )

    enrollment = models.ForeignKey(ExamEnrollment, on_delete=models.CASCADE, related_name='violations')
    violation_type = models.CharField(max_length=50, choices=VIOLATION_TYPE_CHOICES)
    camera_source = models.CharField(max_length=16, choices=CAMERA_SOURCE_CHOICES, default='laptop')

    description = models.TextField(blank=True)
    severity = models.CharField(
        max_length=10,
        choices=[('low', 'Low'), ('medium', 'Medium'), ('high', 'High')],
        default='medium',
    )
    confidence = models.FloatField(blank=True, null=True)
    is_uncertain = models.BooleanField(default=False)

    evidence_screenshot = models.ImageField(upload_to=violation_screenshot_path, max_length=255, blank=True, null=True)
    evidence_video_frame = models.FileField(upload_to='violations/frames/', blank=True, null=True)
    detections = models.JSONField(default=dict, blank=True, help_text="AI Detections at the time of violation")

    detected_at = models.DateTimeField(auto_now_add=True)
    reviewed = models.BooleanField(default=False)
    review_decision = models.CharField(max_length=20, choices=REVIEW_DECISION_CHOICES, default='pending')
    reviewer_notes = models.TextField(blank=True)
    reviewed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='reviewed_violations',
    )
    reviewed_at = models.DateTimeField(blank=True, null=True)

    class Meta:
        db_table = 'proctoring_violations'
        ordering = ['-detected_at']
        indexes = [
            models.Index(fields=['enrollment']),
            models.Index(fields=['violation_type']),
            models.Index(fields=['severity']),
            models.Index(fields=['review_decision']),
            models.Index(fields=['camera_source']),
        ]

    def __str__(self):
        return f"{self.get_violation_type_display()} - {self.enrollment.student.username}"


class ExamSession(models.Model):
    """Model to track multi-device exam proctoring sessions and state."""
    STATUS_CHOICES = (
        ('active', 'Active'),
        ('paused', 'Paused'),
        ('resumed', 'Resumed'),
        ('ended', 'Ended'),
        ('terminated', 'Terminated'),
    )

    SECURITY_STATUS_CHOICES = (
        ('verified', 'Verified'),
        ('completed_with_warnings', 'Completed with Warnings'),
        ('requires_review', 'Requires Faculty Review'),
        ('confirmed_violation', 'Confirmed Security Violation'),
    )

    FACULTY_REVIEW_CHOICES = (
        ('pending', 'Pending'),
        ('cleared', 'Cleared / Verified'),
        ('flagged', 'Flagged for Review'),
        ('confirmed_violation', 'Confirmed Security Violation'),
    )

    enrollment = models.OneToOneField(ExamEnrollment, on_delete=models.CASCADE, related_name='session')
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='active')

    # Authorized Device Link
    registered_device = models.ForeignKey(
        RegisteredDevice,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='exam_sessions',
    )
    session_token_hash = models.CharField(max_length=64, blank=True, default='')

    # Pre-exam & live verification gates
    consent_granted = models.BooleanField(default=False)
    consent_at = models.DateTimeField(blank=True, null=True)
    device_verified = models.BooleanField(default=False)
    face_verified = models.BooleanField(default=False)
    laptop_camera_connected = models.BooleanField(default=False)
    mobile_camera_connected = models.BooleanField(default=False)
    monitoring_active = models.BooleanField(default=False)
    initial_face_confidence = models.FloatField(blank=True, null=True)
    initial_face_verified_at = models.DateTimeField(blank=True, null=True)

    # Automatic pause / faculty control
    is_paused = models.BooleanField(default=False)
    pause_reason = models.TextField(blank=True, default='')
    paused_at = models.DateTimeField(blank=True, null=True)
    paused_by_role = models.CharField(max_length=20, blank=True, default='')
    total_paused_seconds = models.IntegerField(default=0)
    reverification_requested = models.BooleanField(default=False)
    reverification_reason = models.TextField(blank=True, default='')

    # Student Recheck / Admin Approval workflow when blocked or flagged
    RECHECK_STATUS_CHOICES = (
        ('none', 'None'),
        ('pending', 'Pending Admin Approval'),
        ('approved', 'Approved'),
        ('rejected', 'Rejected'),
    )
    recheck_status = models.CharField(max_length=20, choices=RECHECK_STATUS_CHOICES, default='none')
    recheck_requested_at = models.DateTimeField(blank=True, null=True)
    recheck_reason = models.TextField(blank=True, default='')
    recheck_reviewed_at = models.DateTimeField(blank=True, null=True)
    recheck_reviewed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='reviewed_recheck_sessions',
    )

    # Live progress & answer autosave
    remaining_seconds = models.IntegerField(blank=True, null=True)
    saved_answers_json = models.JSONField(default=dict, blank=True)
    current_question_index = models.IntegerField(default=0)
    total_questions = models.IntegerField(default=0)

    # Recording Information
    screen_recording_path = models.FileField(upload_to='recordings/screen/', blank=True, null=True)
    video_recording_path = models.FileField(upload_to='recordings/video/', blank=True, null=True)
    audio_recording_path = models.FileField(upload_to='recordings/audio/', blank=True, null=True)

    # Camera and Mic Status
    camera_enabled = models.BooleanField(default=True)
    mic_enabled = models.BooleanField(default=True)
    laptop_last_heartbeat = models.DateTimeField(blank=True, null=True)
    mobile_last_heartbeat = models.DateTimeField(blank=True, null=True)
    mobile_transport_mode = models.CharField(max_length=20, blank=True, default='none')  # webrtc | relay | none

    # Session Timing
    session_start = models.DateTimeField(auto_now_add=True)
    session_end = models.DateTimeField(blank=True, null=True)
    total_session_duration_seconds = models.IntegerField(default=0)

    # Activity & Incident Metrics
    total_violations = models.IntegerField(default=0)
    warning_count = models.IntegerField(default=0)
    critical_event_count = models.IntegerField(default=0)
    total_screenshots = models.IntegerField(default=0)

    # Security report & faculty review
    security_status = models.CharField(max_length=32, choices=SECURITY_STATUS_CHOICES, default='verified')
    faculty_review_status = models.CharField(max_length=32, choices=FACULTY_REVIEW_CHOICES, default='pending')
    faculty_remarks = models.TextField(blank=True, default='')
    reviewed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='reviewed_exam_sessions',
    )
    reviewed_at = models.DateTimeField(blank=True, null=True)

    # Performance Metrics
    fps_average = models.FloatField(default=0, help_text="Average Frames Per Second")
    connection_quality = models.CharField(
        max_length=20,
        choices=[('excellent', 'Excellent'), ('good', 'Good'), ('fair', 'Fair'), ('poor', 'Poor')],
        default='good',
    )

    # Additional Data
    ip_address = models.GenericIPAddressField(blank=True, null=True)
    user_agent = models.TextField(blank=True)
    device_info = models.JSONField(default=dict, blank=True)

    class Meta:
        db_table = 'exam_sessions'
        indexes = [
            models.Index(fields=['enrollment']),
            models.Index(fields=['status']),
            models.Index(fields=['security_status']),
            models.Index(fields=['faculty_review_status']),
        ]

    def __str__(self):
        return f"Session - {self.enrollment.student.username} - {self.enrollment.exam.title}"


class MobilePairingToken(models.Model):
    """
    Short-lived, single-use QR pairing token for linking a student's mobile camera
    to their laptop examination session.
    """
    STATUS_CHOICES = (
        ('pending', 'Pending Scan'),
        ('paired', 'Paired'),
        ('connected', 'Connected'),
        ('disconnected', 'Disconnected'),
        ('expired', 'Expired'),
        ('revoked', 'Revoked'),
    )

    session = models.ForeignKey(ExamSession, on_delete=models.CASCADE, related_name='pairing_tokens')
    token_hash = models.CharField(max_length=64, unique=True, db_index=True)
    token_prefix = models.CharField(max_length=12, default='')
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='pending')

    expires_at = models.DateTimeField()
    paired_at = models.DateTimeField(blank=True, null=True)
    connected_at = models.DateTimeField(blank=True, null=True)
    disconnected_at = models.DateTimeField(blank=True, null=True)

    # Issued only when the single-use QR token is atomically consumed
    mobile_session_secret_hash = models.CharField(max_length=64, blank=True, default='', db_index=True)
    mobile_device_info = models.JSONField(default=dict, blank=True)
    reconnect_count = models.IntegerField(default=0)
    max_reconnects = models.IntegerField(default=5)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'mobile_camera_pairings'
        ordering = ['-created_at']
        indexes = [
            models.Index(fields=['session', 'status']),
            models.Index(fields=['token_hash']),
            models.Index(fields=['mobile_session_secret_hash']),
        ]

    @property
    def is_expired(self):
        return timezone.now() > self.expires_at

    def __str__(self):
        return f"Pairing {self.token_prefix}... ({self.status}) - Session {self.session_id}"


class WebRTCSignalMessage(models.Model):
    """
    Short-lived signaling queue for WebRTC SDP offers/answers, ICE candidates,
    and real-time control messages across laptop, mobile, and faculty peers.
    """
    ROLE_CHOICES = (
        ('laptop', 'Laptop'),
        ('mobile', 'Mobile'),
        ('faculty', 'Faculty'),
    )
    SIGNAL_TYPES = (
        ('offer', 'SDP Offer'),
        ('answer', 'SDP Answer'),
        ('ice', 'ICE Candidate'),
        ('control', 'Control'),
        ('reset', 'Reset Peer'),
    )

    session = models.ForeignKey(ExamSession, on_delete=models.CASCADE, related_name='webrtc_signals')
    sender_role = models.CharField(max_length=16, choices=ROLE_CHOICES)
    target_role = models.CharField(max_length=16, choices=ROLE_CHOICES)
    signal_type = models.CharField(max_length=16, choices=SIGNAL_TYPES)
    payload = models.JSONField(default=dict)
    consumed = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'webrtc_signal_messages'
        ordering = ['id']
        indexes = [
            models.Index(fields=['session', 'target_role', 'consumed']),
        ]


class CameraConnectionEvent(models.Model):
    """Full connection history for both laptop webcam and mobile camera."""
    SOURCE_CHOICES = (
        ('laptop', 'Laptop Webcam'),
        ('mobile', 'Mobile Camera'),
    )
    EVENT_CHOICES = (
        ('connected', 'Connected'),
        ('disconnected', 'Disconnected'),
        ('reconnected', 'Reconnected'),
        ('permission_denied', 'Permission Denied'),
        ('error', 'Camera Error'),
        ('paused', 'Paused'),
    )

    session = models.ForeignKey(ExamSession, on_delete=models.CASCADE, related_name='camera_events')
    camera_source = models.CharField(max_length=16, choices=SOURCE_CHOICES)
    event_type = models.CharField(max_length=24, choices=EVENT_CHOICES)
    details = models.TextField(blank=True, default='')
    metadata = models.JSONField(default=dict, blank=True)
    timestamp = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'camera_connection_events'
        ordering = ['-timestamp']
        indexes = [
            models.Index(fields=['session', 'camera_source']),
            models.Index(fields=['timestamp']),
        ]

    def __str__(self):
        return f"{self.camera_source} {self.event_type} - Session {self.session_id}"


class FaceVerificationRecord(models.Model):
    """Audit record for every initial, periodic, or faculty-requested face check."""
    PHASE_CHOICES = (
        ('enrollment', 'Identity Enrollment'),
        ('pre_exam', 'Pre-Exam Verification'),
        ('periodic', 'Periodic Check'),
        ('reverification', 'Faculty Requested Re-verification'),
    )
    RESULT_CHOICES = (
        ('match', 'Matched'),
        ('mismatch', 'Mismatch'),
        ('uncertain', 'Uncertain (Needs Review)'),
        ('no_face', 'No Face Detected'),
        ('multiple_faces', 'Multiple Faces Detected'),
    )

    session = models.ForeignKey(
        ExamSession,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name='face_verifications',
    )
    student = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='face_verifications',
    )
    verification_phase = models.CharField(max_length=20, choices=PHASE_CHOICES, default='periodic')
    result = models.CharField(max_length=20, choices=RESULT_CHOICES)
    similarity_score = models.FloatField(default=0.0)
    confidence = models.FloatField(default=0.0)
    threshold_used = models.FloatField(default=0.72)
    face_count = models.IntegerField(default=1)
    notes = models.TextField(blank=True, default='')
    snapshot = models.ImageField(upload_to=face_verification_snapshot_path, blank=True, null=True)
    timestamp = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'face_verification_records'
        ordering = ['-timestamp']
        indexes = [
            models.Index(fields=['session', 'verification_phase']),
            models.Index(fields=['student', 'result']),
            models.Index(fields=['timestamp']),
        ]

    def __str__(self):
        return f"FaceVerify {self.student.username} [{self.verification_phase}] -> {self.result}"


class SecurityAuditLog(models.Model):
    """Immutable audit log for consent, device actions, QR pairing, faculty interventions, and retention."""
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='proctoring_audit_logs',
    )
    session = models.ForeignKey(
        ExamSession,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='audit_logs',
    )
    action = models.CharField(max_length=80)
    resource_type = models.CharField(max_length=60, blank=True, default='')
    resource_id = models.CharField(max_length=60, blank=True, default='')
    details = models.JSONField(default=dict, blank=True)
    ip_address = models.GenericIPAddressField(blank=True, null=True)
    timestamp = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'security_audit_logs'
        ordering = ['-timestamp']
        indexes = [
            models.Index(fields=['action']),
            models.Index(fields=['session']),
            models.Index(fields=['timestamp']),
        ]

    def __str__(self):
        return f"Audit {self.action} ({self.resource_type}:{self.resource_id})"


class ActivityLog(models.Model):
    """Model to log all student activities during exam."""
    ACTIVITY_TYPE_CHOICES = (
        ('question_viewed', 'Question Viewed'),
        ('answer_submitted', 'Answer Submitted'),
        ('code_executed', 'Code Executed'),
        ('camera_status_changed', 'Camera Status Changed'),
        ('mic_status_changed', 'Microphone Status Changed'),
        ('fullscreen_changed', 'Fullscreen Status Changed'),
        ('window_switched', 'Window Switched'),
        ('copy_paste', 'Copy-Paste Activity'),
        ('keyboard_activity', 'Keyboard Activity'),
        ('mouse_activity', 'Mouse Activity'),
        ('violation_detected', 'Violation Detected'),
        ('security_control', 'Security Engine Control'),
        ('faculty_action', 'Faculty Action'),
    )

    session = models.ForeignKey(ExamSession, on_delete=models.CASCADE, related_name='activities')
    activity_type = models.CharField(max_length=50, choices=ACTIVITY_TYPE_CHOICES)

    description = models.TextField(blank=True)
    metadata = models.JSONField(default=dict, blank=True)

    timestamp = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'activity_logs'
        ordering = ['-timestamp']
        indexes = [
            models.Index(fields=['session', 'activity_type']),
            models.Index(fields=['timestamp']),
        ]

    def __str__(self):
        return f"{self.get_activity_type_display()} - {self.session.enrollment.student.username}"


class ScreenCapture(models.Model):
    """Model to store screenshots taken during exam."""
    session = models.ForeignKey(ExamSession, on_delete=models.CASCADE, related_name='screen_captures')

    image = models.ImageField(upload_to='captures/')
    timestamp = models.DateTimeField(auto_now_add=True)
    reason = models.CharField(
        max_length=100,
        choices=[
            ('violation', 'Violation Detected'),
            ('random', 'Random Check'),
            ('flagged', 'Flagged Activity'),
        ],
        default='random',
    )

    flagged = models.BooleanField(default=False)
    flag_reason = models.TextField(blank=True)

    class Meta:
        db_table = 'screen_captures'
        ordering = ['-timestamp']
        indexes = [
            models.Index(fields=['session']),
            models.Index(fields=['reason']),
        ]

    def __str__(self):
        return f"Screenshot - {self.session.enrollment.student.username}"
