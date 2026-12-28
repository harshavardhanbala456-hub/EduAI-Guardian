import os
import re
from django.conf import settings
from django.db import models
from django.utils import timezone


ALLOWED_EXTENSIONS = (
    'pdf', 'docx', 'txt', 'md', 'ppt', 'pptx',
    'png', 'jpg', 'jpeg', 'webp', 'bmp', 'tiff', 'tif',
)


def smart_note_upload_path(instance, filename: str) -> str:
    base = os.path.basename(filename or 'document.txt')
    name, ext = os.path.splitext(base)
    ext_clean = ext.lstrip('.').lower()
    if ext_clean not in ALLOWED_EXTENSIONS:
        ext_clean = 'bin'
    safe_name = re.sub(r'[^A-Za-z0-9_-]+', '_', name)[:48].strip('_') or 'file'
    ts = timezone.now().strftime('%Y%m%d_%H%M%S_%f')[:18]
    return f"smart_notes/user_{instance.student_id}/{ts}_{safe_name}.{ext_clean}"


class StudyDocument(models.Model):
    """Stores an uploaded study document (PDF, DOCX, PPTX, TXT, Image) or pasted text and its extracted content."""

    SOURCE_TYPE_CHOICES = (
        ('pdf', 'PDF Document'),
        ('docx', 'Word Document (DOCX)'),
        ('txt', 'Text File'),
        ('ppt', 'PowerPoint (PPT)'),
        ('pptx', 'PowerPoint (PPTX)'),
        ('image', 'Image / Handwritten Notes'),
        ('text', 'Direct Text Input'),
    )

    EXTRACTION_STATUS_CHOICES = (
        ('completed', 'Completed'),
        ('partial', 'Completed with Warnings'),
        ('failed', 'Failed'),
    )

    student = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='study_documents',
    )
    title = models.CharField(max_length=255)
    subject = models.CharField(max_length=120, blank=True, default='')
    source_type = models.CharField(max_length=20, choices=SOURCE_TYPE_CHOICES, default='text')
    original_filename = models.CharField(max_length=255, blank=True, default='')
    uploaded_file = models.FileField(upload_to=smart_note_upload_path, null=True, blank=True)
    file_size_bytes = models.BigIntegerField(default=0)

    page_count = models.IntegerField(default=1)
    word_count = models.IntegerField(default=0)
    char_count = models.IntegerField(default=0)
    extracted_text = models.TextField(blank=True, default='')
    extraction_metadata = models.JSONField(default=dict, blank=True)
    extraction_status = models.CharField(max_length=20, choices=EXTRACTION_STATUS_CHOICES, default='completed')
    extraction_warnings = models.JSONField(default=list, blank=True)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'smart_notes_documents'
        ordering = ['-created_at']
        indexes = [
            models.Index(fields=['student', '-created_at']),
            models.Index(fields=['student', 'subject']),
        ]

    def __str__(self):
        return f"{self.title} ({self.source_type}) - {self.student.username}"


class SmartNote(models.Model):
    """Stores AI-generated structured study notes linked to a StudyDocument."""

    SUMMARY_LENGTH_CHOICES = (
        ('very_short', 'Very Short (~10%)'),
        ('short', 'Short (~25%)'),
        ('medium', 'Medium (~40%)'),
        ('detailed', 'Detailed (~60%)'),
    )

    LENGTH_PERCENTAGES = {
        'very_short': 10,
        'short': 25,
        'medium': 40,
        'detailed': 60,
    }

    student = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='smart_notes',
    )
    document = models.ForeignKey(
        StudyDocument,
        on_delete=models.CASCADE,
        related_name='smart_notes',
    )
    title = models.CharField(max_length=255)
    subject = models.CharField(max_length=120, blank=True, default='')
    summary_length = models.CharField(max_length=20, choices=SUMMARY_LENGTH_CHOICES, default='short')
    target_percentage = models.IntegerField(default=25)
    language = models.CharField(max_length=40, default='English')

    # Structured AI outputs
    overview = models.TextField(blank=True, default='')
    short_notes = models.JSONField(default=list, blank=True)
    important_topics = models.JSONField(default=list, blank=True)
    key_points = models.JSONField(default=dict, blank=True)
    important_questions = models.JSONField(default=dict, blank=True)
    quick_revision = models.JSONField(default=dict, blank=True)

    # Quality & traceability metadata
    engine_used = models.CharField(max_length=120, blank=True, default='')
    chunks_processed = models.IntegerField(default=1)
    word_count_original = models.IntegerField(default=0)
    word_count_summary = models.IntegerField(default=0)
    is_saved = models.BooleanField(default=True)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'smart_notes_generated'
        ordering = ['-updated_at']
        indexes = [
            models.Index(fields=['student', '-updated_at']),
            models.Index(fields=['student', 'subject']),
            models.Index(fields=['student', 'title']),
        ]

    def __str__(self):
        return f"{self.title} [{self.summary_length}] - {self.student.username}"


class SmartNoteChatMessage(models.Model):
    """Stores document-grounded AI Q&A conversation history per StudyDocument."""

    ROLE_CHOICES = (
        ('user', 'User'),
        ('assistant', 'Assistant'),
    )

    document = models.ForeignKey(
        StudyDocument,
        on_delete=models.CASCADE,
        related_name='chat_messages',
    )
    student = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='smart_note_chat_messages',
    )
    role = models.CharField(max_length=16, choices=ROLE_CHOICES)
    content = models.TextField()
    found_in_document = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'smart_notes_chat_messages'
        ordering = ['created_at']
        indexes = [
            models.Index(fields=['document', 'student', 'created_at']),
        ]

    def __str__(self):
        return f"{self.role} on doc #{self.document_id}: {self.content[:40]}"
