"""
End-to-end automated tests for AI Voice-Based Communication and Speaking Assessment System.
"""
import json
from datetime import timedelta
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from exam_proctor_backend.apps.exams.models import Course, CourseEnrollment
from .models import SpeakingAssessment

User = get_user_model()


class SpeakingAssessmentE2ETests(TestCase):
    def setUp(self):
        self.instructor = User.objects.create_user(
            username='prof_comm', email='profcomm@test.com', password='Password123!', role='instructor'
        )
        self.other_instructor = User.objects.create_user(
            username='prof_other', email='profother@test.com', password='Password123!', role='instructor'
        )
        self.student_a = User.objects.create_user(
            username='alice_spk', email='alice@test.com', password='Password123!', role='student', first_name='Alice', last_name='Lee'
        )
        self.student_b = User.objects.create_user(
            username='bob_spk', email='bob@test.com', password='Password123!', role='student', first_name='Bob', last_name='Ray'
        )
        self.course = Course.objects.create(title='Python & AI Mastery', instructor=self.instructor)
        CourseEnrollment.objects.create(student=self.student_a, course=self.course)

        self.c_a = APIClient()
        self.c_a.force_authenticate(self.student_a)
        self.c_b = APIClient()
        self.c_b.force_authenticate(self.student_b)
        self.c_prof = APIClient()
        self.c_prof.force_authenticate(self.instructor)
        self.c_other = APIClient()
        self.c_other.force_authenticate(self.other_instructor)

    def test_full_speaking_assessment_workflow(self):
        # 1. Topics list includes all 12 suggested topics
        topics_res = self.c_a.get('/api/speaking/topics/')
        self.assertEqual(topics_res.status_code, 200)
        self.assertGreaterEqual(len(topics_res.data['topics']), 12)

        # 2. Adaptive follow-up questions
        fu = self.c_a.post('/api/speaking/follow-up/', {
            'topic': 'Artificial Intelligence',
            'difficulty_level': 'intermediate',
            'transcript': 'Artificial intelligence is very good for students and daily work.',
        }, format='json')
        self.assertEqual(fu.status_code, 200)
        self.assertGreaterEqual(len(fu.data['follow_up_questions']), 2)

        # 3. Missing consent rejected
        no_consent = self.c_a.post('/api/speaking/assessments/submit/', {
            'consent_given': 'false',
            'topic': 'Artificial Intelligence',
            'transcript': 'This is a valid transcript about artificial intelligence in daily life.',
        })
        self.assertEqual(no_consent.status_code, 400)

        # 4. Empty / too short response rejected
        short_res = self.c_a.post('/api/speaking/assessments/submit/', {
            'consent_given': 'true',
            'topic': 'Artificial Intelligence',
            'transcript': 'hello',
        })
        self.assertEqual(short_res.status_code, 400)

        # 5. Full submission WITHOUT word-level confidences -> Pronunciation MUST be Unavailable (never fabricated!)
        sample_transcript = (
            'I am agree that artificial intelligence is very good and very important for our future. '
            'For example, AI models help students learn faster because they give a example and instant feedback. '
            'However, there is many challenges like privacy and bias. Overall, we should use AI carefully '
            'and make good decisions with technology.'
        )
        audio = SimpleUploadedFile('test.webm', b'RIFF....fakewebmdata', content_type='audio/webm')
        sub = self.c_a.post('/api/speaking/assessments/submit/', {
            'consent_given': 'true',
            'topic': 'Artificial Intelligence',
            'difficulty_level': 'intermediate',
            'course_id': str(self.course.id),
            'transcript': sample_transcript,
            'duration_seconds': '38',
            'pause_count': '2',
            'total_silence_seconds': '3.5',
            'word_confidences': '[]',
            'submission_key': 'idem-key-001',
            'audio': audio,
        })
        self.assertEqual(sub.status_code, 201)
        aid = sub.data['id']
        ev = sub.data['evaluation']
        self.assertFalse(ev['pronunciation_available'])
        self.assertIsNone(ev['pronunciation_score'])
        self.assertEqual(ev['detailed_feedback']['active_weight_total'], 85)
        self.assertGreater(len(ev['grammar_corrections']), 0)
        self.assertGreater(len(ev['vocabulary_suggestions']), 0)
        self.assertGreater(len(ev['improvement_plan']), 0)

        # 6. Duplicate submission prevented via submission_key
        dup = self.c_a.post('/api/speaking/assessments/submit/', {
            'consent_given': 'true',
            'topic': 'Artificial Intelligence',
            'transcript': sample_transcript,
            'submission_key': 'idem-key-001',
        })
        self.assertEqual(dup.status_code, 200)
        self.assertEqual(dup.data['id'], aid)

        # 7. Submission WITH real word confidences -> Pronunciation scored honestly
        wc = [
            {'word': 'artificial', 'confidence': 0.94},
            {'word': 'intelligence', 'confidence': 0.68},
            {'word': 'technology', 'confidence': 0.91},
            {'word': 'communication', 'confidence': 0.72},
        ]
        sub2 = self.c_a.post('/api/speaking/assessments/submit/', {
            'consent_given': 'true',
            'topic': 'Communication Skills',
            'transcript': 'Clear communication skills are essential in every team because people understand ideas clearly and give helpful feedback.',
            'duration_seconds': '25',
            'word_confidences': json.dumps(wc),
            'submission_key': 'idem-key-002',
        })
        self.assertEqual(sub2.status_code, 201)
        self.assertTrue(sub2.data['evaluation']['pronunciation_available'])
        self.assertIsNotNone(sub2.data['evaluation']['pronunciation_score'])
        self.assertEqual(sub2.data['evaluation']['detailed_feedback']['active_weight_total'], 100)

        # 8. Strict RBAC: Student B cannot read Student A's report or audio recording
        self.assertEqual(self.c_b.get(f'/api/speaking/assessments/{aid}/').status_code, 403)
        self.assertEqual(self.c_b.get(f'/api/speaking/recordings/{aid}/').status_code, 403)
        self.assertEqual(self.c_b.delete(f'/api/speaking/assessments/{aid}/').status_code, 403)

        # Unrelated instructor CANNOT view Student A's records or analytics
        self.assertEqual(self.c_other.get(f'/api/speaking/assessments/{aid}/').status_code, 403)
        other_analytics = self.c_other.get('/api/speaking/faculty/analytics/')
        self.assertEqual(other_analytics.status_code, 200)
        self.assertEqual(other_analytics.data['kpis']['total_students_assessed'], 0)

        # Authorized instructor CAN view report, audio stream, and analytics
        self.assertEqual(self.c_prof.get(f'/api/speaking/assessments/{aid}/').status_code, 200)
        self.assertEqual(self.c_prof.get(f'/api/speaking/recordings/{aid}/').status_code, 200)
        prof_analytics = self.c_prof.get('/api/speaking/faculty/analytics/')
        self.assertEqual(prof_analytics.status_code, 200)
        self.assertEqual(prof_analytics.data['kpis']['total_students_assessed'], 1)
        self.assertEqual(prof_analytics.data['kpis']['total_assessments'], 2)

        # 9. Student history trend returns both completed assessments
        hist = self.c_a.get('/api/speaking/student/history/')
        self.assertEqual(hist.status_code, 200)
        self.assertEqual(hist.data['total_assessments'], 2)
        self.assertEqual(len(hist.data['trend']), 2)

        # 10. Student owner can securely delete their assessment & audio file
        del_res = self.c_a.delete(f'/api/speaking/assessments/{aid}/')
        self.assertEqual(del_res.status_code, 200)
        self.assertFalse(SpeakingAssessment.objects.filter(id=aid).exists())
