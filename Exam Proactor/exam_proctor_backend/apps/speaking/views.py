import json
import logging
import os
from collections import defaultdict

from django.db.models import Avg, Count, Max, Q
from django.http import FileResponse, Http404
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle

from exam_proctor_backend.apps.exams.models import Course, CourseEnrollment, ExamEnrollment
from .analyzer import (
    SUGGESTED_TOPICS,
    analyze_speech,
    generate_adaptive_follow_ups,
    get_topic_definition,
)
from .models import (
    SpeakingAssessment,
    SpeakingEvaluation,
    SpeakingRecording,
    SpeakingTranscript,
)
from .serializers import (
    SpeakingAssessmentSerializer,
    SpeakingAssessmentSummarySerializer,
)

logger = logging.getLogger(__name__)

MAX_AUDIO_BYTES = 25 * 1024 * 1024  # 25 MB upload cap


class SpeakingSubmitThrottle(UserRateThrottle):
    rate = '30/hour'


def _is_faculty(user) -> bool:
    return bool(user and user.is_authenticated and user.role in ('instructor', 'faculty', 'admin'))


def _authorized_student_ids_for_faculty(user):
    """Return set of student IDs the given instructor is authorized to view."""
    if user.role == 'admin':
        return None  # All students allowed for admin
    exam_students = set(
        ExamEnrollment.objects.filter(exam__instructor=user).values_list('student_id', flat=True)
    )
    course_students = set(
        CourseEnrollment.objects.filter(course__instructor=user).values_list('student_id', flat=True)
    )
    return exam_students | course_students


def _can_access_assessment(user, assessment: SpeakingAssessment) -> bool:
    if not user or not user.is_authenticated:
        return False
    if assessment.student_id == user.id:
        return True
    if user.role == 'admin':
        return True
    if user.role in ('instructor', 'faculty'):
        allowed = _authorized_student_ids_for_faculty(user)
        return allowed is not None and assessment.student_id in allowed
    return False


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def list_topics(request):
    """Return suggested speaking assessment topics with prompts and starter follow-ups."""
    return Response({'topics': SUGGESTED_TOPICS})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def generate_follow_ups(request):
    """Generate adaptive AI follow-up questions based on topic, difficulty, and spoken transcript."""
    topic = (request.data.get('topic') or 'Custom Topic').strip()[:160]
    difficulty = (request.data.get('difficulty_level') or 'intermediate').strip().lower()
    transcript = (request.data.get('transcript') or '').strip()

    topic_def = get_topic_definition(topic)
    follow_ups = generate_adaptive_follow_ups(topic, difficulty, transcript)
    return Response({
        'topic': topic_def['title'],
        'task_prompt': topic_def['prompt'],
        'follow_up_questions': follow_ups,
    })


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def list_assessments(request):
    """
    List speaking assessments with strict RBAC:
    - Students see ONLY their own records
    - Faculty see ONLY students enrolled in their courses/exams
    - Admin sees all
    Supports search, topic, level, course_id, ordering, page, page_size.
    """
    user = request.user
    qs = SpeakingAssessment.objects.select_related('student', 'course', 'evaluation')

    if _is_faculty(user) and request.query_params.get('scope') != 'mine':
        allowed_ids = _authorized_student_ids_for_faculty(user)
        if allowed_ids is not None:
            qs = qs.filter(student_id__in=allowed_ids)
    else:
        qs = qs.filter(student=user)

    course_id = request.query_params.get('course_id')
    if course_id and str(course_id).isdigit():
        qs = qs.filter(course_id=int(course_id))

    topic_q = (request.query_params.get('topic') or '').strip()
    if topic_q:
        qs = qs.filter(topic__icontains=topic_q)

    level_q = (request.query_params.get('level') or '').strip()
    if level_q:
        qs = qs.filter(assessment_level__iexact=level_q)

    search = (request.query_params.get('search') or '').strip()
    if search:
        qs = qs.filter(
            Q(topic__icontains=search)
            | Q(student__username__icontains=search)
            | Q(student__first_name__icontains=search)
            | Q(student__last_name__icontains=search)
            | Q(student__email__icontains=search)
        )

    ordering = request.query_params.get('ordering', '-created_at')
    if ordering not in ('-created_at', 'created_at', '-overall_score', 'overall_score', 'topic', '-duration_seconds'):
        ordering = '-created_at'
    qs = qs.order_by(ordering)

    total = qs.count()
    page = max(1, int(request.query_params.get('page', 1) or 1))
    page_size = min(50, max(1, int(request.query_params.get('page_size', 15) or 15)))
    start = (page - 1) * page_size
    items = list(qs[start:start + page_size])

    return Response({
        'count': total,
        'page': page,
        'page_size': page_size,
        'results': SpeakingAssessmentSummarySerializer(items, many=True).data,
    })


