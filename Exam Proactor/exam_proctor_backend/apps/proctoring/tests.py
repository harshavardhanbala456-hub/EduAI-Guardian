"""
End-to-end automated tests for the AI-Powered Multi-Device Exam Proctoring System.
Runs in Django's isolated test database — preserves production/dev db.sqlite3 completely.
"""
import math
from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from datetime import timedelta
from rest_framework.test import APIClient

from exam_proctor_backend.apps.exams.models import Exam, ExamEnrollment
from .models import (
    CameraConnectionEvent,
    ExamSession,
    FaceVerificationRecord,
    MobilePairingToken,
    ProctoringPolicy,
    ProctoringViolation,
    RegisteredDevice,
    SecurityAuditLog,
    StudentFaceIdentity,
)

User = get_user_model()


def _make_norm_vec(seed: float, dim: int = 48):
    vec = [math.sin(seed * (i + 1)) + 1.5 for i in range(dim)]
    norm = math.sqrt(sum(v * v for v in vec))
    return [round(v / norm, 6) for v in vec]


def _make_different_vec(dim: int = 48):
    vec = [0.05 if i % 2 == 0 else 0.95 for i in range(dim)]
    norm = math.sqrt(sum(v * v for v in vec))
    return [round(v / norm, 6) for v in vec]


