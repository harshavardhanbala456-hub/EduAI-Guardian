/**
 * API Service for Django Backend Communication
 * Handles JWT authentication, exams, courses, questions, and proctoring.
 */

export const API_BASE = (
  (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_API_BASE) ||
  '/api'
).replace(/\/$/, '');

export const API_ORIGIN = /^https?:\/\//i.test(API_BASE)
  ? API_BASE.replace(/\/api$/i, '')
  : '';

/**
 * Resolve backend-relative paths (/api/..., /media/...) against the configured
 * API origin when the frontend is deployed separately from the backend (e.g. Vercel).
 */
export function resolveApiUrl(path?: string | null): string {
  if (!path) return '';
  if (/^(https?:|data:|blob:)/i.test(path)) return path;
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return API_ORIGIN ? `${API_ORIGIN}${normalized}` : normalized;
}

export { getToken as getAccessToken };

// ─── Token Management ──────────────────────────────────────────────
function getToken(): string | null {
  return localStorage.getItem('access_token');
}

function getRefreshToken(): string | null {
  return localStorage.getItem('refresh_token');
}

function setTokens(access: string, refresh: string): void {
  localStorage.setItem('access_token', access);
  localStorage.setItem('refresh_token', refresh);
}

function clearTokens(): void {
  localStorage.removeItem('access_token');
  localStorage.removeItem('refresh_token');
  localStorage.removeItem('user_data');
  // Clear cached per-session reference photos so one student's face never lingers on logout
  try {
    Object.keys(localStorage).forEach((k) => {
      if (k.startsWith('proctoring_reference_photo_')) {
        localStorage.removeItem(k);
      }
    });
  } catch {
    // ignore storage errors
  }
}

function setUserData(user: any): void {
  localStorage.setItem('user_data', JSON.stringify(user));
}

function getUserData(): any | null {
  const data = localStorage.getItem('user_data');
  return data ? JSON.parse(data) : null;
}

// ─── HTTP Helper ────────────────────────────────────────────────────
async function apiRequest(
  endpoint: string,
  options: RequestInit = {},
  requireAuth = true
): Promise<any> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> || {}),
  };

  if (requireAuth) {
    const token = getToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
  }

  const url = endpoint.startsWith('http') ? endpoint : `${API_BASE}${endpoint}`;

  const isFormData = options.body instanceof FormData;
  const finalHeaders: Record<string, string> = { ...headers };
  if (isFormData) {
    delete finalHeaders['Content-Type'];
  }

  const response = await fetch(url, { ...options, headers: finalHeaders });

  // If 401, try to refresh token
  if (response.status === 401 && requireAuth) {
    const refreshed = await refreshAccessToken();
    if (refreshed) {
      const retryHeaders: Record<string, string> = { ...finalHeaders, Authorization: `Bearer ${getToken()}` };
      const retryResponse = await fetch(url, { ...options, headers: retryHeaders });
      if (!retryResponse.ok) {
        const error = await retryResponse.json().catch(() => ({ detail: 'Request failed' }));
        throw new Error(error.detail || error.error || JSON.stringify(error));
      }
      return retryResponse.json().catch(() => null);
    } else {
      clearTokens();
      throw new Error('Session expired. Please login again.');
    }
  }

  if (!response.ok) {
    const error = await response.json().catch(() => ({ detail: `HTTP ${response.status}` }));
    throw new Error(error.detail || error.error || JSON.stringify(error));
  }

  return response.json().catch(() => null);
}

let refreshPromise: Promise<boolean> | null = null;