@api_view(['POST'])
@permission_classes([IsAuthenticated])
@throttle_classes([SpeakingSubmitThrottle])
def submit_assessment(request):
    """
    Accept student voice recording + live transcript + consent + timing telemetry,
    run real measurable AI/NLP speech analysis across 8 weighted categories,
    and persist the complete assessment report.
    """
    consent_raw = str(request.data.get('consent_given', 'false')).lower()
    if consent_raw not in ('true', '1', 'yes'):
        return Response(
            {'error': 'Explicit consent for voice recording and AI analysis is required.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    submission_key = (request.data.get('submission_key') or '').strip()[:80] or None
    if submission_key:
        existing = SpeakingAssessment.objects.filter(submission_key=submission_key, student=request.user).first()
        if existing:
            return Response(SpeakingAssessmentSerializer(existing).data, status=status.HTTP_200_OK)

    topic = (request.data.get('topic') or '').strip()[:160]
    if not topic:
        return Response({'error': 'Topic is required.'}, status=status.HTTP_400_BAD_REQUEST)

    transcript_text = (request.data.get('transcript') or '').strip()
    audio_file = request.FILES.get('audio')

    if not transcript_text and not audio_file:
        return Response(
            {'error': 'Recording is empty. Please speak into your microphone and try again.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    if len(transcript_text.split()) < 3:
        return Response(
            {'error': 'Speech transcript is too short to evaluate reliably. Please speak at least a few full sentences.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    if audio_file and audio_file.size > MAX_AUDIO_BYTES:
        return Response(
            {'error': 'Audio file exceeds the 25 MB limit.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    difficulty = (request.data.get('difficulty_level') or 'intermediate').strip().lower()
    if difficulty not in ('beginner', 'intermediate', 'advanced'):
        difficulty = 'intermediate'

    task_prompt = (request.data.get('task_prompt') or '').strip() or get_topic_definition(topic)['prompt']
    language = (request.data.get('language') or 'en-US').strip()[:20]

    def _to_float(val, default=0.0):
        try:
            return max(0.0, float(val))
        except (TypeError, ValueError):
            return default

    def _to_int(val, default=0):
        try:
            return max(0, int(val))
        except (TypeError, ValueError):
            return default

    def _to_json_list(val):
        if isinstance(val, list):
            return val
        if isinstance(val, str) and val.strip():
            try:
                parsed = json.loads(val)
                return parsed if isinstance(parsed, list) else []
            except Exception:
                return []
        return []

    duration_seconds = _to_float(request.data.get('duration_seconds'), 0.0)
    pause_count = _to_int(request.data.get('pause_count'), 0)
    total_silence_seconds = _to_float(request.data.get('total_silence_seconds'), 0.0)
    avg_vol_raw = request.data.get('average_volume_level')
    average_volume_level = _to_float(avg_vol_raw, 0.0) if avg_vol_raw not in (None, '') else None

    word_confidences = _to_json_list(request.data.get('word_confidences'))
    follow_up_questions = _to_json_list(request.data.get('follow_up_questions'))
    follow_up_responses = _to_json_list(request.data.get('follow_up_responses'))

    course = None
    course_id = request.data.get('course_id')
    if course_id and str(course_id).isdigit():
        course = Course.objects.filter(id=int(course_id)).first()

    assessment = SpeakingAssessment.objects.create(
        student=request.user,
        course=course,
        topic=topic,
        task_prompt=task_prompt,
        difficulty_level=difficulty,
        status='processing',
        duration_seconds=duration_seconds,
        consent_given=True,
        consent_at=timezone.now(),
        follow_up_questions=follow_up_questions,
        follow_up_responses=follow_up_responses,
        submission_key=submission_key,
    )

    try:
        # Save transcript
        overall_conf = None
        if word_confidences:
            vals = [float(w['confidence']) for w in word_confidences if isinstance(w, dict) and 'confidence' in w]
            if vals:
                overall_conf = round(sum(vals) / len(vals), 4)

        SpeakingTranscript.objects.create(
            assessment=assessment,
            transcript_text=transcript_text,
            language=language,
            confidence_score=overall_conf,
            word_confidences=word_confidences[:500],
        )

        # Save protected recording metadata & file
        recording = SpeakingRecording(
            assessment=assessment,
            recording_duration_seconds=duration_seconds,
            pause_count=pause_count,
            total_silence_seconds=total_silence_seconds,
            average_volume_level=average_volume_level,
        )
        if audio_file:
            recording.audio_file = audio_file
            recording.mime_type = getattr(audio_file, 'content_type', 'audio/webm') or 'audio/webm'
            recording.file_size_bytes = audio_file.size or 0
        recording.save()
        if recording.audio_file:
            recording.storage_reference = recording.audio_file.name
            recording.save(update_fields=['storage_reference'])

        # Run real measurable AI/NLP evaluation
        result = analyze_speech(
            topic=topic,
            task_prompt=task_prompt,
            transcript=transcript_text,
            duration_seconds=duration_seconds,
            difficulty=difficulty,
            word_confidences=word_confidences,
            pause_count=pause_count,
            total_silence_seconds=total_silence_seconds,
            follow_up_qa=follow_up_responses,
        )

        SpeakingEvaluation.objects.create(
            assessment=assessment,
            grammar_score=result['grammar_score'],
            vocabulary_score=result['vocabulary_score'],
            pronunciation_score=result['pronunciation_score'],
            pronunciation_available=result['pronunciation_available'],
            fluency_score=result['fluency_score'],
            delivery_score=result['delivery_score'],
            topic_relevance_score=result['topic_relevance_score'],
            content_quality_score=result['content_quality_score'],
            communication_score=result['communication_score'],
            scoring_weights=result['scoring_weights'],
            strengths=result['strengths'],
            weaknesses=result['weaknesses'],
            grammar_corrections=result['grammar_corrections'],
            vocabulary_suggestions=result['vocabulary_suggestions'],
            pronunciation_feedback=result['pronunciation_feedback'],
            improvement_plan=result['improvement_plan'],
            detailed_feedback=result['detailed_feedback'],
            engine_used=result['engine_used'],
        )

        assessment.overall_score = result['overall_score']
        assessment.assessment_level = result['assessment_level']
        assessment.word_count = result['word_count']
        assessment.words_per_minute = result['words_per_minute']
        assessment.status = 'completed'
        assessment.completed_at = timezone.now()
        assessment.save(update_fields=[
            'overall_score', 'assessment_level', 'word_count',
            'words_per_minute', 'status', 'completed_at',
        ])

        fresh = SpeakingAssessment.objects.select_related(
            'student', 'course', 'transcript', 'evaluation', 'recording'
        ).get(id=assessment.id)
        return Response(SpeakingAssessmentSerializer(fresh).data, status=status.HTTP_201_CREATED)

    except Exception as exc:
        logger.exception("Speaking assessment analysis failed: %s", exc)
        assessment.status = 'failed'
        assessment.error_message = str(exc)
        assessment.save(update_fields=['status', 'error_message'])
        return Response(
            {'error': f'Assessment analysis failed: {exc}', 'assessment_id': assessment.id},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )


@api_view(['GET', 'DELETE'])
@permission_classes([IsAuthenticated])
def assessment_detail(request, assessment_id):
    """Retrieve or delete a specific speaking assessment with strict RBAC."""
    assessment = (
        SpeakingAssessment.objects.select_related('student', 'course', 'transcript', 'evaluation', 'recording')
        .filter(id=assessment_id)
        .first()
    )
    if not assessment:
        return Response({'error': 'Assessment not found.'}, status=status.HTTP_404_NOT_FOUND)

    if request.method == 'GET':
        if not _can_access_assessment(request.user, assessment):
            return Response({'error': 'You are not authorized to view this assessment.'}, status=status.HTTP_403_FORBIDDEN)
        return Response(SpeakingAssessmentSerializer(assessment).data)

    # DELETE — student owner or admin only
    if assessment.student_id != request.user.id and request.user.role != 'admin':
        return Response({'error': 'Only the owning student or admin can delete this recording.'}, status=status.HTTP_403_FORBIDDEN)

    recording = getattr(assessment, 'recording', None)
    if recording and recording.audio_file:
        try:
            if os.path.isfile(recording.audio_file.path):
                os.remove(recording.audio_file.path)
        except Exception:
            pass
    assessment.delete()
    return Response({'deleted': True, 'message': 'Assessment and audio recording securely deleted.'})


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def stream_recording(request, assessment_id):
    """Protected audio streaming endpoint — enforces student owner or authorized faculty RBAC."""
    assessment = SpeakingAssessment.objects.select_related('recording').filter(id=assessment_id).first()
    if not assessment:
        raise Http404('Assessment not found.')
    if not _can_access_assessment(request.user, assessment):
        return Response({'error': 'Forbidden'}, status=status.HTTP_403_FORBIDDEN)

    recording = getattr(assessment, 'recording', None)
    if not recording or not recording.audio_file:
        raise Http404('Audio recording not available.')
    path = recording.audio_file.path
    if not os.path.isfile(path):
        raise Http404('Audio file missing on disk.')
    return FileResponse(open(path, 'rb'), content_type=recording.mime_type or 'audio/webm')


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def student_history(request):
    """Student's own progress history, trend line, category averages, and weak areas."""
    course_id = request.query_params.get('course_id')
    qs = SpeakingAssessment.objects.filter(
        student=request.user, status='completed'
    ).select_related('evaluation', 'course').order_by('created_at')
    if course_id and str(course_id).isdigit():
        qs = qs.filter(course_id=int(course_id))

    assessments = list(qs)
    trend = [
        {
            'id': a.id,
            'date': a.created_at.strftime('%b %d'),
            'topic': a.topic,
            'score': round(a.overall_score or 0, 1),
            'level': a.assessment_level,
        }
        for a in assessments[-15:]
    ]

    cat_totals = defaultdict(list)
    for a in assessments:
        ev = getattr(a, 'evaluation', None)
        if not ev:
            continue
        cat_totals['Grammar Accuracy'].append(ev.grammar_score)
        cat_totals['Vocabulary'].append(ev.vocabulary_score)
        if ev.pronunciation_available and ev.pronunciation_score is not None:
            cat_totals['Pronunciation'].append(ev.pronunciation_score)
        cat_totals['Fluency'].append(ev.fluency_score)
        cat_totals['Delivery'].append(ev.delivery_score)
        cat_totals['Topic Relevance'].append(ev.topic_relevance_score)
        cat_totals['Content Quality'].append(ev.content_quality_score)
        cat_totals['Communication'].append(ev.communication_score)

    category_averages = [
        {'category': k, 'average': round(sum(v) / len(v), 1), 'count': len(v)}
        for k, v in cat_totals.items()
    ]
    weakest = sorted(category_averages, key=lambda x: x['average'])[:3]
    avg_overall = round(sum((a.overall_score or 0) for a in assessments) / len(assessments), 1) if assessments else 0.0
    best_overall = round(max((a.overall_score or 0) for a in assessments), 1) if assessments else 0.0

    return Response({
        'total_assessments': len(assessments),
        'average_score': avg_overall,
        'best_score': best_overall,
        'trend': trend,
        'category_averages': category_averages,
        'weakest_areas': weakest,
        'recent': SpeakingAssessmentSummarySerializer(list(reversed(assessments))[:10], many=True).data,
    })


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def faculty_communication_analytics(request):
    """
    Faculty 'Student Communication Analytics' endpoint.
    Strictly scoped to students enrolled in the authenticated instructor's courses/exams.
    """
    if not _is_faculty(request.user):
        return Response({'error': 'Authorized faculty access required.'}, status=status.HTTP_403_FORBIDDEN)

    allowed_ids = _authorized_student_ids_for_faculty(request.user)
    qs = SpeakingAssessment.objects.filter(status='completed').select_related('student', 'course', 'evaluation')
    if allowed_ids is not None:
        qs = qs.filter(student_id__in=allowed_ids)

    all_completed = list(qs.order_by('-created_at'))
    unique_students = {a.student_id for a in all_completed}

    # Per-student aggregation
    by_student = defaultdict(list)
    for a in all_completed:
        by_student[a.student_id].append(a)

    student_summaries = []
    for sid, items in by_student.items():
        st = items[0].student
        scores = [x.overall_score or 0 for x in items]
        avg_s = round(sum(scores) / len(scores), 1)
        latest = items[0]
        student_summaries.append({
            'student_id': sid,
            'student_name': st.get_full_name() or st.username,
            'student_email': st.email,
            'assessments_count': len(items),
            'average_score': avg_s,
            'latest_score': round(latest.overall_score or 0, 1),
            'latest_level': latest.assessment_level,
            'latest_topic': latest.topic,
            'latest_assessment_id': latest.id,
            'last_assessed_at': latest.created_at,
            'needs_training': avg_s < 65,
        })

    student_summaries.sort(key=lambda x: x['average_score'], reverse=True)
    avg_score = round(sum((a.overall_score or 0) for a in all_completed) / len(all_completed), 1) if all_completed else 0.0
    needing_improvement = sum(1 for s in student_summaries if s['needs_training'])
    top_performers = student_summaries[:5]

    # Category-wise averages across all authorized assessments
    evals = [a.evaluation for a in all_completed if getattr(a, 'evaluation', None)]
    def _avg_attr(attr):
        vals = [getattr(e, attr) for e in evals if getattr(e, attr) is not None]
        return round(sum(vals) / len(vals), 1) if vals else None

    category_analytics = [
        {'category': 'Grammar Accuracy', 'average': _avg_attr('grammar_score')},
        {'category': 'Vocabulary', 'average': _avg_attr('vocabulary_score')},
        {'category': 'Pronunciation', 'average': _avg_attr('pronunciation_score')},
        {'category': 'Fluency', 'average': _avg_attr('fluency_score')},
        {'category': 'Delivery', 'average': _avg_attr('delivery_score')},
        {'category': 'Topic Relevance', 'average': _avg_attr('topic_relevance_score')},
        {'category': 'Content Quality', 'average': _avg_attr('content_quality_score')},
        {'category': 'Communication', 'average': _avg_attr('communication_score')},
    ]

    # Filtered, sorted, paginated table records
    search = (request.query_params.get('search') or '').strip().lower()
    level_filter = (request.query_params.get('level') or '').strip().lower()
    topic_filter = (request.query_params.get('topic') or '').strip().lower()
    sort_by = request.query_params.get('sort', '-created_at')

    filtered = list(all_completed)
    if search:
        filtered = [
            a for a in filtered
            if search in (a.student.get_full_name() or a.student.username).lower()
            or search in (a.student.email or '').lower()
            or search in (a.topic or '').lower()
        ]
    if level_filter:
        filtered = [a for a in filtered if (a.assessment_level or '').lower() == level_filter]
    if topic_filter:
        filtered = [a for a in filtered if topic_filter in (a.topic or '').lower()]

    if sort_by == 'score_desc':
        filtered.sort(key=lambda x: x.overall_score or 0, reverse=True)
    elif sort_by == 'score_asc':
        filtered.sort(key=lambda x: x.overall_score or 0)
    elif sort_by == 'oldest':
        filtered.sort(key=lambda x: x.created_at)

    total_filtered = len(filtered)
    page = max(1, int(request.query_params.get('page', 1) or 1))
    page_size = min(50, max(1, int(request.query_params.get('page_size', 10) or 10)))
    start = (page - 1) * page_size
    page_items = filtered[start:start + page_size]

    return Response({
        'kpis': {
            'total_students_assessed': len(unique_students),
            'total_assessments': len(all_completed),
            'average_speaking_score': avg_score,
            'students_requiring_improvement': needing_improvement,
            'highest_score': round(max((a.overall_score or 0) for a in all_completed), 1) if all_completed else 0.0,
        },
        'top_performers': top_performers,
        'student_comparisons': student_summaries[:12],
        'category_analytics': category_analytics,
        'recent_activity': SpeakingAssessmentSummarySerializer(all_completed[:6], many=True).data,
        'assessments': {
            'count': total_filtered,
            'page': page,
            'page_size': page_size,
            'results': SpeakingAssessmentSummarySerializer(page_items, many=True).data,
        },
    })
