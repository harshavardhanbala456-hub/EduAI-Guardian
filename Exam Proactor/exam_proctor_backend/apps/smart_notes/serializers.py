from rest_framework import serializers
from .models import SmartNote, SmartNoteChatMessage, StudyDocument


class StudyDocumentSerializer(serializers.ModelSerializer):
    file_url = serializers.SerializerMethodField()

    class Meta:
        model = StudyDocument
        fields = [
            'id', 'title', 'subject', 'source_type', 'original_filename',
            'file_url', 'file_size_bytes', 'page_count', 'word_count', 'char_count',
            'extracted_text', 'extraction_metadata', 'extraction_status',
            'extraction_warnings', 'created_at', 'updated_at',
        ]
        read_only_fields = [
            'id', 'source_type', 'original_filename', 'file_url', 'file_size_bytes',
            'page_count', 'word_count', 'char_count', 'extraction_metadata',
            'extraction_status', 'extraction_warnings', 'created_at', 'updated_at',
        ]

    def get_file_url(self, obj):
        if obj.uploaded_file:
            return obj.uploaded_file.url
        return None


class StudyDocumentSummarySerializer(serializers.ModelSerializer):
    notes_count = serializers.IntegerField(read_only=True, default=0)

    class Meta:
        model = StudyDocument
        fields = [
            'id', 'title', 'subject', 'source_type', 'original_filename',
            'file_size_bytes', 'page_count', 'word_count', 'extraction_status',
            'extraction_warnings', 'notes_count', 'created_at', 'updated_at',
        ]


class SmartNoteChatMessageSerializer(serializers.ModelSerializer):
    class Meta:
        model = SmartNoteChatMessage
        fields = ['id', 'document', 'role', 'content', 'found_in_document', 'created_at']
        read_only_fields = fields


class SmartNoteSerializer(serializers.ModelSerializer):
    document_source_type = serializers.CharField(source='document.source_type', read_only=True)
    document_filename = serializers.CharField(source='document.original_filename', read_only=True)
    document_page_count = serializers.IntegerField(source='document.page_count', read_only=True)
    document_word_count = serializers.IntegerField(source='document.word_count', read_only=True)
    summary_length_label = serializers.CharField(source='get_summary_length_display', read_only=True)

    class Meta:
        model = SmartNote
        fields = [
            'id', 'document', 'title', 'subject', 'summary_length', 'summary_length_label',
            'target_percentage', 'language', 'overview', 'short_notes', 'important_topics',
            'key_points', 'important_questions', 'quick_revision',
            'engine_used', 'chunks_processed', 'word_count_original', 'word_count_summary',
            'is_saved', 'document_source_type', 'document_filename', 'document_page_count',
            'document_word_count', 'created_at', 'updated_at',
        ]
        read_only_fields = [
            'id', 'document', 'summary_length', 'summary_length_label', 'target_percentage',
            'overview', 'short_notes', 'important_topics', 'key_points',
            'important_questions', 'quick_revision', 'engine_used', 'chunks_processed',
            'word_count_original', 'word_count_summary', 'document_source_type',
            'document_filename', 'document_page_count', 'document_word_count',
            'created_at', 'updated_at',
        ]


class SmartNoteSummarySerializer(serializers.ModelSerializer):
    document_source_type = serializers.CharField(source='document.source_type', read_only=True)
    document_filename = serializers.CharField(source='document.original_filename', read_only=True)
    document_page_count = serializers.IntegerField(source='document.page_count', read_only=True)
    summary_length_label = serializers.CharField(source='get_summary_length_display', read_only=True)

    class Meta:
        model = SmartNote
        fields = [
            'id', 'document', 'title', 'subject', 'summary_length', 'summary_length_label',
            'target_percentage', 'language', 'overview', 'engine_used', 'chunks_processed',
            'word_count_original', 'word_count_summary', 'is_saved',
            'document_source_type', 'document_filename', 'document_page_count',
            'created_at', 'updated_at',
        ]
