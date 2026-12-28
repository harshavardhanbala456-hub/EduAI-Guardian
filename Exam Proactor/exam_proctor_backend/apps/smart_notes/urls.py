from django.urls import path
from .views import (
    document_chat,
    document_detail,
    export_note,
    extract_material,
    generate_notes_view,
    interactive_action,
    list_documents,
    list_notes,
    note_detail,
    regenerate_note,
    system_status,
)

urlpatterns = [
    path('status/', system_status, name='smart-notes-status'),
    path('extract/', extract_material, name='smart-notes-extract'),
    path('documents/', list_documents, name='smart-notes-documents'),
    path('documents/<int:document_id>/', document_detail, name='smart-notes-document-detail'),
    path('documents/<int:document_id>/chat/', document_chat, name='smart-notes-document-chat'),
    path('generate/', generate_notes_view, name='smart-notes-generate'),
    path('notes/', list_notes, name='smart-notes-list'),
    path('notes/<int:note_id>/', note_detail, name='smart-notes-detail'),
    path('notes/<int:note_id>/regenerate/', regenerate_note, name='smart-notes-regenerate'),
    path('notes/<int:note_id>/action/', interactive_action, name='smart-notes-action'),
    path('notes/<int:note_id>/export/', export_note, name='smart-notes-export'),
    path('notes/<int:note_id>/export/<str:fmt>/', export_note, name='smart-notes-export-fmt'),
]
