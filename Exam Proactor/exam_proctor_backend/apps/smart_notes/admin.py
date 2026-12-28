from django.contrib import admin
from .models import SmartNote, SmartNoteChatMessage, StudyDocument


@admin.register(StudyDocument)
class StudyDocumentAdmin(admin.ModelAdmin):
    list_display = ('id', 'title', 'subject', 'student', 'source_type', 'page_count', 'word_count', 'extraction_status', 'created_at')
    list_filter = ('source_type', 'extraction_status')
    search_fields = ('title', 'subject', 'original_filename', 'student__username')


@admin.register(SmartNote)
class SmartNoteAdmin(admin.ModelAdmin):
    list_display = ('id', 'title', 'subject', 'student', 'summary_length', 'language', 'engine_used', 'updated_at')
    list_filter = ('summary_length', 'language', 'is_saved')
    search_fields = ('title', 'subject', 'student__username')


@admin.register(SmartNoteChatMessage)
class SmartNoteChatMessageAdmin(admin.ModelAdmin):
    list_display = ('id', 'document', 'student', 'role', 'found_in_document', 'created_at')
    list_filter = ('role', 'found_in_document')
