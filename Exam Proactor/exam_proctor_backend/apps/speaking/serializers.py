from rest_framework import serializers
from .models import (
    SpeakingAssessment,
    SpeakingEvaluation,
    SpeakingRecording,
    SpeakingTranscript,
)


class SpeakingTranscriptSerializer(serializers.ModelSerializer):
    class Meta:
        model = SpeakingTranscript
        fields = ['id', 'transcript_text', 'language', 'confidence_score', 'word_confidences', 'created_at']
        read_only_fields = fields


class SpeakingEvaluationSerializer(serializers.ModelSerializer):
    class Meta:
        model = SpeakingEvaluation
        fields = [
            'id',
            'grammar_score', 'vocabulary_score', 'pronunciation_score',
            'pronunciation_available', 'fluency_score', 'delivery_score',
            'topic_relevance_score', 'content_quality_score', 'communication_score',
            'scoring_weights', 'strengths', 'weaknesses',
            'grammar_corrections', 'vocabulary_suggestions',
            'pronunciation_feedback', 'improvement_plan',
            'detailed_feedback', 'engine_used', 'created_at',
        ]
        read_only_fields = fields


class SpeakingRecordingSerializer(serializers.ModelSerializer):
    audio_url = serializers.SerializerMethodField()

    class Meta:
        model = SpeakingRecording
        fields = [
            'id', 'storage_reference', 'audio_url', 'mime_type',
            'file_size_bytes', 'recording_duration_seconds',
            'pause_count', 'total_silence_seconds', 'average_volume_level', 'created_at',
        ]
        read_only_fields = fields

    def get_audio_url(self, obj):
        if obj.audio_file:
            return f"/api/speaking/recordings/{obj.assessment_id}/"
        return None


class SpeakingAssessmentSerializer(serializers.ModelSerializer):
    student_name = serializers.SerializerMethodField()
    student_email = serializers.CharField(source='student.email', read_only=True)
    course_title = serializers.CharField(source='course.title', read_only=True, default=None)
    transcript = SpeakingTranscriptSerializer(read_only=True)
    evaluation = SpeakingEvaluationSerializer(read_only=True)
    recording = SpeakingRecordingSerializer(read_only=True)

    class Meta:
        model = SpeakingAssessment
        fields = [
            'id', 'student', 'student_name', 'student_email',
            'course', 'course_title',
            'topic', 'task_prompt', 'difficulty_level', 'status',
            'overall_score', 'assessment_level',
            'duration_seconds', 'word_count', 'words_per_minute',
            'consent_given', 'consent_at',
            'follow_up_questions', 'follow_up_responses',
            'error_message', 'created_at', 'completed_at',
            'transcript', 'evaluation', 'recording',
        ]
        read_only_fields = fields

    def get_student_name(self, obj):
        return obj.student.get_full_name() or obj.student.username


class SpeakingAssessmentSummarySerializer(serializers.ModelSerializer):
    student_name = serializers.SerializerMethodField()
    student_email = serializers.CharField(source='student.email', read_only=True)
    course_title = serializers.CharField(source='course.title', read_only=True, default=None)
    evaluation = SpeakingEvaluationSerializer(read_only=True)

    class Meta:
        model = SpeakingAssessment
        fields = [
            'id', 'student', 'student_name', 'student_email',
            'course', 'course_title',
            'topic', 'difficulty_level', 'status',
            'overall_score', 'assessment_level',
            'duration_seconds', 'word_count', 'words_per_minute',
            'created_at', 'completed_at', 'evaluation',
        ]
        read_only_fields = fields

    def get_student_name(self, obj):
        return obj.student.get_full_name() or obj.student.username
