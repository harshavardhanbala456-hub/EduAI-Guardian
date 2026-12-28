from django.conf import settings
from django.db import models
from django.utils import timezone
from exam_proctor_backend.apps.exams.models import Course


def speaking_audio_path(instance, filename):
    ext = filename.split('.')[-1].lower()
    if ext not in ('webm', 'ogg', 'mp4', 'm4a', 'wav', 'mp3'):
        ext = 'webm'
    ts = timezone.now().strftime('%Y%m%d_%H%M%S_%f')[:18]
    return f"speaking_recordings/user_{instance.assessment.student_id}/{ts}.{ext}"


class SpeakingAssessment(models.Model):
    """Stores a single AI voice-based communication and speaking assessment session."""
    DIFFICULTY_CHOICES = (
        ('beginner', 'Beginner'),
        ('intermediate', 'Intermediate'),
        ('advanced', 'Advanced'),
    )
    STATUS_CHOICES = (
        ('draft', 'Draft'),
        ('recording', 'Recording'),
        ('processing', 'Processing'),
        ('completed', 'Completed'),
        ('failed', 'Failed'),
    )
    LEVEL_CHOICES = (
        ('Beginner', 'Beginner'),
        ('Intermediate', 'Intermediate'),
        ('Advanced', 'Advanced'),
        ('Excellent', 'Excellent'),
    )

    student = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='speaking_assessments',
    )
    course = models.ForeignKey(
        Course,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='speaking_assessments',
    )
    topic = models.CharField(max_length=160)
    task_prompt = models.TextField(blank=True, default='')
    difficulty_level = models.CharField(max_length=20, choices=DIFFICULTY_CHOICES, default='intermediate')
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='processing')

    overall_score = models.FloatField(null=True, blank=True)
    assessment_level = models.CharField(max_length=20, choices=LEVEL_CHOICES, blank=True, default='')
    duration_seconds = models.FloatField(default=0.0)
    word_count = models.IntegerField(default=0)
    words_per_minute = models.FloatField(null=True, blank=True)

    consent_given = models.BooleanField(default=False)
    consent_at = models.DateTimeField(null=True, blank=True)

    follow_up_questions = models.JSONField(default=list, blank=True)
    follow_up_responses = models.JSONField(default=list, blank=True)
    error_message = models.TextField(blank=True, default='')

    # Prevents duplicate submissions from double-clicks or retries
    submission_key = models.CharField(max_length=80, null=True, blank=True, unique=True)

    created_at = models.DateTimeField(auto_now_add=True)
    completed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = 'speaking_assessments'
        ordering = ['-created_at']
        indexes = [
            models.Index(fields=['student', 'created_at']),
            models.Index(fields=['course', 'student']),
            models.Index(fields=['status']),
            models.Index(fields=['overall_score']),
            models.Index(fields=['topic']),
        ]

    def __str__(self):
        return f"{self.student.username} - {self.topic} ({self.overall_score or 'pending'})"


class SpeakingTranscript(models.Model):
    """Stores speech-to-text transcript and optional word-level confidence scores."""
    assessment = models.OneToOneField(
        SpeakingAssessment,
        on_delete=models.CASCADE,
        related_name='transcript',
    )
    transcript_text = models.TextField()
    language = models.CharField(max_length=20, default='en-US')
    confidence_score = models.FloatField(null=True, blank=True)
    word_confidences = models.JSONField(
        default=list,
        blank=True,
        help_text='Optional list of {word, confidence} emitted by STT engine.',
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'speaking_transcripts'

    def __str__(self):
        return f"Transcript #{self.assessment_id} ({len(self.transcript_text)} chars)"


class SpeakingEvaluation(models.Model):
    """Stores measurable 8-category AI speaking assessment scores and detailed coaching feedback."""
    assessment = models.OneToOneField(
        SpeakingAssessment,
        on_delete=models.CASCADE,
        related_name='evaluation',
    )

    grammar_score = models.FloatField()
    vocabulary_score = models.FloatField()
    pronunciation_score = models.FloatField(null=True, blank=True)
    pronunciation_available = models.BooleanField(default=False)
    fluency_score = models.FloatField()
    delivery_score = models.FloatField()
    topic_relevance_score = models.FloatField()
    content_quality_score = models.FloatField()
    communication_score = models.FloatField()

    scoring_weights = models.JSONField(default=dict, blank=True)
    strengths = models.JSONField(default=list, blank=True)
    weaknesses = models.JSONField(default=list, blank=True)
    grammar_corrections = models.JSONField(default=list, blank=True)
    vocabulary_suggestions = models.JSONField(default=list, blank=True)
    pronunciation_feedback = models.JSONField(default=list, blank=True)
    improvement_plan = models.JSONField(default=list, blank=True)
    detailed_feedback = models.JSONField(default=dict, blank=True)
    engine_used = models.CharField(max_length=64, default='nlp_measured_v1')

    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'speaking_evaluations'

    def __str__(self):
        return f"Evaluation #{self.assessment_id} ({self.engine_used})"


class SpeakingRecording(models.Model):
    """Stores protected audio recording metadata and acoustic pause telemetry."""
    assessment = models.OneToOneField(
        SpeakingAssessment,
        on_delete=models.CASCADE,
        related_name='recording',
    )
    audio_file = models.FileField(upload_to=speaking_audio_path, null=True, blank=True)
    storage_reference = models.CharField(max_length=255, blank=True, default='')
    mime_type = models.CharField(max_length=80, blank=True, default='audio/webm')
    file_size_bytes = models.IntegerField(default=0)
    recording_duration_seconds = models.FloatField(default=0.0)
    pause_count = models.IntegerField(default=0)
    total_silence_seconds = models.FloatField(default=0.0)
    average_volume_level = models.FloatField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'speaking_recordings'

    def __str__(self):
        return f"Recording #{self.assessment_id} ({self.recording_duration_seconds:.1f}s)"
