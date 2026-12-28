from django.urls import path
from .views import (
    assessment_detail,
    faculty_communication_analytics,
    generate_follow_ups,
    list_assessments,
    list_topics,
    stream_recording,
    student_history,
    submit_assessment,
)

urlpatterns = [
    path('topics/', list_topics, name='speaking-topics'),
    path('follow-up/', generate_follow_ups, name='speaking-follow-up'),
    path('assessments/', list_assessments, name='speaking-assessments'),
    path('assessments/submit/', submit_assessment, name='speaking-submit'),
    path('assessments/<int:assessment_id>/', assessment_detail, name='speaking-detail'),
    path('recordings/<int:assessment_id>/', stream_recording, name='speaking-recording'),
    path('student/history/', student_history, name='speaking-student-history'),
    path('faculty/analytics/', faculty_communication_analytics, name='speaking-faculty-analytics'),
]