async function refreshAccessToken(): Promise<boolean> {
  if (refreshPromise) {
    return refreshPromise;
  }

  refreshPromise = (async () => {
    const refresh = getRefreshToken();
    if (!refresh) return false;

    try {
      const response = await fetch(`${API_BASE}/auth/token/refresh/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh }),
      });

      if (!response.ok) return false;

      const data = await response.json();
      localStorage.setItem('access_token', data.access);
      if (data.refresh) {
        localStorage.setItem('refresh_token', data.refresh);
      }
      return true;
    } catch {
      return false;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

// ─── AUTH API ──────────────────────────────────────────────────────
export const authAPI = {
  async login(username: string, password: string): Promise<{ user: any; tokens: { access: string; refresh: string } }> {
    const tokenResponse = await fetch(`${API_BASE}/auth/token/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });

    if (!tokenResponse.ok) {
      const err = await tokenResponse.json().catch(() => ({}));
      throw new Error(err.detail || 'Invalid credentials. Please check your username and password.');
    }

    const tokens = await tokenResponse.json();
    setTokens(tokens.access, tokens.refresh);

    const userResponse = await fetch(`${API_BASE}/users/profile/`, {
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${tokens.access}`,
      },
    });

    let user: any = { username, role: 'student' };
    if (userResponse.ok) {
      user = await userResponse.json();
    }

    setUserData(user);
    return { user, tokens };
  },

  async register(data: {
    username: string; email: string; password: string;
    password_confirm: string; role?: string; first_name?: string;
    last_name?: string; department?: string; institution?: string;
  }): Promise<any> {
    return apiRequest('/users/', {
      method: 'POST',
      body: JSON.stringify(data),
    }, false);
  },

  async getProfile(): Promise<any> {
    return apiRequest('/users/profile/');
  },

  logout(): void {
    clearTokens();
  },

  isLoggedIn(): boolean {
    return !!getToken();
  },

  getUser(): any | null {
    return getUserData();
  },
};

// ─── USERS API ─────────────────────────────────────────────────────
export const usersAPI = {
  /** Get all students — faculty/admin only */
  async getStudents(): Promise<any[]> {
    return apiRequest('/users/students/');
  },

  /** Add a new student record — admin only */
  async addStudent(data: any): Promise<any> {
    return apiRequest('/users/', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  /** Update an existing student record — admin only */
  async updateStudent(id: string | number, data: any): Promise<any> {
    return apiRequest(`/users/${id}/`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },

  /** Delete a student record — admin only */
  async deleteStudent(id: string | number): Promise<any> {
    return apiRequest(`/users/${id}/`, {
      method: 'DELETE',
    });
  },

  /** Reset a student's password — faculty/admin only */
  async resetPassword(id: string | number, password: string): Promise<any> {
    return apiRequest(`/users/${id}/reset_password/`, {
      method: 'POST',
      body: JSON.stringify({ password }),
    });
  },
};

// ─── COURSES API ───────────────────────────────────────────────────
export const coursesAPI = {
  /** List all available courses. */
  async listCourses(): Promise<any> {
    return apiRequest('/exams/courses/');
  },

  /** Get courses the current student is enrolled in (with progress). */
  async myCourses(): Promise<any> {
    return apiRequest('/exams/courses/my_courses/');
  },

  /** Enroll in a course. */
  async enroll(courseId: number | string): Promise<any> {
    return apiRequest(`/exams/courses/${courseId}/enroll/`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  /** Get single course. */
  async getCourse(id: number | string): Promise<any> {
    return apiRequest(`/exams/courses/${id}/`);
  },

  /** Create a course (instructor only). */
  async createCourse(data: any): Promise<any> {
    return apiRequest('/exams/courses/', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  /** Trigger smart course generation queue pipeline */
  async generateCourse(data: any): Promise<any> {
    return apiRequest('/exams/courses/generate/', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  /** Poll course generation progress status */
  async checkGenerationStatus(taskId: string): Promise<any> {
    return apiRequest(`/exams/courses/generation-status/${taskId}/`);
  },

  /** Retry failed generation task steps */
  async retryGeneration(taskId: string): Promise<any> {
    return apiRequest(`/exams/courses/generate/retry/${taskId}/`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  /** Retrieve currently running background generation task */
  async getPendingTasks(): Promise<any> {
    return apiRequest('/exams/courses/pending-tasks/');
  },

  /** Verify integrity and relationship mappings of a generated course */
  async verifyCourse(courseId: number | string): Promise<any> {
    return apiRequest(`/exams/courses/verify/${courseId}`);
  },

  /** Delete a course. */
  async deleteCourse(courseId: number | string): Promise<any> {
    return apiRequest(`/exams/courses/${courseId}/`, {
      method: 'DELETE',
    });
  },

  /** Fetch individual module details. */
  async getModule(moduleId: number | string): Promise<any> {
    return apiRequest(`/module/${moduleId}`);
  },

  /** Update video learning progress. */
  async updateVideoProgress(moduleId: number | string, watchTimeSeconds: number, isCompleted: boolean): Promise<any> {
    return apiRequest(`/module/${moduleId}/progress`, {
      method: 'POST',
      body: JSON.stringify({
        watch_time_seconds: watchTimeSeconds,
        is_completed: isCompleted
      })
    });
  },

  /** Send chat question to AI Coach. */
  async chatWithCoach(moduleId: number | string, message: string): Promise<any> {
    return apiRequest(`/module/${moduleId}/chat`, {
      method: 'POST',
      body: JSON.stringify({ message })
    });
  },

  /** Fetch quiz for module. */
  async getModuleQuiz(moduleId: number | string): Promise<any> {
    return apiRequest(`/module/${moduleId}/quiz`);
  },

  /** Record quiz score and attempts. */
  async submitQuiz(quizId: number | string, scorePercentage: number, isPassed: boolean): Promise<any> {
    return apiRequest('/quiz/submit', {
      method: 'POST',
      body: JSON.stringify({
        quiz_id: quizId,
        score_percentage: scorePercentage,
        is_passed: isPassed
      })
    });
  },

  /** Fetch coding challenge for module. */
  async getModuleChallenge(moduleId: number | string): Promise<any> {
    return apiRequest(`/module/${moduleId}/challenge`);
  },

  /** Save challenge submissions. */
  async submitChallenge(challengeId: number | string, submittedCode: string, isPassed: boolean, feedback: string): Promise<any> {
    return apiRequest('/challenge/submit', {
      method: 'POST',
      body: JSON.stringify({
        challenge_id: challengeId,
        submitted_code: submittedCode,
        is_passed: isPassed,
        feedback: feedback
      })
    });
  },

  /** Get resume route for a course — computes exact next pending activity. */
  async getCourseResume(courseId: number | string): Promise<any> {
    return apiRequest(`/exams/courses/${courseId}/resume/`);
  },
};

// ─── EXAMS API ──────────────────────────────────────────────────────
export const examsAPI = {
  async listExams(): Promise<any> {
    return apiRequest('/exams/exams/');
  },

  async getExam(id: number | string): Promise<any> {
    return apiRequest(`/exams/exams/${id}/`);
  },

  async checkStatus(examId: string | number): Promise<any> {
    return apiRequest(`/exams/exams/${examId}/check_status/`);
  },

  async createExam(examData: any): Promise<any> {
    return apiRequest('/exams/exams/', {
      method: 'POST',
      body: JSON.stringify(examData),
    });
  },

  async updateExam(id: number | string, data: any): Promise<any> {
    return apiRequest(`/exams/exams/${id}/`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },

  async createFromScratch(examData: any): Promise<any> {
    return apiRequest('/exams/exams/create_from_scratch/', {
      method: 'POST',
      body: JSON.stringify(examData),
    });
  },

  async generateAIContent(data: {
    youtube_url: string;
    difficulty: string;
    count: number;
    include_coding: boolean;
  }): Promise<any> {
    return apiRequest('/exams/exams/generate_ai_content/', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async enrollInExam(examId: number | string): Promise<any> {
    return apiRequest(`/exams/exams/${examId}/enroll/`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  async startExam(examId: number | string): Promise<any> {
    return apiRequest(`/exams/exams/${examId}/start/`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  async submitExam(examId: number | string, answers: any = {}, timeTakenSeconds: number = 0, isAutoSubmit: boolean = false): Promise<any> {
    return apiRequest(`/exams/exams/${examId}/submit/`, {
      method: 'POST',
      body: JSON.stringify({
        answers,
        time_taken_seconds: timeTakenSeconds,
        is_auto_submit: isAutoSubmit
      }),
    });
  },

  async getMyExams(): Promise<any> {
    return apiRequest('/exams/exams/my_exams/');
  },

  /** Dashboard stats for both student and faculty. */
  async getDashboardStats(): Promise<any> {
    return apiRequest('/exams/exams/dashboard_stats/');
  },

  /** Detailed examination-centric analytics for students. */
  async getDetailedAnalytics(): Promise<any> {
    return apiRequest('/exams/exams/student_detailed_analytics/');
  },

  /** Faculty-specific analytics — overview of all students and exams. */
  async getFacultyAnalytics(): Promise<any> {
    return apiRequest('/exams/analytics/faculty/');
  },

  /** Get detailed results for a specific exam — faculty/admin only. */
  async getExamResultsDetail(examId: string | number): Promise<any> {
    return apiRequest(`/exams/exams/${examId}/results_detail/`);
  },

  /** Block a student from an exam — faculty/admin only. */
  async blockStudent(examId: string | number, studentId: string | number): Promise<any> {
    return apiRequest(`/exams/exams/${examId}/block_enrollment/`, {
      method: 'POST',
      body: JSON.stringify({ student_id: studentId }),
    });
  },

  /** Unblock a student from an exam — faculty/admin only. */
  async unblockStudent(examId: string | number, studentId: string | number): Promise<any> {
    return apiRequest(`/exams/exams/${examId}/unblock_enrollment/`, {
      method: 'POST',
      body: JSON.stringify({ student_id: studentId }),
    });
  },
};

// ─── QUESTIONS API ──────────────────────────────────────────────────
export const questionsAPI = {
  async getExamQuestions(examId: number | string): Promise<any> {
    return apiRequest(`/questions/questions/?exam_id=${examId}`);
  },

  async createQuestion(data: any): Promise<any> {
    return apiRequest('/questions/questions/', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async getMCQDetail(questionId: number | string): Promise<any> {
    return apiRequest(`/questions/questions/${questionId}/detail_view/`);
  },
};

// ─── SUBMISSIONS API ────────────────────────────────────────────────
export const submissionsAPI = {
  async submitMCQAnswer(enrollmentId: number, questionId: number, optionId: number): Promise<any> {
    return apiRequest('/submissions/mcq/submit_answer/', {
      method: 'POST',
      body: JSON.stringify({
        enrollment_id: enrollmentId,
        question_id: questionId,
        option_id: optionId,
      }),
    });
  },

  async submitCode(enrollmentId: number, questionId: number, code: string): Promise<any> {
    return apiRequest('/submissions/coding/submit_code/', {
      method: 'POST',
      body: JSON.stringify({
        enrollment_id: enrollmentId,
        question_id: questionId,
        code,
      }),
    });
  },

  async executeCode(language: string, code: string, testCases: any[]): Promise<any> {
    return apiRequest('/submissions/coding/execute_code/', {
      method: 'POST',
      body: JSON.stringify({
        language,
        code,
        test_cases: testCases,
      }),
    });
  },
};

// ─── PROCTORING API ─────────────────────────────────────────────────
export const proctoringAPI = {
  async startSession(enrollmentId: number, deviceInfo?: any, deviceToken?: string | null): Promise<any> {
    return apiRequest('/proctoring/sessions/start_session/', {
      method: 'POST',
      body: JSON.stringify({
        enrollment_id: enrollmentId,
        device_info: deviceInfo || {},
        device_token: deviceToken || undefined,
      }),
    });
  },

  async endSession(sessionId: number): Promise<any> {
    return apiRequest(`/proctoring/sessions/${sessionId}/end_session/`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  async recordConsent(sessionId: number, consentGranted: boolean): Promise<any> {
    return apiRequest(`/proctoring/sessions/${sessionId}/consent/`, {
      method: 'POST',
      body: JSON.stringify({ consent_granted: consentGranted }),
    });
  },

  async verifyFace(sessionId: number, payload: {
    verification_phase: 'pre_exam' | 'periodic' | 'reverification';
    descriptor?: number[] | null;
    face_count: number;
    snapshot?: string | null;
    current_image?: string | null;
  }): Promise<any> {
    return apiRequest(`/proctoring/sessions/${sessionId}/verify_face/`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async generateQR(
    sessionId: number,
    origin?: string,
    connectionMode: 'auto' | 'tunnel' | 'lan' = 'auto'
  ): Promise<any> {
    return apiRequest(`/proctoring/sessions/${sessionId}/generate_qr/`, {
      method: 'POST',
      body: JSON.stringify({
        origin: origin || window.location.origin,
        connection_mode: connectionMode,
      }),
    });
  },

  async getCloudHealth(refresh: boolean = false): Promise<any> {
    return apiRequest(`/proctoring/cloud-health/${refresh ? '?refresh=1' : ''}`, { method: 'GET' }, false);
  },

  async analyzeFrame(sessionId: number, payload: {
    current_image: string;
    verify_identity?: boolean;
    push_preview?: boolean;
  }): Promise<any> {
    return apiRequest(`/proctoring/sessions/${sessionId}/analyze_frame/`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getVerificationStatus(sessionId: number): Promise<any> {
    return apiRequest(`/proctoring/sessions/${sessionId}/verification_status/`);
  },
  async getMobileFrame(sessionId: number, sinceSeq: number = 0): Promise<{
    changed: boolean;
    seq: number;
    frame?: string | null;
    age_seconds?: number;
    live_mobile_alert?: any;
    mobile_telemetry?: any;
    laptop_telemetry?: any;
    lan_ip?: string;
    lan_url?: string;
    is_paused?: boolean;
    pause_reason?: string;
    warning_count?: number;
    terminated?: boolean;
    recheck_status?: string;
    mobile_camera_connected?: boolean;
  }> {
    return apiRequest(`/proctoring/sessions/${sessionId}/mobile_frame/?since=${sinceSeq}`);
  },

  async activateMonitoring(sessionId: number): Promise<any> {
    return apiRequest(`/proctoring/sessions/${sessionId}/activate_monitoring/`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  async logCameraEvent(sessionId: number, data: {
    camera_source: 'laptop' | 'mobile';
    event_type: 'connected' | 'disconnected' | 'reconnected' | 'permission_denied' | 'error' | 'paused';
    details?: string;
    metadata?: any;
  }): Promise<any> {
    return apiRequest(`/proctoring/sessions/${sessionId}/camera_event/`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async heartbeat(sessionId: number, data: {
    remaining_seconds?: number;
    current_question_index?: number;
    total_questions?: number;
    answers?: Record<string, string>;
    laptop_camera_connected?: boolean;
    mobile_transport_mode?: 'webrtc' | 'relay' | 'none';
    preview_frame?: string | null;
    include_mobile_frame?: boolean;
  }): Promise<any> {
    return apiRequest(`/proctoring/sessions/${sessionId}/heartbeat/`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async saveProgress(sessionId: number, answers: Record<string, string>, remainingSeconds: number, currentQuestionIndex: number): Promise<any> {
    return apiRequest(`/proctoring/sessions/${sessionId}/save_progress/`, {
      method: 'POST',
      body: JSON.stringify({
        answers,
        remaining_seconds: remainingSeconds,
        current_question_index: currentQuestionIndex,
      }),
    });
  },

  async sendSignal(sessionId: number, targetRole: 'laptop' | 'mobile' | 'faculty', signalType: string, payload: any): Promise<any> {
    return apiRequest(`/proctoring/sessions/${sessionId}/signal/`, {
      method: 'POST',
      body: JSON.stringify({ target_role: targetRole, signal_type: signalType, payload }),
    });
  },

  async pollSignals(sessionId: number): Promise<{ messages: any[] }> {
    return apiRequest(`/proctoring/sessions/${sessionId}/signals/`);
  },

  async getLiveFrames(sessionId: number): Promise<any> {
    return apiRequest(`/proctoring/sessions/${sessionId}/live_frames/`);
  },

  async getSecurityReport(sessionId: number): Promise<any> {
    return apiRequest(`/proctoring/sessions/${sessionId}/security_report/`);
  },

  async getSessionDetail(sessionId: number): Promise<any> {
    return apiRequest(`/proctoring/sessions/${sessionId}/`);
  },

  async reportViolation(data: {
    enrollment_id: number;
    violation_type: string;
    description?: string;
    severity?: string;
    camera_source?: 'laptop' | 'mobile' | 'system';
    confidence?: number;
    is_uncertain?: boolean;
    snapshot?: string;
    detections?: any;
  }): Promise<any> {
    const formData = new FormData();
    formData.append('enrollment_id', data.enrollment_id.toString());
    formData.append('violation_type', data.violation_type);
    if (data.description) formData.append('description', data.description);
    if (data.severity) formData.append('severity', data.severity);
    if (data.camera_source) formData.append('camera_source', data.camera_source);
    if (data.confidence !== undefined) formData.append('confidence', String(data.confidence));
    if (data.is_uncertain !== undefined) formData.append('is_uncertain', String(data.is_uncertain));
    if (data.detections) formData.append('detections', JSON.stringify(data.detections));

    if (data.snapshot && data.snapshot.startsWith('data:')) {
      const res = await fetch(data.snapshot);
      const blob = await res.blob();
      formData.append('evidence_screenshot', blob, 'violation.jpg');
    }

    return apiRequest('/proctoring/violations/report_violation/', {
      method: 'POST',
      body: formData,
    });
  },

  async reviewViolation(violationId: number, decision: string, reviewerNotes: string): Promise<any> {
    return apiRequest(`/proctoring/violations/${violationId}/review/`, {
      method: 'POST',
      body: JSON.stringify({ decision, reviewer_notes: reviewerNotes }),
    });
  },

  async clearViolations(enrollmentId: number): Promise<any> {
    return apiRequest('/proctoring/violations/clear_violations/', {
      method: 'POST',
      body: JSON.stringify({ enrollment_id: enrollmentId }),
    });
  },

  async logActivity(sessionId: number, activityType: string, description?: string): Promise<any> {
    return apiRequest('/proctoring/activities/log_activity/', {
      method: 'POST',
      body: JSON.stringify({
        session_id: sessionId,
        activity_type: activityType,
        description: description || '',
      }),
    });
  },

  async uploadIDCard(enrollmentId: number, base64Image: string): Promise<any> {
    return apiRequest('/proctoring/sessions/upload_id_card/', {
      method: 'POST',
      body: JSON.stringify({
        enrollment_id: enrollmentId,
        image: base64Image,
      }),
    });
  },

  // Devices
  async listDevices(): Promise<any> {
    return apiRequest('/proctoring/devices/');
  },
  async registerDevice(data: {
    device_name: string;
    platform?: string;
    browser_family?: string;
    screen_signature?: string;
    replace_existing?: boolean;
  }): Promise<any> {
    return apiRequest('/proctoring/devices/register/', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
  async verifyDevice(deviceToken: string | null, enrollmentId?: number | string): Promise<any> {
    return apiRequest('/proctoring/devices/verify/', {
      method: 'POST',
      body: JSON.stringify({ device_token: deviceToken || '', enrollment_id: enrollmentId }),
    });
  },
  async revokeDevice(deviceId: number): Promise<any> {
    return apiRequest(`/proctoring/devices/${deviceId}/revoke/`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  // Face Identity
  async getFaceIdentityStatus(): Promise<any> {
    return apiRequest('/proctoring/face-identity/status/');
  },
  async registerFaceIdentity(data: {
    consent_given: boolean;
    descriptor: number[];
    reference_image?: string | null;
  }): Promise<any> {
    return apiRequest('/proctoring/face-identity/register/', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
  async deleteFaceIdentity(): Promise<any> {
    return apiRequest('/proctoring/face-identity/delete/', { method: 'DELETE' });
  },

  // Policies
  async getPolicy(examId?: number | string): Promise<any> {
    return apiRequest(`/proctoring/policies/${examId ? `?exam_id=${examId}` : ''}`);
  },
  async savePolicy(policy: any): Promise<any> {
    return apiRequest('/proctoring/policies/', {
      method: 'POST',
      body: JSON.stringify(policy),
    });
  },

  // Faculty AI Exam Proctoring Command Center
  async getFacultyOverview(examId?: number | string): Promise<any> {
    return apiRequest(`/proctoring/faculty/overview/${examId ? `?exam_id=${examId}` : ''}`);
  },
  async pauseSession(sessionId: number, reason: string): Promise<any> {
    return apiRequest(`/proctoring/faculty/sessions/${sessionId}/pause/`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },
  async resumeSession(sessionId: number, remarks?: string): Promise<any> {
    return apiRequest(`/proctoring/faculty/sessions/${sessionId}/resume/`, {
      method: 'POST',
      body: JSON.stringify({ remarks: remarks || '' }),
    });
  },
  async terminateSession(sessionId: number, reason: string, reviewStatus?: string): Promise<any> {
    return apiRequest(`/proctoring/faculty/sessions/${sessionId}/terminate/`, {
      method: 'POST',
      body: JSON.stringify({ reason, review_status: reviewStatus || 'flagged' }),
    });
  },
  async requestRecheck(sessionId: number, reason?: string): Promise<any> {
    return apiRequest(`/proctoring/sessions/${sessionId}/request_recheck/`, {
      method: 'POST',
      body: JSON.stringify({ reason: reason || '' }),
    });
  },
  async approveRecheck(sessionId: number, remarks?: string, forgiveLatest: boolean = true): Promise<any> {
    return apiRequest(`/proctoring/faculty/sessions/${sessionId}/approve_recheck/`, {
      method: 'POST',
      body: JSON.stringify({ remarks: remarks || '', forgive_latest: forgiveLatest }),
    });
  },
  async rejectRecheck(sessionId: number, remarks?: string): Promise<any> {
    return apiRequest(`/proctoring/faculty/sessions/${sessionId}/reject_recheck/`, {
      method: 'POST',
      body: JSON.stringify({ remarks: remarks || '' }),
    });
  },
  async requestReverification(sessionId: number, reason?: string): Promise<any> {
    return apiRequest(`/proctoring/faculty/sessions/${sessionId}/request_reverification/`, {
      method: 'POST',
      body: JSON.stringify({ reason: reason || '' }),
    });
  },
  async reviewSession(sessionId: number, facultyReviewStatus: string, facultyRemarks: string): Promise<any> {
    return apiRequest(`/proctoring/faculty/sessions/${sessionId}/review/`, {
      method: 'POST',
      body: JSON.stringify({
        faculty_review_status: facultyReviewStatus,
        faculty_remarks: facultyRemarks,
      }),
    });
  },

  // Audit & Retention
  async getAuditLogs(): Promise<any[]> {
    return apiRequest('/proctoring/audit-logs/');
  },
  async runRetentionCleanup(retentionDays?: number): Promise<any> {
    return apiRequest('/proctoring/retention/cleanup/', {
      method: 'POST',
      body: JSON.stringify({ retention_days: retentionDays }),
    });
  },

  /** Fetch protected evidence image as an authenticated object URL. */
  async fetchEvidenceObjectUrl(violationId: number): Promise<string | null> {
    const token = getToken();
    const res = await fetch(`${API_BASE}/proctoring/evidence/${violationId}/`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },
};

// ─── PUBLIC MOBILE CAMERA PAIRING API (Token-Authenticated) ─────────
export const mobilePairingAPI = {
  async claim(token: string, deviceInfo: any): Promise<any> {
    return apiRequest('/proctoring/pairing/claim/', {
      method: 'POST',
      body: JSON.stringify({ token, device_info: deviceInfo }),
    }, false);
  },
  async reconnect(mobileSecret: string): Promise<any> {
    return apiRequest('/proctoring/pairing/reconnect/', {
      method: 'POST',
      body: JSON.stringify({ mobile_session_secret: mobileSecret }),
    }, false);
  },
  async heartbeat(data: {
    mobile_session_secret: string;
    camera_active: boolean;
    transport_mode?: 'webrtc' | 'relay' | 'none';
    frame?: string | null;
  }): Promise<any> {
    return apiRequest('/proctoring/pairing/heartbeat/', {
      method: 'POST',
      body: JSON.stringify(data),
    }, false);
  },
  async pushFrame(mobileSecret: string, frame: string): Promise<{ ok: boolean; seq?: number }> {
    return apiRequest('/proctoring/pairing/frame/', {
      method: 'POST',
      body: JSON.stringify({ mobile_session_secret: mobileSecret, frame }),
    }, false);
  },
  async analyzeFrame(data: {
    mobile_session_secret: string;
    current_image: string;
    verify_identity?: boolean;
    push_preview?: boolean;
  }): Promise<any> {
    return apiRequest('/proctoring/pairing/analyze-frame/', {
      method: 'POST',
      body: JSON.stringify(data),
    }, false);
  },
  async sendSignal(mobileSecret: string, targetRole: 'laptop' | 'faculty', signalType: string, payload: any): Promise<any> {
    return apiRequest('/proctoring/pairing/signal/', {
      method: 'POST',
      body: JSON.stringify({
        mobile_session_secret: mobileSecret,
        target_role: targetRole,
        signal_type: signalType,
        payload,
      }),
    }, false);
  },
  async pollSignals(mobileSecret: string): Promise<{ messages: any[] }> {
    return apiRequest(`/proctoring/pairing/signals/?mobile_session_secret=${encodeURIComponent(mobileSecret)}`, {
      method: 'GET',
    }, false);
  },
  async reportEvent(data: {
    mobile_session_secret: string;
    event_type:
      | 'disconnected'
      | 'permission_denied'
      | 'error'
      | 'multiple_people'
      | 'multiple_face'
      | 'identity_mismatch'
      | 'suspicious_environment'
      | 'phone_detected'
      | 'mobile_phone'
      | 'forbidden_item'
      | 'gadget_detected';
    details?: string;
    severity?: 'low' | 'medium' | 'high';
    confidence?: number;
    is_uncertain?: boolean;
    snapshot?: string | null;
    detections?: any;
  }): Promise<any> {
    return apiRequest('/proctoring/pairing/event/', {
      method: 'POST',
      body: JSON.stringify(data),
    }, false);
  },
  async verifyFace(data: {
    mobile_session_secret: string;
    descriptor: number[] | null;
    face_count: number;
    snapshot?: string | null;
  }): Promise<any> {
    return apiRequest('/proctoring/pairing/verify-face/', {
      method: 'POST',
      body: JSON.stringify(data),
    }, false);
  },
};

// ─── AI SPEAKING ASSESSMENT API ─────────────────────────────────────
export const speakingAPI = {
  async getTopics(): Promise<{ topics: any[] }> {
    return apiRequest('/speaking/topics/');
  },

  async generateFollowUps(topic: string, difficultyLevel: string, transcript: string = ''): Promise<{
    topic: string;
    task_prompt: string;
    follow_up_questions: string[];
  }> {
    return apiRequest('/speaking/follow-up/', {
      method: 'POST',
      body: JSON.stringify({
        topic,
        difficulty_level: difficultyLevel,
        transcript,
      }),
    });
  },

  async submitAssessment(formData: FormData): Promise<any> {
    return apiRequest('/speaking/assessments/submit/', {
      method: 'POST',
      body: formData,
    });
  },

  async listAssessments(params: Record<string, string | number | undefined> = {}): Promise<any> {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest(`/speaking/assessments/${suffix}`);
  },

  async getAssessment(id: number): Promise<any> {
    return apiRequest(`/speaking/assessments/${id}/`);
  },

  async deleteAssessment(id: number): Promise<any> {
    return apiRequest(`/speaking/assessments/${id}/`, {
      method: 'DELETE',
    });
  },

  async getStudentHistory(courseId?: number | string): Promise<any> {
    const qs = courseId ? `?course_id=${encodeURIComponent(String(courseId))}` : '';
    return apiRequest(`/speaking/student/history/${qs}`);
  },

  async getFacultyAnalytics(params: Record<string, string | number | undefined> = {}): Promise<any> {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest(`/speaking/faculty/analytics/${suffix}`);
  },

  async fetchRecordingObjectUrl(assessmentId: number): Promise<string | null> {
    const token = getToken();
    const res = await fetch(`${API_BASE}/speaking/recordings/${assessmentId}/`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },
};

// ─── AI SMART NOTES & EXTRACTION API ────────────────────────────────
export const smartNotesAPI = {
  async getStatus(): Promise<any> {
    return apiRequest('/smart-notes/status/');
  },

  /** Upload a file with real XMLHttpRequest upload progress callback (0..100). */
  extractFile(
    file: File,
    title: string,
    subject: string,
    onProgress?: (percent: number) => void
  ): Promise<any> {
    return new Promise((resolve, reject) => {
      const formData = new FormData();
      formData.append('file', file);
      if (title.trim()) formData.append('title', title.trim());
      if (subject.trim()) formData.append('subject', subject.trim());

      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API_BASE}/smart-notes/extract/`, true);
      const token = getToken();
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && onProgress) {
          onProgress(Math.round((event.loaded / event.total) * 100));
        }
      };

      xhr.onload = async () => {
        if (xhr.status === 401) {
          const refreshed = await refreshAccessToken();
          if (refreshed) {
            try {
              const retryRes = await apiRequest('/smart-notes/extract/', { method: 'POST', body: formData });
              resolve(retryRes);
            } catch (e) {
              reject(e);
            }
            return;
          }
          clearTokens();
          reject(new Error('Session expired. Please login again.'));
          return;
        }
        let data: any = null;
        try {
          data = JSON.parse(xhr.responseText || '{}');
        } catch {
          data = null;
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(data);
        } else {
          reject(new Error(data?.error || data?.detail || `Upload failed (HTTP ${xhr.status})`));
        }
      };

      xhr.onerror = () => reject(new Error('Network error while uploading file. Please check backend connectivity.'));
      xhr.send(formData);
    });
  },

  async extractText(rawText: string, title: string, subject: string): Promise<any> {
    return apiRequest('/smart-notes/extract/', {
      method: 'POST',
      body: JSON.stringify({ raw_text: rawText, title, subject }),
    });
  },

  async listDocuments(search = ''): Promise<{ documents: any[] }> {
    const qs = search ? `?search=${encodeURIComponent(search)}` : '';
    return apiRequest(`/smart-notes/documents/${qs}`);
  },

  async getDocument(documentId: number): Promise<any> {
    return apiRequest(`/smart-notes/documents/${documentId}/`);
  },

  async updateDocument(documentId: number, payload: { title?: string; subject?: string; extracted_text?: string }): Promise<any> {
    return apiRequest(`/smart-notes/documents/${documentId}/`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  async deleteDocument(documentId: number): Promise<any> {
    return apiRequest(`/smart-notes/documents/${documentId}/`, { method: 'DELETE' });
  },

  async generate(payload: {
    document_id: number;
    summary_length: string;
    title?: string;
    subject?: string;
    extracted_text?: string;
  }): Promise<any> {
    return apiRequest('/smart-notes/generate/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async listNotes(params: { search?: string; subject?: string; summary_length?: string } = {}): Promise<{ notes: any[]; subjects: string[] }> {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.subject) qs.set('subject', params.subject);
    if (params.summary_length) qs.set('summary_length', params.summary_length);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest(`/smart-notes/notes/${suffix}`);
  },

  async getNote(noteId: number): Promise<any> {
    return apiRequest(`/smart-notes/notes/${noteId}/`);
  },

  async updateNote(noteId: number, payload: { title?: string; subject?: string; is_saved?: boolean }): Promise<any> {
    return apiRequest(`/smart-notes/notes/${noteId}/`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  async deleteNote(noteId: number): Promise<any> {
    return apiRequest(`/smart-notes/notes/${noteId}/`, { method: 'DELETE' });
  },

  async regenerate(noteId: number, summaryLength: string): Promise<any> {
    return apiRequest(`/smart-notes/notes/${noteId}/regenerate/`, {
      method: 'POST',
      body: JSON.stringify({ summary_length: summaryLength }),
    });
  },

  async runAction(
    noteId: number,
    payload: { action: string; topic?: string; language?: string; apply_translation?: boolean }
  ): Promise<any> {
    return apiRequest(`/smart-notes/notes/${noteId}/action/`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async downloadExport(noteId: number, format: 'pdf' | 'docx', fallbackName = 'Smart_Notes'): Promise<void> {
    const token = getToken();
    const res = await fetch(`${API_BASE}/smart-notes/notes/${noteId}/export/${format}/`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || err.detail || `Failed to download ${format.toUpperCase()}`);
    }
    const blob = await res.blob();
    const disposition = res.headers.get('Content-Disposition') || '';
    const match = disposition.match(/filename="?([^"]+)"?/i);
    const filename = match ? match[1] : `${fallbackName.replace(/[^A-Za-z0-9_-]+/g, '_')}.${format}`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  async getChatHistory(documentId: number): Promise<{ messages: any[] }> {
    return apiRequest(`/smart-notes/documents/${documentId}/chat/`);
  },

  async sendChatMessage(documentId: number, question: string): Promise<any> {
    return apiRequest(`/smart-notes/documents/${documentId}/chat/`, {
      method: 'POST',
      body: JSON.stringify({ question }),
    });
  },

  async clearChat(documentId: number): Promise<any> {
    return apiRequest(`/smart-notes/documents/${documentId}/chat/`, { method: 'DELETE' });
  },
};
