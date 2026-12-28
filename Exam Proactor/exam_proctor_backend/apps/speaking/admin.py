from django.contrib import admin
from .models import (
    SpeakingAssessment,
    SpeakingEvaluation,
    SpeakingRecording,
    SpeakingTranscript,
)


@admin.register(SpeakingAssessment)
class SpeakingAssessmentAdmin(admin.ModelAdmin):
    list_display = ['student', 'topic', 'difficulty_level', 'overall_score', 'assessment_level', 'status', 'created_at']
    list_filter = ['status', 'assessment_level', 'difficulty_level']
    search_fields = ['student__username', 'topic']
    readonly_fields = ['created_at', 'completed_at']


@admin.register(SpeakingTranscript)
class SpeakingTranscriptAdmin(admin.ModelAdmin):
    list_display = ['assessment', 'language', 'confidence_score', 'created_at']
    readonly_fields = ['created_at']


@admin.register(SpeakingEvaluation)
class SpeakingEvaluationAdmin(admin.ModelAdmin):
    list_display = ['assessment', 'grammar_score', 'vocabulary_score', 'pronunciation_score', 'fluency_score', 'engine_used']
    list_filter = ['pronunciation_available', 'engine_used']
    readonly_fields = ['created_at']


@admin.register(SpeakingRecording)
class SpeakingRecordingAdmin(admin.ModelAdmin):
    list_display = ['assessment', 'recording_duration_seconds', 'pause_count', 'file_size_bytes', 'created_at']
    readonly_fields = ['created_at']