class MultiDeviceProctoringE2ETests(TestCase):
    def setUp(self):
        self.instructor = User.objects.create_user(
            username='prof_a', email='profa@test.com', password='Password123!', role='instructor'
        )
        self.other_instructor = User.objects.create_user(
            username='prof_b', email='profb@test.com', password='Password123!', role='instructor'
        )
        self.student = User.objects.create_user(
            username='stud_1', email='stud1@test.com', password='Password123!', role='student', first_name='Alice', last_name='Smith'
        )
        now = timezone.now()
        self.exam = Exam.objects.create(
            title='Algorithms Midterm',
            instructor=self.instructor,
            start_time=now - timedelta(hours=1),
            end_time=now + timedelta(hours=2),
            duration_minutes=60,
            status='published',
        )
        self.enrollment = ExamEnrollment.objects.create(exam=self.exam, student=self.student)
        self.client_student = APIClient()
        self.client_student.force_authenticate(self.student)

        self.client_prof = APIClient()
        self.client_prof.force_authenticate(self.instructor)

        self.client_other_prof = APIClient()
        self.client_other_prof.force_authenticate(self.other_instructor)

        self.client_anon = APIClient()

    def test_full_multidevice_proctoring_workflow(self):
        # 1. Register authorized laptop device & verify token hashing
        reg = self.client_student.post('/api/proctoring/devices/register/', {
            'device_name': 'Alice MacBook Pro',
            'platform': 'macOS',
            'browser_family': 'Chrome',
            'screen_signature': '1440x900@2x',
        }, format='json')
        self.assertEqual(reg.status_code, 201)
        raw_device_token = reg.data['device_token']
        dev_obj = RegisteredDevice.objects.get(id=reg.data['device']['id'])
        self.assertNotEqual(dev_obj.token_hash, raw_device_token)

        # 2. Verify unauthorized device rejection
        bad_verify = self.client_student.post('/api/proctoring/devices/verify/', {
            'device_token': 'forged-token-123',
            'enrollment_id': self.enrollment.id,
        }, format='json')
        self.assertEqual(bad_verify.status_code, 403)
        self.assertFalse(bad_verify.data['verified'])

        # 3. Verify legitimate device succeeds
        ok_verify = self.client_student.post('/api/proctoring/devices/verify/', {
            'device_token': raw_device_token,
            'enrollment_id': self.enrollment.id,
        }, format='json')
        self.assertEqual(ok_verify.status_code, 200)
        self.assertTrue(ok_verify.data['verified'])

        # 4. Start session bound to device
        sess_res = self.client_student.post('/api/proctoring/sessions/start_session/', {
            'enrollment_id': self.enrollment.id,
            'device_token': raw_device_token,
        }, format='json')
        self.assertIn(sess_res.status_code, (200, 201))
        session_id = sess_res.data['id']
        self.assertTrue(sess_res.data['device_verified'])

        # 5. Cannot activate monitoring before mandatory checks complete
        premature = self.client_student.post(f'/api/proctoring/sessions/{session_id}/activate_monitoring/')
        self.assertEqual(premature.status_code, 400)

        # 6. Explicit consent required & recorded
        consent_res = self.client_student.post(f'/api/proctoring/sessions/{session_id}/consent/', {
            'consent_granted': True,
        }, format='json')
        self.assertEqual(consent_res.status_code, 200)

        # 7. Laptop camera connected event
        cam_ev = self.client_student.post(f'/api/proctoring/sessions/{session_id}/camera_event/', {
            'camera_source': 'laptop',
            'event_type': 'connected',
            'details': 'Laptop webcam active.',
        }, format='json')
        self.assertEqual(cam_ev.status_code, 201)

        # 8. Face identity enrollment (encrypted descriptor) & verification
        ref_vec = _make_norm_vec(1.1)
        no_consent = self.client_student.post('/api/proctoring/face-identity/register/', {
            'consent_given': False,
            'descriptor': ref_vec,
        }, format='json')
        self.assertEqual(no_consent.status_code, 400)

        enroll_face = self.client_student.post('/api/proctoring/face-identity/register/', {
            'consent_given': True,
            'descriptor': ref_vec,
        }, format='json')
        self.assertEqual(enroll_face.status_code, 201)
        identity = StudentFaceIdentity.objects.get(student=self.student)
        self.assertNotIn(str(ref_vec[0]), identity.encrypted_descriptor)  # Confirm encrypted

        # Matching face passes
        fv_match = self.client_student.post(f'/api/proctoring/sessions/{session_id}/verify_face/', {
            'verification_phase': 'pre_exam',
            'descriptor': _make_norm_vec(1.1),
            'face_count': 1,
        }, format='json')
        self.assertEqual(fv_match.status_code, 200)
        self.assertTrue(fv_match.data['verified'])
        self.assertEqual(fv_match.data['result'], 'match')

        # Significantly different face flagged as mismatch (not match)
        fv_mismatch = self.client_student.post(f'/api/proctoring/sessions/{session_id}/verify_face/', {
            'verification_phase': 'periodic',
            'descriptor': _make_different_vec(),
            'face_count': 1,
        }, format='json')
        self.assertEqual(fv_mismatch.status_code, 200)
        self.assertFalse(fv_mismatch.data['verified'])
        self.assertEqual(fv_mismatch.data['result'], 'mismatch')

        # 9. Generate unique single-use QR pairing token
        qr_res = self.client_student.post(f'/api/proctoring/sessions/{session_id}/generate_qr/', {
            'origin': 'https://exam.example.edu',
        }, format='json')
        self.assertEqual(qr_res.status_code, 201)
        raw_qr_token = qr_res.data['token']
        self.assertIn(raw_qr_token, qr_res.data['pair_url'])

        # 10. Public mobile browser claims QR token atomically
        claim = self.client_anon.post('/api/proctoring/pairing/claim/', {
            'token': raw_qr_token,
            'device_info': {'platform': 'Android'},
        }, format='json')
        self.assertEqual(claim.status_code, 200)
        mobile_secret = claim.data['mobile_session_secret']

        # Replaying same single-use QR token MUST be rejected (409)
        replay = self.client_anon.post('/api/proctoring/pairing/claim/', {
            'token': raw_qr_token,
            'device_info': {'platform': 'iOS'},
        }, format='json')
        self.assertEqual(replay.status_code, 409)

        # 11. Mobile heartbeat & WebRTC signaling exchange
        hb = self.client_anon.post('/api/proctoring/pairing/heartbeat/', {
            'mobile_session_secret': mobile_secret,
            'camera_active': True,
            'transport_mode': 'webrtc',
        }, format='json')
        self.assertEqual(hb.status_code, 200)

        sig_offer = self.client_anon.post('/api/proctoring/pairing/signal/', {
            'mobile_session_secret': mobile_secret,
            'target_role': 'laptop',
            'signal_type': 'offer',
            'payload': {'type': 'offer', 'sdp': 'v=0...mock'},
        }, format='json')
        self.assertEqual(sig_offer.status_code, 201)

        laptop_signals = self.client_student.get(f'/api/proctoring/sessions/{session_id}/signals/')
        self.assertEqual(laptop_signals.status_code, 200)
        self.assertEqual(len(laptop_signals.data['messages']), 1)
        self.assertEqual(laptop_signals.data['messages'][0]['signal_type'], 'offer')

        # 12. All mandatory gates pass -> activate security monitoring!
        act_res = self.client_student.post(f'/api/proctoring/sessions/{session_id}/activate_monitoring/')
        self.assertEqual(act_res.status_code, 200)
        self.assertTrue(act_res.data['monitoring_active'])

        # 13. Laptop saves progress + reports multiple-person violation -> auto-pauses exam
        self.client_student.post(f'/api/proctoring/sessions/{session_id}/save_progress/', {
            'answers': {'1': '42'},
            'remaining_seconds': 2400,
            'current_question_index': 2,
        }, format='json')

        viol_res = self.client_student.post('/api/proctoring/violations/report_violation/', {
            'enrollment_id': self.enrollment.id,
            'violation_type': 'multiple_people',
            'camera_source': 'laptop',
            'severity': 'high',
            'description': 'Two people detected in camera view.',
        }, format='json')
        self.assertEqual(viol_res.status_code, 201)
        self.assertTrue(viol_res.data['security_action']['auto_paused'])

        # Uncertain detection does NOT escalate or accuse
        unc_res = self.client_student.post('/api/proctoring/violations/report_violation/', {
            'enrollment_id': self.enrollment.id,
            'violation_type': 'gaze_aversion',
            'camera_source': 'laptop',
            'severity': 'low',
            'is_uncertain': True,
            'description': 'Brief glance away.',
        }, format='json')
        self.assertEqual(unc_res.status_code, 201)
        self.assertTrue(unc_res.data['is_uncertain'])

        # 14. Faculty RBAC: unrelated instructor CANNOT view or control this exam
        other_ov = self.client_other_prof.get('/api/proctoring/faculty/overview/')
        self.assertEqual(other_ov.status_code, 200)
        self.assertEqual(len(other_ov.data['sessions']), 0)

        other_pause = self.client_other_prof.post(f'/api/proctoring/faculty/sessions/{session_id}/resume/')
        self.assertEqual(other_pause.status_code, 403)

        # Assigned faculty sees session, analytics, and can resume/re-verify/review
        ov = self.client_prof.get('/api/proctoring/faculty/overview/')
        self.assertEqual(ov.status_code, 200)
        self.assertEqual(ov.data['analytics']['total_monitored_students'], 1)
        self.assertEqual(ov.data['analytics']['students_requiring_review'], 1)

        resumed = self.client_prof.post(f'/api/proctoring/faculty/sessions/{session_id}/resume/', {
            'remarks': 'Verified student is alone after room check.',
        }, format='json')
        self.assertEqual(resumed.status_code, 200)
        self.assertFalse(resumed.data['is_paused'])

        reverify = self.client_prof.post(f'/api/proctoring/faculty/sessions/{session_id}/request_reverification/', {
            'reason': 'Please look straight at camera.',
        }, format='json')
        self.assertEqual(reverify.status_code, 200)

        # Dismiss the violation & clear session -> status becomes Verified
        v_id = viol_res.data['id']
        rev_v = self.client_prof.post(f'/api/proctoring/violations/{v_id}/review/', {
            'decision': 'dismissed',
            'reviewer_notes': 'False positive - background poster.',
        }, format='json')
        self.assertEqual(rev_v.status_code, 200)

        rev_s = self.client_prof.post(f'/api/proctoring/faculty/sessions/{session_id}/review/', {
            'faculty_review_status': 'cleared',
            'faculty_remarks': 'Session reviewed and verified clean.',
        }, format='json')
        self.assertEqual(rev_s.status_code, 200)

        # 15. End session & generate full Examination Security Report
        end_res = self.client_student.post(f'/api/proctoring/sessions/{session_id}/end_session/')
        self.assertEqual(end_res.status_code, 200)

        report = self.client_student.get(f'/api/proctoring/sessions/{session_id}/security_report/')
        self.assertEqual(report.status_code, 200)
        self.assertEqual(report.data['final_security_status'], 'verified')
        self.assertTrue(report.data['initial_face_verification']['verified'])
        self.assertTrue(report.data['device_verification']['verified'])
        self.assertGreaterEqual(len(report.data['laptop_camera_history']), 1)
        self.assertGreaterEqual(len(report.data['mobile_camera_history']), 1)
        self.assertIn('disclaimer', report.data)

        # 16. Verify audit logs recorded
        self.assertGreater(SecurityAuditLog.objects.count(), 5)

        # 17. Student can delete biometric face identity
        del_res = self.client_student.delete('/api/proctoring/face-identity/delete/')
        self.assertEqual(del_res.status_code, 200)
        self.assertFalse(StudentFaceIdentity.objects.filter(student=self.student).exists())
