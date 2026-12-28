import logging
import os

from django.db.models import Count, Q
from django.http import HttpResponse
from rest_framework import status
from rest_framework.decorators import api_view, parser_classes, permission_classes
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from .ai_engine import (
    AINotConfiguredError,
    AIProcessingError,
    answer_document_question,
    count_words,
    generate_smart_notes,
    get_ai_status,
    run_interactive_action,
)
from .exporter import export_note_to_docx, export_note_to_pdf
from .extractor import (
    MAX_FILE_SIZE_BYTES,
    extract_from_file,
    extract_from_raw_text,
    get_ocr_status,
    validate_upload,
)
from .models import SmartNote, SmartNoteChatMessage, StudyDocument
from .serializers import (
    SmartNoteChatMessageSerializer,
    SmartNoteSerializer,
    SmartNoteSummarySerializer,
    StudyDocumentSerializer,
    StudyDocumentSummarySerializer,
)

logger = logging.getLogger(__name__)


def _user_can_access(user, owner_id: int) -> bool:
    if not user or not user.is_authenticated:
        return False
    return user.id == owner_id or getattr(user, 'role', '') == 'admin'


def _note_to_plain_context(note: SmartNote) -> str:
    parts = [f'Title: {note.title}', f'Overview: {note.overview}']
    for sec in (note.short_notes or []):
        parts.append(f"\nSection: {sec.get('section_title', '')}")
        if sec.get('summary'):
            parts.append(sec['summary'])
        for p in (sec.get('points') or []):
            parts.append(f'- {p}')
    for t in (note.important_topics or []):
        parts.append(f"\nTopic: {t.get('topic', '')} — {t.get('definition', '')} {t.get('core_concept', '')}")
    return '\n'.join(parts)


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def system_status(request):
    """Return safe status of real AI & OCR engines (never exposes secrets)."""
    return Response({
        'ai': get_ai_status(),
        'ocr': get_ocr_status(),
        'limits': {
            'max_file_size_mb': MAX_FILE_SIZE_BYTES // (1024 * 1024),
            'allowed_extensions': ['pdf', 'docx', 'pptx', 'ppt', 'txt', 'md', 'png', 'jpg', 'jpeg', 'webp', 'bmp', 'tiff'],
        },
    })


@api_view(['POST'])
@permission_classes([IsAuthenticated])
@parser_classes([MultiPartParser, FormParser, JSONParser])
def extract_material(request):
    """
    Upload a study file (PDF, DOCX, PPTX, PPT, TXT, Image) OR submit pasted text.
    Performs REAL extraction / OCR and persists a StudyDocument for review before summarization.
    """
    uploaded_file = request.FILES.get('file')
    raw_text = (request.data.get('raw_text') or '').strip()
    title = (request.data.get('title') or '').strip()[:255]
    subject = (request.data.get('subject') or '').strip()[:120]

    if not uploaded_file and not raw_text:
        return Response(
            {'error': 'Please upload a file or paste study text to extract.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    try:
        if uploaded_file:
            ext, source_type = validate_upload(uploaded_file)
            result = extract_from_file(uploaded_file, source_type)
            default_title = os.path.splitext(os.path.basename(uploaded_file.name))[0].replace('_', ' ').replace('-', ' ').strip()
            doc = StudyDocument.objects.create(
                student=request.user,
                title=title or default_title or 'Uploaded Study Material',
                subject=subject,
                source_type=source_type,
                original_filename=os.path.basename(uploaded_file.name)[:255],
                uploaded_file=uploaded_file,
                file_size_bytes=uploaded_file.size or 0,
                page_count=result['page_count'],
                word_count=result['word_count'],
                char_count=result['char_count'],
                extracted_text=result['extracted_text'],
                extraction_metadata=result['metadata'],
                extraction_status=result['extraction_status'],
                extraction_warnings=result['warnings'],
            )
        else:
            result = extract_from_raw_text(raw_text)
            doc = StudyDocument.objects.create(
                student=request.user,
                title=title or (raw_text.splitlines()[0][:80].strip() if raw_text else 'Pasted Study Notes'),
                subject=subject,
                source_type='text',
                original_filename='',
                file_size_bytes=len(raw_text.encode('utf-8')),
                page_count=result['page_count'],
                word_count=result['word_count'],
                char_count=result['char_count'],
                extracted_text=result['extracted_text'],
                extraction_metadata=result['metadata'],
                extraction_status=result['extraction_status'],
                extraction_warnings=result['warnings'],
            )
    except ValueError as exc:
        return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
    except Exception as exc:
        logger.exception('Unexpected extraction error')
        return Response(
            {'error': f'Failed to extract text from the provided material: {str(exc)[:240]}'},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )

    return Response(StudyDocumentSerializer(doc).data, status=status.HTTP_201_CREATED)


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def list_documents(request):
    """List the authenticated student's uploaded/pasted study documents."""
    qs = StudyDocument.objects.filter(student=request.user).annotate(notes_count=Count('smart_notes'))
    search = (request.query_params.get('search') or '').strip()
    if search:
        qs = qs.filter(Q(title__icontains=search) | Q(subject__icontains=search) | Q(original_filename__icontains=search))
    return Response({'documents': StudyDocumentSummarySerializer(qs[:100], many=True).data})


@api_view(['GET', 'PATCH', 'DELETE'])
@permission_classes([IsAuthenticated])
def document_detail(request, document_id: int):
    """Retrieve, update (including edited extracted text before generation), or delete a StudyDocument."""
    try:
        doc = StudyDocument.objects.get(pk=document_id)
    except StudyDocument.DoesNotExist:
        return Response({'error': 'Document not found.'}, status=status.HTTP_404_NOT_FOUND)

    if not _user_can_access(request.user, doc.student_id):
        return Response({'error': 'You do not have permission to access this document.'}, status=status.HTTP_403_FORBIDDEN)

    if request.method == 'GET':
        return Response(StudyDocumentSerializer(doc).data)

    if request.method == 'PATCH':
        if 'title' in request.data:
            doc.title = str(request.data.get('title') or doc.title).strip()[:255] or doc.title
        if 'subject' in request.data:
            doc.subject = str(request.data.get('subject') or '').strip()[:120]
        if 'extracted_text' in request.data:
            edited = str(request.data.get('extracted_text') or '').strip()
            doc.extracted_text = edited
            doc.word_count = count_words(edited)
            doc.char_count = len(edited)
            if edited and doc.extraction_status == 'failed':
                doc.extraction_status = 'completed'
        doc.save()
        return Response(StudyDocumentSerializer(doc).data)

    # DELETE
    if doc.uploaded_file:
        try:
            doc.uploaded_file.delete(save=False)
        except Exception:
            logger.warning('Could not remove uploaded file for document %s', doc.id)
    doc.delete()
    return Response({'deleted': True})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def generate_notes_view(request):
    """Generate structured AI Smart Notes from an extracted StudyDocument."""
    document_id = request.data.get('document_id')
    summary_length = (request.data.get('summary_length') or 'short').strip().lower()
    title = (request.data.get('title') or '').strip()[:255]
    subject = (request.data.get('subject') or '').strip()[:120]
    edited_text = request.data.get('extracted_text')

    if summary_length not in SmartNote.LENGTH_PERCENTAGES:
        summary_length = 'short'

    try:
        doc = StudyDocument.objects.get(pk=document_id)
    except (StudyDocument.DoesNotExist, TypeError, ValueError):
        return Response({'error': 'Valid document_id is required.'}, status=status.HTTP_404_NOT_FOUND)

    if not _user_can_access(request.user, doc.student_id):
        return Response({'error': 'You do not have permission to access this document.'}, status=status.HTTP_403_FORBIDDEN)

    # Persist any final student review edits made right before generating
    if isinstance(edited_text, str) and edited_text.strip() != doc.extracted_text:
        doc.extracted_text = edited_text.strip()
        doc.word_count = count_words(doc.extracted_text)
        doc.char_count = len(doc.extracted_text)
        doc.save(update_fields=['extracted_text', 'word_count', 'char_count', 'updated_at'])

    if not doc.extracted_text.strip():
        return Response(
            {'error': 'No extracted text is available for this document. Please review or paste text first.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    final_title = title or doc.title
    final_subject = subject if subject != '' else doc.subject

    try:
        generated = generate_smart_notes(
            text=doc.extracted_text,
            summary_length=summary_length,
            title=final_title,
            subject=final_subject,
        )
    except AINotConfiguredError as exc:
        return Response({'error': str(exc), 'code': 'AI_NOT_CONFIGURED'}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
    except ValueError as exc:
        return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
    except AIProcessingError as exc:
        return Response({'error': str(exc), 'code': 'AI_PROCESSING_ERROR'}, status=status.HTTP_502_BAD_GATEWAY)
    except Exception as exc:
        logger.exception('Unexpected error generating smart notes')
        return Response({'error': f'Failed to generate notes: {str(exc)[:240]}'}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    note = SmartNote.objects.create(
        student=request.user,
        document=doc,
        title=final_title,
        subject=final_subject,
        summary_length=summary_length,
        target_percentage=generated['target_percentage'],
        language='English',
        overview=generated['overview'],
        short_notes=generated['short_notes'],
        important_topics=generated['important_topics'],
        key_points=generated['key_points'],
        important_questions=generated['important_questions'],
        quick_revision=generated['quick_revision'],
        engine_used=generated['engine_used'],
        chunks_processed=generated['chunks_processed'],
        word_count_original=generated['word_count_original'],
        word_count_summary=generated['word_count_summary'],
        is_saved=True,
    )
    return Response(SmartNoteSerializer(note).data, status=status.HTTP_201_CREATED)


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def list_notes(request):
    """List saved smart notes for the current student, searchable by title or subject."""
    qs = SmartNote.objects.filter(student=request.user).select_related('document')
    search = (request.query_params.get('search') or '').strip()
    subject = (request.query_params.get('subject') or '').strip()
    summary_length = (request.query_params.get('summary_length') or '').strip()

    if search:
        qs = qs.filter(Q(title__icontains=search) | Q(subject__icontains=search) | Q(overview__icontains=search))
    if subject:
        qs = qs.filter(subject__iexact=subject)
    if summary_length in SmartNote.LENGTH_PERCENTAGES:
        qs = qs.filter(summary_length=summary_length)

    subjects = list(
        SmartNote.objects.filter(student=request.user)
        .exclude(subject='')
        .values_list('subject', flat=True)
        .distinct()[:50]
    )
    return Response({
        'notes': SmartNoteSummarySerializer(qs[:200], many=True).data,
        'subjects': sorted(set(subjects)),
    })


@api_view(['GET', 'PATCH', 'DELETE'])
@permission_classes([IsAuthenticated])
def note_detail(request, note_id: int):
    """Get, rename/update metadata, or delete a saved SmartNote."""
    try:
        note = SmartNote.objects.select_related('document').get(pk=note_id)
    except SmartNote.DoesNotExist:
        return Response({'error': 'Smart note not found.'}, status=status.HTTP_404_NOT_FOUND)

    if not _user_can_access(request.user, note.student_id):
        return Response({'error': 'You do not have permission to access this note.'}, status=status.HTTP_403_FORBIDDEN)

    if request.method == 'GET':
        data = SmartNoteSerializer(note).data
        data['document_extracted_text_preview'] = note.document.extracted_text[:6000]
        data['document_warnings'] = note.document.extraction_warnings
        data['document_metadata'] = note.document.extraction_metadata
        return Response(data)

    if request.method == 'PATCH':
        if 'title' in request.data:
            new_title = str(request.data.get('title') or '').strip()[:255]
            if not new_title:
                return Response({'error': 'Title cannot be empty.'}, status=status.HTTP_400_BAD_REQUEST)
            note.title = new_title
        if 'subject' in request.data:
            note.subject = str(request.data.get('subject') or '').strip()[:120]
        if 'is_saved' in request.data:
            note.is_saved = bool(request.data.get('is_saved'))
        note.save()
        return Response(SmartNoteSerializer(note).data)

    note.delete()
    return Response({'deleted': True})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def regenerate_note(request, note_id: int):
    """Regenerate an existing note's study content at a different summary length."""
    try:
        note = SmartNote.objects.select_related('document').get(pk=note_id)
    except SmartNote.DoesNotExist:
        return Response({'error': 'Smart note not found.'}, status=status.HTTP_404_NOT_FOUND)

    if not _user_can_access(request.user, note.student_id):
        return Response({'error': 'You do not have permission to modify this note.'}, status=status.HTTP_403_FORBIDDEN)

    summary_length = (request.data.get('summary_length') or note.summary_length).strip().lower()
    if summary_length not in SmartNote.LENGTH_PERCENTAGES:
        return Response({'error': 'Invalid summary_length.'}, status=status.HTTP_400_BAD_REQUEST)

    try:
        generated = generate_smart_notes(
            text=note.document.extracted_text,
            summary_length=summary_length,
            title=note.title,
            subject=note.subject,
        )
    except AINotConfiguredError as exc:
        return Response({'error': str(exc), 'code': 'AI_NOT_CONFIGURED'}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
    except AIProcessingError as exc:
        return Response({'error': str(exc), 'code': 'AI_PROCESSING_ERROR'}, status=status.HTTP_502_BAD_GATEWAY)

    note.summary_length = summary_length
    note.target_percentage = generated['target_percentage']
    note.language = 'English'
    note.overview = generated['overview']
    note.short_notes = generated['short_notes']
    note.important_topics = generated['important_topics']
    note.key_points = generated['key_points']
    note.important_questions = generated['important_questions']
    note.quick_revision = generated['quick_revision']
    note.engine_used = generated['engine_used']
    note.chunks_processed = generated['chunks_processed']
    note.word_count_original = generated['word_count_original']
    note.word_count_summary = generated['word_count_summary']
    note.save()

    return Response(SmartNoteSerializer(note).data)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def interactive_action(request, note_id: int):
    """
    Run interactive AI study actions:
    simplify | detail | example | more_questions | difficult_words | translate
    """
    try:
        note = SmartNote.objects.select_related('document').get(pk=note_id)
    except SmartNote.DoesNotExist:
        return Response({'error': 'Smart note not found.'}, status=status.HTTP_404_NOT_FOUND)

    if not _user_can_access(request.user, note.student_id):
        return Response({'error': 'You do not have permission to access this note.'}, status=status.HTTP_403_FORBIDDEN)

    action = (request.data.get('action') or '').strip().lower()
    topic = (request.data.get('topic') or '').strip()[:255]
    language = (request.data.get('language') or 'Hindi').strip()[:40]

    structured = {
        'overview': note.overview,
        'short_notes': note.short_notes,
        'important_topics': note.important_topics,
        'key_points': note.key_points,
        'important_questions': note.important_questions,
        'quick_revision': note.quick_revision,
    }

    try:
        result = run_interactive_action(
            action=action,
            note_context=_note_to_plain_context(note),
            source_text=note.document.extracted_text,
            topic=topic,
            target_language=language,
            structured_note=structured if action == 'translate' else None,
        )
    except AINotConfiguredError as exc:
        return Response({'error': str(exc), 'code': 'AI_NOT_CONFIGURED'}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
    except ValueError as exc:
        return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
    except AIProcessingError as exc:
        return Response({'error': str(exc), 'code': 'AI_PROCESSING_ERROR'}, status=status.HTTP_502_BAD_GATEWAY)

    # Optionally persist translation if student requests save_translation=true
    if action == 'translate' and request.data.get('apply_translation') and result.get('translated_note'):
        t = result['translated_note']
        note.overview = t['overview']
        note.short_notes = t['short_notes']
        note.important_topics = t['important_topics']
        note.key_points = t['key_points']
        note.important_questions = t['important_questions']
        note.quick_revision = t['quick_revision']
        note.language = result['language']
        note.save()
        result['saved_note'] = SmartNoteSerializer(note).data

    return Response(result)


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def export_note(request, note_id: int, fmt: str = ''):
    """Download a SmartNote as a professionally formatted PDF or DOCX file."""
    try:
        note = SmartNote.objects.select_related('document').get(pk=note_id)
    except SmartNote.DoesNotExist:
        return Response({'error': 'Smart note not found.'}, status=status.HTTP_404_NOT_FOUND)

    if not _user_can_access(request.user, note.student_id):
        return Response({'error': 'You do not have permission to export this note.'}, status=status.HTTP_403_FORBIDDEN)

    fmt = (fmt or request.query_params.get('file_format') or 'pdf').strip().lower()
    try:
        if fmt == 'docx':
            payload, filename = export_note_to_docx(note)
            content_type = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        else:
            payload, filename = export_note_to_pdf(note)
            content_type = 'application/pdf'
    except Exception as exc:
        logger.exception('Export error for note %s (%s)', note_id, fmt)
        return Response({'error': f'Failed to export note: {str(exc)[:200]}'}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    response = HttpResponse(payload, content_type=content_type)
    response['Content-Disposition'] = f'attachment; filename="{filename}"'
    return response


@api_view(['GET', 'POST', 'DELETE'])
@permission_classes([IsAuthenticated])
def document_chat(request, document_id: int):
    """Document-grounded AI Q&A assistant. Answers strictly from the uploaded document."""
    try:
        doc = StudyDocument.objects.get(pk=document_id)
    except StudyDocument.DoesNotExist:
        return Response({'error': 'Document not found.'}, status=status.HTTP_404_NOT_FOUND)

    if not _user_can_access(request.user, doc.student_id):
        return Response({'error': 'You do not have permission to access this document.'}, status=status.HTTP_403_FORBIDDEN)

    if request.method == 'GET':
        messages = SmartNoteChatMessage.objects.filter(document=doc, student=request.user)
        return Response({'messages': SmartNoteChatMessageSerializer(messages, many=True).data})

    if request.method == 'DELETE':
        SmartNoteChatMessage.objects.filter(document=doc, student=request.user).delete()
        return Response({'cleared': True})

    question = (request.data.get('question') or '').strip()
    if not question:
        return Response({'error': 'Question cannot be empty.'}, status=status.HTTP_400_BAD_REQUEST)
    if not doc.extracted_text.strip():
        return Response({'error': 'Document has no extracted text to query.'}, status=status.HTTP_400_BAD_REQUEST)

    history = list(
        SmartNoteChatMessage.objects.filter(document=doc, student=request.user)
        .order_by('-created_at')[:6]
        .values('role', 'content')
    )[::-1]

    try:
        reply = answer_document_question(
            source_text=doc.extracted_text,
            question=question,
            chat_history=history,
            document_title=doc.title,
        )
    except AINotConfiguredError as exc:
        return Response({'error': str(exc), 'code': 'AI_NOT_CONFIGURED'}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
    except AIProcessingError as exc:
        return Response({'error': str(exc), 'code': 'AI_PROCESSING_ERROR'}, status=status.HTTP_502_BAD_GATEWAY)

    user_msg = SmartNoteChatMessage.objects.create(
        document=doc,
        student=request.user,
        role='user',
        content=question,
        found_in_document=True,
    )
    ai_msg = SmartNoteChatMessage.objects.create(
        document=doc,
        student=request.user,
        role='assistant',
        content=reply['answer'],
        found_in_document=reply['found_in_document'],
    )

    return Response({
        'user_message': SmartNoteChatMessageSerializer(user_msg).data,
        'assistant_message': SmartNoteChatMessageSerializer(ai_msg).data,
        'engine_used': reply['engine_used'],
    }, status=status.HTTP_201_CREATED)
