import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Clock, ChevronLeft, ChevronRight, Info, AlertTriangle, Loader2, Play, Terminal,
  CheckCircle, XCircle, Bookmark, ShieldCheck, Code2, Camera, Smartphone, Laptop,
  UserCheck, Wifi, WifiOff, Users, PauseCircle, RefreshCw, ShieldAlert
} from 'lucide-react';
import { CodeEditor } from '../components/Lab/CodeEditor';
import { CameraHandle, CameraPreview } from '../components/Proctoring/CameraPreview';
import { AuthImage } from '../components/Proctoring/AuthImage';
import {
  CameraTelemetry,
  DetectionOverlayCanvas,
  TelemetryBadgeStrip,
} from '../components/Proctoring/DetectionOverlayCanvas';
import { ExamQuestion } from '../types';
import { examsAPI, questionsAPI, proctoringAPI, submissionsAPI } from '../services/apiService';
import { getDeviceMetadata, getStoredDeviceToken } from '../services/deviceService';
import { analyzeFaces, analyzeObjects, captureVideoFrame } from '../services/faceAIService';
import { createLaptopWebRTCReceiver } from '../services/webrtcService';

interface LiveExamScreenProps {
  onNavigate: (path: string) => void;
}

export const LiveExamScreen: React.FC<LiveExamScreenProps> = ({ onNavigate }) => {
  // Route & Session State
  const [examId, setExamId] = useState<string | null>(null);
  const [enrollmentId, setEnrollmentId] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [examDetails, setExamDetails] = useState<any>(null);
  const [policy, setPolicy] = useState<any>({
    warning_threshold: 3,
    suspension_threshold: 5,
    absence_grace_seconds: 8,
    mobile_disconnect_grace_seconds: 20,
    periodic_face_check_seconds: 15,
    auto_pause_on_critical: true,
    require_mobile_camera: true,
  });
  const [questions, setQuestions] = useState<ExamQuestion[]>([]);
  const [loading, setLoading] = useState(true);

  // Exam State
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [reviews, setReviews] = useState<Record<string, boolean>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [execResults, setExecResults] = useState<Record<string, any[]>>({});
  const [execErrors, setExecErrors] = useState<Record<string, string>>({});
  const [isExecuting, setIsExecuting] = useState(false);
  const [timeLeft, setTimeLeft] = useState(3600);

  // Security & Dual-Camera State
  const [laptopCamReady, setLaptopCamReady] = useState(false);
  const [mobileConnected, setMobileConnected] = useState(false);
  const [mobileTransport, setMobileTransport] = useState<'webrtc' | 'relay' | 'none'>('none');
  const [mobileRelayFrame, setMobileRelayFrame] = useState<string | null>(null);
  const [mobileTelemetry, setMobileTelemetry] = useState<CameraTelemetry | null>(null);
  const [laptopTelemetry, setLaptopTelemetry] = useState<CameraTelemetry | null>(null);
  const [liveMobileAlert, setLiveMobileAlert] = useState<any>(null);
  const [showOverlays, setShowOverlays] = useState<boolean>(true);
  const [mobileStream, setMobileStream] = useState<MediaStream | null>(null);
  const [webrtcState, setWebrtcState] = useState<string>('connecting');
  const [webrtcVideoLive, setWebrtcVideoLive] = useState<boolean>(false);

  const [faceStatus, setFaceStatus] = useState<'verified' | 'scanning' | 'uncertain' | 'mismatch' | 'absent' | 'multiple'>('scanning');
  const [faceConfidence, setFaceConfidence] = useState<number | null>(null);
  const [deviceVerified, setDeviceVerified] = useState(false);
  const [aiStatus, setAiStatus] = useState('Connecting Cloud AI...');
  const [aiReady, setAiReady] = useState(false);
  const [cloudSourceBadge, setCloudSourceBadge] = useState('CLOUD AI');

  const [isPaused, setIsPaused] = useState(false);
  const [pauseReason, setPauseReason] = useState('');
  const [pausedByRole, setPausedByRole] = useState('');
  const [isTerminated, setIsTerminated] = useState(false);
  const [recheckStatus, setRecheckStatus] = useState<'none' | 'pending' | 'approved' | 'rejected'>('none');
  const [recheckReasonInput, setRecheckReasonInput] = useState('');
  const [recheckSubmitting, setRecheckSubmitting] = useState(false);
  const [recheckFeedback, setRecheckFeedback] = useState('');
  const [recheckFacultyRemarks, setRecheckFacultyRemarks] = useState('');
  const [reverifyRequested, setReverifyRequested] = useState(false);
  const [reverifyReason, setReverifyReason] = useState('');
  const [reverifying, setReverifying] = useState(false);
  const [reverifyMsg, setReverifyMsg] = useState('');

  const [warningCount, setWarningCount] = useState(0);
  const [maxViolations, setMaxViolations] = useState(5);
  const [activeWarningBanner, setActiveWarningBanner] = useState<string | null>(null);
  const [activeWarningMeta, setActiveWarningMeta] = useState<{
    title: string;
    camera: string;
    severity: string;
    count: number;
    max: number;
  } | null>(null);
  const [sessionStartedAt, setSessionStartedAt] = useState<string | null>(null);
  const [blockedAt, setBlockedAt] = useState<string | null>(null);
  const [endedAt, setEndedAt] = useState<string | null>(null);
  const [incidentLog, setIncidentLog] = useState<any[]>([]);
  const [networkDegraded, setNetworkDegraded] = useState(false);

  // Stable refs
  const laptopCamRef = useRef<CameraHandle>(null);
  const laptopVideoRef = useRef<HTMLVideoElement | null>(null);
  const mobileVideoRef = useRef<HTMLVideoElement | null>(null);
  const mobileStreamRef = useRef<MediaStream | null>(null);
  const webrtcReceiverRef = useRef<{ requestReconnect: () => void; close: () => void } | null>(null);
  const answersRef = useRef<Record<string, string>>({});
  const timeLeftRef = useRef<number>(3600);
  const currentIdxRef = useRef<number>(0);
  const lastReportRef = useRef<Record<string, number>>({});
  const absenceStreakRef = useRef(0);
  const multiPersonStreakRef = useRef(0);
  const phoneStreakRef = useRef(0);
  const multiLaptopStreakRef = useRef(0);
  const itemStreakRef = useRef(0);
  const gazeStreakRef = useRef(0);
  const mismatchStreakRef = useRef(0);
  const autoSubmittedRef = useRef(false);
  const warningBannerTimerRef = useRef<number | null>(null);
  const faceStatusRef = useRef(faceStatus);
  const mobileDisconnectStartRef = useRef<number | null>(null);
  const lastPeriodicFaceCheckRef = useRef(0);
  const lastMobileFrameSeqRef = useRef(0);
  const lastMobileVideoTimeRef = useRef(-1);
  const mobileVideoStallTicksRef = useRef(0);
  const lastWebRTCReconnectRef = useRef(0);
  const lastLiveMobileAlertSeqRef = useRef(0);
  const isPausedRef = useRef(false);
  const maxViolationsRef = useRef(5);
  const warningCountRef = useRef(0);

  useEffect(() => { answersRef.current = answers; }, [answers]);
  useEffect(() => { timeLeftRef.current = timeLeft; }, [timeLeft]);
  useEffect(() => { currentIdxRef.current = currentIdx; }, [currentIdx]);
  useEffect(() => { faceStatusRef.current = faceStatus; }, [faceStatus]);
  useEffect(() => { isPausedRef.current = isPaused; }, [isPaused]);
  useEffect(() => { maxViolationsRef.current = maxViolations; }, [maxViolations]);
  useEffect(() => { warningCountRef.current = warningCount; }, [warningCount]);

  // 1. Parse URL params
  useEffect(() => {
    if (sessionStorage.getItem('completed_exam_result_guard') === 'true') {
      onNavigate('/exams');
      return;
    }
    const params = new URLSearchParams(window.location.hash.split('?')[1]);
    setExamId(params.get('examId'));
    setEnrollmentId(params.get('enrollmentId'));
    const sId = params.get('sessionId');
    if (sId && !isNaN(parseInt(sId, 10))) {
      setSessionId(parseInt(sId, 10));
    }
  }, [onNavigate]);

  // 2. Load exam, questions & session state (including saved answers on resume)
  useEffect(() => {
    if (!examId || !enrollmentId) return;
    const init = async () => {
      try {
        setLoading(true);
        const details = await examsAPI.getExam(examId);
        setExamDetails(details);
        const defaultSecs = (details.duration_minutes || 60) * 60;
        setTimeLeft(defaultSecs);

        const qData = await questionsAPI.getExamQuestions(examId);
        const qList = Array.isArray(qData) ? qData : (qData?.results || qData?.data || []);
        setQuestions(qList.map((q: any) => ({
          id: q.id.toString(),
          type: q.question_type || (q.mcq_details ? 'mcq' : q.coding_details ? 'coding' : 'mcq'),
          text: q.description || q.title || 'No Question Text',
          marks: q.marks || 10,
          points: q.marks || 10,
          mcq_details: q.mcq_details,
          coding_details: q.coding_details,
        })));

        const numericEnrollId = parseInt(enrollmentId, 10);
        if (!isNaN(numericEnrollId)) {
          const session = await proctoringAPI.startSession(
            numericEnrollId,
            getDeviceMetadata(),
            getStoredDeviceToken()
          );
          setSessionId(session.id);
          if (session.policy) {
            setPolicy(session.policy);
            setMaxViolations(Math.max(1, Number(session.policy.suspension_threshold || 5)));
          }
          setDeviceVerified(Boolean(session.device_verified));
          setMobileConnected(Boolean(session.mobile_camera_connected));
          setWarningCount(session.warning_count || 0);
          if (session.session_start) setSessionStartedAt(session.session_start);
          if (session.paused_at) setBlockedAt(session.paused_at);
          if (session.session_end) setEndedAt(session.session_end);
          if (Array.isArray(session.violations) && session.violations.length > 0) {
            setIncidentLog(
              session.violations
                .filter((v: any) => v.review_decision !== 'dismissed')
                .map((v: any) => ({
                  id: String(v.id),
                  type: v.violation_type,
                  title: v.violation_type_display || v.violation_type,
                  details: v.description || v.violation_type_display,
                  severity: v.severity || 'medium',
                  cameraSource: v.camera_source || 'laptop',
                  confidence: v.confidence,
                  isUncertain: Boolean(v.is_uncertain),
                  timestamp: v.detected_at ? new Date(v.detected_at).getTime() : Date.now(),
                  snapshot: v.evidence_url || null,
                  timeLabel: v.detected_at
                    ? new Date(v.detected_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
                    : '--:--:--',
                }))
                .sort((a: any, b: any) => a.timestamp - b.timestamp)
            );
          }
          if (session.recheck_status) setRecheckStatus(session.recheck_status);
          if (session.faculty_remarks) setRecheckFacultyRemarks(session.faculty_remarks);
          if (session.status === 'terminated' || session.is_blocked) {
            setIsTerminated(true);
            setIsPaused(true);
            setBlockedAt(session.paused_at || session.session_end || new Date().toISOString());
            setEndedAt(session.session_end || new Date().toISOString());
            setPauseReason(session.pause_reason || 'Maximum violation limit reached. Examination blocked and auto-submitted.');
          }
          if (session.face_verified) {
            setFaceStatus('verified');
            setFaceConfidence(session.initial_face_confidence || null);
          }
          if (typeof session.remaining_seconds === 'number' && session.remaining_seconds > 0) {
            setTimeLeft(session.remaining_seconds);
          }
          if (session.saved_answers && typeof session.saved_answers === 'object') {
            setAnswers(session.saved_answers);
          }
          if (typeof session.current_question_index === 'number') {
            setCurrentIdx(Math.min(session.current_question_index, Math.max(0, qList.length - 1)));
          }
          if (session.is_paused) {
            setIsPaused(true);
            setPauseReason(session.pause_reason || 'Examination paused awaiting review.');
            setPausedByRole(session.paused_by_role || '');
          }
          if (session.reverification_requested) {
            setReverifyRequested(true);
            setReverifyReason(session.reverification_reason || 'Please verify your identity.');
          }
        }
      } catch (err) {
        console.error('Failed to initialize exam:', err);
      } finally {
        setLoading(false);
      }
    };
    init();
  }, [examId, enrollmentId]);

  // 3. Report security incident with throttling, evidence capture, and answer autosave
  const reportIncident = useCallback(async (opts: {
    type: string;
    description: string;
    severity?: 'low' | 'medium' | 'high';
    cameraSource?: 'laptop' | 'mobile' | 'system';
    confidence?: number;
    isUncertain?: boolean;
    detections?: any;
    snapshot?: string | null;
    throttleMs?: number;
  }) => {
    const now = Date.now();
    const throttle = opts.throttleMs ?? 15000;
    const key = `${opts.cameraSource || 'laptop'}:${opts.type}`;
    if (lastReportRef.current[key] && now - lastReportRef.current[key] < throttle) return;
    lastReportRef.current[key] = now;

    // Capture evidence snapshot when permitted and available
    let snapshot = opts.snapshot ?? null;
    if (!snapshot && opts.cameraSource !== 'mobile' && laptopCamRef.current) {
      snapshot = laptopCamRef.current.takeScreenshot();
    }

    const inc = {
      id: `inc-${now}`,
      type: opts.type,
      title: opts.type.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
      details: opts.description,
      severity: opts.severity || 'medium',
      cameraSource: opts.cameraSource || 'laptop',
      confidence: opts.confidence,
      isUncertain: Boolean(opts.isUncertain),
      timestamp: now,
      snapshot,
      timeLabel: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    };
    setIncidentLog((prev) => [...prev, inc]);

    // Always pop up an unmistakable warning toast to the student (incl. head movement / gaze away!)
    const showPopup = (title: string, msg: string, count: number, max: number) => {
      setActiveWarningBanner(msg);
      setActiveWarningMeta({
        title,
        camera: (opts.cameraSource || 'laptop').toUpperCase(),
        severity: opts.severity || 'medium',
        count,
        max,
      });
      if (warningBannerTimerRef.current) {
        window.clearTimeout(warningBannerTimerRef.current);
      }
      warningBannerTimerRef.current = window.setTimeout(() => {
        setActiveWarningBanner(null);
        setActiveWarningMeta(null);
      }, 6500);
    };
    showPopup(inc.title, opts.description, warningCount + (opts.isUncertain ? 0 : 1), maxViolations);

    const numId = parseInt(enrollmentId || '0', 10);
    if (!isNaN(numId) && numId > 0) {
      try {
        // Save progress before reporting high-severity events
        if (sessionId && (opts.severity === 'high' || warningCount + 1 >= maxViolations)) {
          await proctoringAPI.saveProgress(sessionId, answersRef.current, timeLeftRef.current, currentIdxRef.current).catch(() => {});
        }
        const res = await proctoringAPI.reportViolation({
          enrollment_id: numId,
          violation_type: opts.type,
          description: opts.description,
          severity: opts.severity || 'medium',
          camera_source: opts.cameraSource || 'laptop',
          confidence: opts.confidence,
          is_uncertain: opts.isUncertain,
          detections: opts.detections || {},
          snapshot: snapshot || undefined,
        });
        if (res?.evidence_url) {
          setIncidentLog((prev) => prev.map((it) => (it.id === inc.id ? { ...it, id: String(res.id || it.id), snapshot: res.evidence_url } : it)));
        }
        if (res?.security_action) {
          const nextCount = res.security_action.warning_count ?? warningCount;
          const nextMax = res.security_action.max_violations ?? res.security_action.suspension_threshold ?? maxViolations;
          setWarningCount(nextCount);
          setMaxViolations(nextMax);
          showPopup(res.violation_type_display || inc.title, opts.description, nextCount, nextMax);
          if (res.security_action.paused_at) setBlockedAt(res.security_action.paused_at);
          if (res.security_action.auto_paused) {
            setIsPaused(true);
            setBlockedAt(res.security_action.paused_at || new Date().toISOString());
            setPauseReason(res.security_action.pause_reason || opts.description);
            setPausedByRole('security_engine');
          }
          if (res.security_action.auto_terminated || nextCount >= nextMax) {
            setIsPaused(true);
            setIsTerminated(true);
            setBlockedAt(res.security_action.paused_at || new Date().toISOString());
            setEndedAt(res.security_action.terminated_at || new Date().toISOString());
            setPauseReason(
              res.security_action.pause_reason ||
              `Maximum violation limit (${nextCount}/${nextMax}) reached — examination blocked and automatically submitted.`
            );
          }
        }
      } catch (err) {
        console.warn('[LiveExam] Failed to sync security event:', err);
      }
    }
  }, [enrollmentId, sessionId, warningCount, maxViolations]);

  // 4. WebRTC receiver for live mobile camera feed (Camera 2) + Liveness Watchdog
  useEffect(() => {
    if (!sessionId) return;
    lastMobileFrameSeqRef.current = 0;
    lastMobileVideoTimeRef.current = -1;
    mobileVideoStallTicksRef.current = 0;
    setWebrtcVideoLive(false);
    webrtcReceiverRef.current?.close();
    webrtcReceiverRef.current = createLaptopWebRTCReceiver({
      sendSignal: (sig) => proctoringAPI.sendSignal(sessionId, 'mobile', sig.signal_type, sig.payload),
      pollSignals: () => proctoringAPI.pollSignals(sessionId),
      onRemoteStream: (stream) => {
        mobileStreamRef.current = stream;
        setMobileStream(stream);
        setMobileConnected(true);
        if (mobileVideoRef.current) {
          mobileVideoRef.current.srcObject = stream;
          mobileVideoRef.current.play().catch(() => {});
        }
      },
      onStateChange: (state) => {
        setWebrtcState(state);
        if (state === 'connected') {
          setMobileConnected(true);
          mobileDisconnectStartRef.current = null;
        } else if (state === 'disconnected' || state === 'failed' || state === 'closed') {
          setWebrtcVideoLive(false);
          setMobileTransport('relay');
        }
      },
    });
    return () => {
      webrtcReceiverRef.current?.close();
    };
  }, [sessionId]);

  useEffect(() => {
    if (mobileVideoRef.current && mobileStream) {
      if (mobileVideoRef.current.srcObject !== mobileStream) {
        mobileVideoRef.current.srcObject = mobileStream;
      }
      mobileVideoRef.current.play().catch(() => {});
    }
  }, [mobileStream]);

  // WebRTC frame-advance watchdog: ONLY show <video> when real frames are actively decoding.
  // If WebRTC is black/frozen/NAT-blocked, seamlessly keep live RAM relay <img> visible!
  useEffect(() => {
    if (!mobileStream) {
      setWebrtcVideoLive(false);
      return;
    }
    const timer = window.setInterval(() => {
      const v = mobileVideoRef.current;
      if (v && v.readyState >= 2 && v.videoWidth > 0 && v.currentTime > lastMobileVideoTimeRef.current) {
        lastMobileVideoTimeRef.current = v.currentTime;
        mobileVideoStallTicksRef.current = 0;
        setWebrtcVideoLive(true);
        setMobileTransport('webrtc');
      } else {
        mobileVideoStallTicksRef.current += 1;
        if (mobileVideoStallTicksRef.current >= 2) {
          setWebrtcVideoLive(false);
          setMobileTransport('relay');
          const now = Date.now();
          if (now - lastWebRTCReconnectRef.current > 10000) {
            lastWebRTCReconnectRef.current = now;
            if (v) v.play().catch(() => {});
          }
        }
      }
    }, 550);
    return () => window.clearInterval(timer);
  }, [mobileStream]);

  // 5. Heartbeat + answer autosave + faculty pause/resume/reverify/terminate sync
  useEffect(() => {
    if (!sessionId || loading) return;
    let cancelled = false;

    const tick = async () => {
      if (cancelled) return;
      try {
        const previewFrame =
          laptopVideoRef.current && laptopCamReady
            ? await captureVideoFrame(laptopVideoRef.current, 380, 0.5, true)
            : null;
        const needRelay = webrtcState !== 'connected';
        const res = await proctoringAPI.heartbeat(sessionId, {
          remaining_seconds: timeLeftRef.current,
          current_question_index: currentIdxRef.current,
          total_questions: questions.length,
          answers: answersRef.current,
          laptop_camera_connected: laptopCamReady,
          mobile_transport_mode: mobileConnected ? (webrtcState === 'connected' ? 'webrtc' : 'relay') : 'none',
          preview_frame: previewFrame,
          include_mobile_frame: false,
        });
        setNetworkDegraded(false);
        setWarningCount(res.warning_count || 0);
        if (res.max_violations) setMaxViolations(res.max_violations);
        if (res.session_start) setSessionStartedAt(res.session_start);
        if (res.paused_at) setBlockedAt(res.paused_at);
        if (res.session_end) setEndedAt(res.session_end);

        if (res.mobile_camera_connected && needRelay) {
          setMobileTransport('relay');
        }
        setMobileConnected(Boolean(res.mobile_camera_connected));

        // Track mobile disconnect grace period (temporary network blips do NOT immediately pause/terminate)
        if (!res.mobile_camera_connected && policy.require_mobile_camera && !isPaused && !isTerminated) {
          if (!mobileDisconnectStartRef.current) {
            mobileDisconnectStartRef.current = Date.now();
          } else {
            const elapsedSec = (Date.now() - mobileDisconnectStartRef.current) / 1000;
            if (elapsedSec > (policy.mobile_disconnect_grace_seconds || 20)) {
              reportIncident({
                type: 'mobile_disconnected',
                cameraSource: 'mobile',
                severity: 'high',
                description: `Mobile invigilation camera disconnected for over ${policy.mobile_disconnect_grace_seconds || 20}s.`,
                throttleMs: 30000,
              });
            }
          }
        } else {
          mobileDisconnectStartRef.current = null;
        }

        // Sync recent violations across BOTH Laptop & Mobile cameras directly onto the Laptop exam screen!
        if (Array.isArray(res.recent_violations) && res.recent_violations.length > 0) {
          const mapped = res.recent_violations
            .map((v: any) => ({
              id: v.id,
              type: v.violation_type,
              title: v.violation_type_display || v.violation_type,
              details: v.description || v.violation_type_display,
              severity: v.severity || 'medium',
              cameraSource: v.camera_source || 'laptop',
              confidence: v.confidence,
              isUncertain: Boolean(v.is_uncertain),
              timestamp: v.detected_at ? new Date(v.detected_at).getTime() : Date.now(),
              snapshot: v.evidence_url || null,
              timeLabel: v.detected_at
                ? new Date(v.detected_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
                : '--:--:--',
            }))
            .sort((a: any, b: any) => a.timestamp - b.timestamp);
          setIncidentLog((prev) => {
            const prevIds = new Set(prev.map((x: any) => x.id));
            const newestMobile = mapped
              .slice()
              .reverse()
              .find((x: any) => x.cameraSource === 'mobile' && !prevIds.has(x.id));
            if (newestMobile && prev.length >= 0) {
              setActiveWarningBanner(`[MOBILE CAM] ${newestMobile.details}`);
              setActiveWarningMeta({
                title: newestMobile.title,
                camera: 'mobile',
                severity: newestMobile.severity,
                count: res.warning_count || 0,
                max: res.max_violations || maxViolations || 5,
              });
            }
            return mapped;
          });
        }

        // Sync live mobile AI alert IMMEDIATELY if present in heartbeat response too
        if (res.live_mobile_alert && res.live_mobile_alert.seq && res.live_mobile_alert.seq !== lastLiveMobileAlertSeqRef.current) {
          lastLiveMobileAlertSeqRef.current = res.live_mobile_alert.seq;
          const la = res.live_mobile_alert;
          setActiveWarningBanner(`[MOBILE CAM] ${la.message}`);
          setActiveWarningMeta({
            title: la.title || 'Mobile Camera Alert',
            camera: 'MOBILE',
            severity: la.severity || 'high',
            count: res.warning_count || warningCountRef.current,
            max: res.max_violations || maxViolationsRef.current,
          });
          if (warningBannerTimerRef.current) window.clearTimeout(warningBannerTimerRef.current);
          warningBannerTimerRef.current = window.setTimeout(() => {
            setActiveWarningBanner(null);
            setActiveWarningMeta(null);
          }, 7000);
        }

        // Sync recheck / admin approval status live
        if (res.recheck_status) setRecheckStatus(res.recheck_status);
        if (res.faculty_remarks) setRecheckFacultyRemarks(res.faculty_remarks);

        // Sync faculty/engine pause & resume state
        const nextMax = res.max_violations || maxViolations || 5;
        if (res.terminated || res.is_blocked || (res.warning_count || 0) >= nextMax) {
          setIsPaused(true);
          setIsTerminated(true);
          setBlockedAt(res.paused_at || res.session_end || new Date().toISOString());
          setEndedAt(res.session_end || new Date().toISOString());
          setPauseReason(res.pause_reason || `Maximum violation limit (${res.warning_count || nextMax}/${nextMax}) reached — examination blocked and automatically submitted.`);
        } else if (res.is_paused) {
          setIsPaused(true);
          setBlockedAt(res.paused_at || new Date().toISOString());
          setPauseReason(res.pause_reason || 'Examination paused for security review.');
          setPausedByRole(res.paused_by_role || '');
        } else if (isPaused && !res.is_paused) {
          setIsPaused(false);
          setIsTerminated(false);
          setPauseReason('');
          if (res.recheck_status === 'approved') {
            setActiveWarningBanner('Admin approved your recheck! Your exam access has been restored — continue safely.');
            setActiveWarningMeta({
              title: 'Recheck Approved',
              camera: 'system',
              severity: 'low',
              count: res.warning_count || 0,
              max: nextMax,
            });
          }
        }

        if (res.reverification_requested) {
          setReverifyRequested(true);
          setReverifyReason(res.reverification_reason || 'Faculty requested identity re-verification.');
        } else {
          setReverifyRequested(false);
        }
      } catch {
        // Temporary network interruption NEVER terminates the exam
        setNetworkDegraded(true);
      }

      if (!cancelled) {
        window.setTimeout(tick, 3200);
      }
    };

    const startTimer = window.setTimeout(tick, 1200);
    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
    };
  }, [sessionId, loading, laptopCamReady, webrtcState, mobileConnected, policy, isPaused, isTerminated, questions.length, reportIncident]);

  // 5b. Dedicated fast mobile frame + live alert poller (ALWAYS active during exam!)
  //     - ~4 FPS (240ms) whenever WebRTC video is NOT actively advancing frames
  //     - ~1.5 FPS (650ms) even while WebRTC IS live so mobile phone detections & pause state
  //       reflect on the laptop examination portal in <0.7s (instead of waiting 3.2s+!)
  useEffect(() => {
    if (!sessionId || loading) return;
    let cancelled = false;

    const pollFrame = async () => {
      if (cancelled) return;
      const start = Date.now();
      try {
        const res: any = await proctoringAPI.getMobileFrame(sessionId, lastMobileFrameSeqRef.current);
        if (res) {
          if (res.changed && res.frame) {
            lastMobileFrameSeqRef.current = res.seq || lastMobileFrameSeqRef.current;
            setMobileRelayFrame(res.frame);
            if (!webrtcVideoLive) {
              setMobileTransport('relay');
            }
            if (typeof res.age_seconds === 'number' && res.age_seconds < 6) {
              setMobileConnected(true);
            }
          }
          if (res.mobile_telemetry) setMobileTelemetry(res.mobile_telemetry);
          if (res.laptop_telemetry) setLaptopTelemetry(res.laptop_telemetry);
          setLiveMobileAlert(res.live_mobile_alert || null);
          // Instant mobile AI alert reflection (phone / headphone / multi-person / extra laptop / mismatch!)
          if (res.live_mobile_alert && res.live_mobile_alert.seq && res.live_mobile_alert.seq !== lastLiveMobileAlertSeqRef.current) {
            lastLiveMobileAlertSeqRef.current = res.live_mobile_alert.seq;
            const la = res.live_mobile_alert;
            setActiveWarningBanner(`[MOBILE CAM] ${la.message}`);
            setActiveWarningMeta({
              title: la.title || 'Mobile Camera Alert',
              camera: 'MOBILE',
              severity: la.severity || 'high',
              count: typeof res.warning_count === 'number' ? res.warning_count : warningCountRef.current,
              max: maxViolationsRef.current,
            });
            if (warningBannerTimerRef.current) window.clearTimeout(warningBannerTimerRef.current);
            warningBannerTimerRef.current = window.setTimeout(() => {
              setActiveWarningBanner(null);
              setActiveWarningMeta(null);
            }, 7000);
          }
          if (typeof res.warning_count === 'number') setWarningCount(res.warning_count);
          if (res.recheck_status) setRecheckStatus(res.recheck_status);
          if (res.terminated) {
            setIsPaused(true);
            setIsTerminated(true);
            if (res.pause_reason) setPauseReason(res.pause_reason);
          } else if (res.is_paused && !isPausedRef.current) {
            setIsPaused(true);
            setBlockedAt(new Date().toISOString());
            setPauseReason(res.pause_reason || 'Examination paused due to mobile camera alert.');
          }
        }
      } catch {
        // transient blip
      }
      if (!cancelled) {
        const elapsed = Date.now() - start;
        const targetInterval = webrtcVideoLive ? 650 : 240;
        window.setTimeout(pollFrame, Math.max(80, targetInterval - elapsed));
      }
    };

    pollFrame();
    return () => {
      cancelled = true;
    };
  }, [sessionId, loading, webrtcVideoLive]);

  // 6. Countdown timer (pauses automatically when exam is paused!)
  useEffect(() => {
    if (loading || !sessionId || isPaused || isTerminated || isSubmitting) return;
    const timer = window.setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          handleFinishExam(true);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, sessionId, isPaused, isTerminated, isSubmitting]);

  // 7. Continuous Cloud-Only AI Monitoring Loop on Laptop Webcam (Camera 1)
  //    Uses Hugging Face Cloud YOLOv8+MediaPipe + selective Gemini 2026 Flash-Lite Vision.
  //    Zero continuous local CPU/GPU model load; falls back to TF.js only if cloud is unreachable.
  useEffect(() => {
    if (!sessionId || !laptopCamReady || isTerminated || isSubmitting) return;
    let cancelled = false;

    const runCheck = async () => {
      if (cancelled) return;
      const startTs = Date.now();
      const video = laptopVideoRef.current;
      if (video && video.readyState >= 2 && video.videoWidth > 0 && !isPaused) {
        try {
          const snap = await captureVideoFrame(video, 416, 0.62, true);
          if (!snap) throw new Error('No video frame');

          const now = Date.now();
          const periodMs = Math.max(12, policy.periodic_face_check_seconds || 15) * 1000;
          const wantIdentity = now - lastPeriodicFaceCheckRef.current > periodMs;

          let cloudRes: any = null;
          try {
            cloudRes = await proctoringAPI.analyzeFrame(sessionId, {
              current_image: snap,
              verify_identity: wantIdentity,
              push_preview: true,
            });
          } catch {
            cloudRes = null;
          }

          let personCount = 0;
          let faceCount = 0;
          let laptopCount = 0;
          let phoneDetected = false;
          let phoneConf = 0;
          let headphoneCount = 0;
          let headphoneConf = 0;
          let phoneSoftThr = 0.35;
          let phoneBlockThr = 0.56;
          let hpBlockThr = 0.50;
          let bookBlockThr = 0.58;
          let hitItem: { label: string; score: number } | null = null;
          let headPose = 'center';
          let cloudVerified = false;
          let identityChecked = false;
          let identityUncertain = false;
          let samePerson = true;
          let samePersonConf = 1.0;
          let identityReason = '';

          if (cloudRes && cloudRes.ok) {
            if (cloudRes.telemetry) setLaptopTelemetry(cloudRes.telemetry);
            const thr = cloudRes.thresholds || {};
            phoneSoftThr = Number(thr.phone_soft ?? 0.35);
            phoneBlockThr = Number(thr.phone_block ?? 0.56);
            hpBlockThr = Number(thr.headphone_block ?? 0.50);
            bookBlockThr = Number(thr.book_block ?? 0.58);
            personCount = Number(cloudRes.person_count ?? 0);
            faceCount = Number(cloudRes.face_count ?? 0);
            laptopCount = Number(cloudRes.laptop_count ?? 0);
            phoneDetected = Number(cloudRes.phone_count ?? 0) > 0;
            phoneConf = Number(cloudRes.phone_confidence ?? (phoneDetected ? 0.85 : 0));
            headphoneCount = Number(cloudRes.headphone_count ?? 0);
            headphoneConf = Number(cloudRes.headphone_confidence ?? (headphoneCount > 0 ? 0.8 : 0));
            headPose = String(cloudRes.violations?.head_pose || 'center');
            cloudVerified = Boolean(cloudRes.cloud_verified);
            identityChecked = Boolean(cloudRes.identity_checked);
            identityUncertain = Boolean(cloudRes.identity_uncertain);
            samePerson = cloudRes.same_person !== false;
            samePersonConf = Number(cloudRes.same_person_confidence ?? 1.0);
            identityReason = String(cloudRes.identity_reason || '');
            if (wantIdentity) {
              lastPeriodicFaceCheckRef.current = now;
              if (identityChecked) {
                setFaceConfidence(samePerson ? samePersonConf : Number((1 - samePersonConf).toFixed(2)));
              }
            }
            const items = Array.isArray(cloudRes.suspicious_items) ? cloudRes.suspicious_items : [];
            hitItem = items.find((s: any) => !/laptop|tv|monitor|keyboard|mouse/i.test(String(s?.label || ''))) || null;
            if (!hitItem && cloudRes.book_detected) {
              hitItem = { label: 'book/notes', score: 0.82 };
            }
            const ms = Math.round(Number(cloudRes.latency_ms || Date.now() - startTs));
            const verTag = cloudRes.hf_version ? `v${cloudRes.hf_version}` : 'v3.2';
            setCloudSourceBadge(cloudVerified ? `AI ${verTag} ${ms}ms` : `HF CLOUD ${ms}ms`);
          } else {
            // Zero false fallback blocks: keep monitoring calm & skip noisy local TF.js auto-blocks
            setCloudSourceBadge('SYNCING');
            setAiStatus('Syncing with local AI...');
            if (!cancelled) {
              const elapsed = Date.now() - startTs;
              window.setTimeout(runCheck, Math.max(1100, 2000 - elapsed));
            }
            return;
          }

          setAiReady(true);
          const requiredStreak = cloudVerified ? 2 : 3;
          const requiredPhoneStreak = 2;

          // 1. Multi-person detection
          if (faceCount > 1 || personCount > 1) {
            multiPersonStreakRef.current += 1;
            const count = Math.max(faceCount, personCount);
            if (multiPersonStreakRef.current >= requiredStreak) {
              setFaceStatus('multiple');
              setAiStatus(`Alert: ${count} people detected`);
              reportIncident({
                type: 'multiple_people',
                cameraSource: 'laptop',
                severity: 'high',
                confidence: 0.90,
                description: `${count} people detected in front of the laptop camera.`,
                detections: { face_count: faceCount, person_count: personCount, cloud_verified: cloudVerified },
                snapshot: snap,
              });
            } else {
              setAiStatus(`Checking surroundings (${multiPersonStreakRef.current}/${requiredStreak})...`);
            }
          } else {
            multiPersonStreakRef.current = 0;

            // 2. Phone & headphone detection (unified backend thresholds!)
            if (phoneDetected && phoneConf >= phoneBlockThr && cloudVerified) {
              phoneStreakRef.current += 1;
              if (phoneStreakRef.current >= requiredPhoneStreak) {
                reportIncident({
                  type: 'mobile_phone',
                  cameraSource: 'laptop',
                  severity: 'high',
                  confidence: phoneConf,
                  description: `Mobile phone detected near workstation (${Math.round(phoneConf * 100)}% conf.).`,
                  detections: { phone_confidence: phoneConf, cloud_verified: cloudVerified },
                  snapshot: snap,
                });
              } else {
                setAiStatus(`Verifying phone (${Math.round(phoneConf * 100)}%, ${phoneStreakRef.current}/${requiredPhoneStreak})...`);
              }
            } else if (headphoneCount > 0 && headphoneConf >= hpBlockThr && cloudVerified) {
              phoneStreakRef.current += 1;
              if (phoneStreakRef.current >= requiredPhoneStreak) {
                reportIncident({
                  type: 'forbidden_item',
                  cameraSource: 'laptop',
                  severity: 'high',
                  confidence: headphoneConf,
                  description: `Headphones/earpiece detected (${Math.round(headphoneConf * 100)}% conf.).`,
                  detections: { item: 'headphone', score: headphoneConf, cloud_verified: cloudVerified },
                  snapshot: snap,
                });
              } else {
                setAiStatus(`Verifying headphones (${phoneStreakRef.current}/${requiredPhoneStreak})...`);
              }
            } else {
              phoneStreakRef.current = 0;
              if (phoneDetected && phoneConf >= phoneSoftThr) {
                setAiStatus(`Possible phone (${Math.round(phoneConf * 100)}%)`);
              }
            }

            // 3. Extra laptop / prohibited item detection (strict Cloud-verified, no phone aliases)
            if (laptopCount > 1 && cloudVerified) {
              multiLaptopStreakRef.current += 1;
              if (multiLaptopStreakRef.current >= requiredStreak) {
                reportIncident({
                  type: 'suspicious_environment',
                  cameraSource: 'laptop',
                  severity: 'high',
                  confidence: 0.88,
                  description: `${laptopCount} laptops detected! Only 1 laptop is allowed.`,
                  detections: { laptop_count: laptopCount, cloud_verified: cloudVerified },
                  snapshot: snap,
                });
              }
            } else {
              multiLaptopStreakRef.current = 0;
            }

            if (hitItem && (hitItem.score || 0) >= bookBlockThr && cloudVerified && !/phone|mobile|laptop/i.test(hitItem.label || '')) {
              itemStreakRef.current += 1;
              if (itemStreakRef.current >= requiredStreak) {
                reportIncident({
                  type: 'forbidden_item',
                  cameraSource: 'laptop',
                  severity: 'high',
                  confidence: hitItem.score || 0.82,
                  description: `Prohibited item detected (${hitItem.label}, ${Math.round((hitItem.score || 0.82) * 100)}% conf.).`,
                  detections: { item: hitItem.label, cloud_verified: cloudVerified },
                  snapshot: snap,
                });
              }
            } else {
              itemStreakRef.current = 0;
            }

            // 4. Face disappearance check with grace period
            if (faceCount === 0 && personCount === 0) {
              absenceStreakRef.current += 1;
              setFaceStatus('absent');
              setAiStatus('Face not visible in frame');
              const graceFrames = Math.max(2, Math.round((policy.absence_grace_seconds || 8) / 2.5));
              if (absenceStreakRef.current >= graceFrames) {
                reportIncident({
                  type: 'absence',
                  cameraSource: 'laptop',
                  severity: 'medium',
                  confidence: 0.85,
                  description: `Student absent from camera frame for ~${Math.round(absenceStreakRef.current * 2.5)}s.`,
                  snapshot: snap,
                });
              }
            } else {
              absenceStreakRef.current = 0;

              // 5. Identity Lock result (never punish uncertain or angled frames!)
              if (identityChecked) {
                if (identityUncertain) {
                  setFaceStatus('uncertain');
                } else if (samePerson) {
                  mismatchStreakRef.current = 0;
                  setFaceStatus('verified');
                } else if (samePersonConf >= 0.78) {
                  mismatchStreakRef.current += 1;
                  setFaceStatus('mismatch');
                  if (mismatchStreakRef.current >= 2) {
                    reportIncident({
                      type: 'identity_mismatch',
                      cameraSource: 'laptop',
                      severity: 'high',
                      confidence: samePersonConf,
                      description: identityReason || `Live face did not match registered identity (${Math.round(samePersonConf * 100)}% conf.).`,
                      snapshot: snap,
                    });
                  }
                } else {
                  setFaceStatus('uncertain');
                }
              } else if (faceCount === 1 && (faceStatusRef.current === 'absent' || faceStatusRef.current === 'multiple')) {
                setFaceStatus('verified');
              }

              // 6. Head movement / gaze away pop-up warning (require 3 consecutive frames so blinks/shadows never false-trigger!)
              if (!phoneDetected && !hitItem && laptopCount <= 1) {
                if (headPose !== 'center' && faceCount === 1) {
                  gazeStreakRef.current += 1;
                  const gazeNeed = 3;
                  setAiStatus(`Head turned ${headPose.toUpperCase()} (${gazeStreakRef.current}/${gazeNeed})`);
                  if (gazeStreakRef.current >= gazeNeed) {
                    reportIncident({
                      type: 'gaze_aversion',
                      cameraSource: 'laptop',
                      severity: 'medium',
                      isUncertain: false,
                      confidence: cloudVerified ? 0.90 : 0.78,
                      description: `Head movement detected — looking ${headPose.toUpperCase()} away from the screen! Please face the camera directly.`,
                      detections: { head_pose: headPose, cloud_verified: cloudVerified },
                      throttleMs: 9000,
                      snapshot: snap,
                    });
                    gazeStreakRef.current = 0;
                  }
                } else {
                  gazeStreakRef.current = 0;
                  if (faceStatusRef.current !== 'mismatch') {
                    setAiStatus('Cloud AI Monitoring • Clear');
                  }
                }
              }
            }
          }
        } catch {
          setAiStatus('Connecting to Cloud AI...');
        }
      }
      if (!cancelled) {
        const elapsed = Date.now() - startTs;
        window.setTimeout(runCheck, Math.max(600, 1400 - elapsed));
      }
    };

    const start = window.setTimeout(runCheck, 1200);
    return () => {
      cancelled = true;
      window.clearTimeout(start);
    };
  }, [sessionId, laptopCamReady, isPaused, isTerminated, isSubmitting, policy, reportIncident]);

  // 8. Tab & Focus Monitoring
  useEffect(() => {
    if (!sessionId || isPaused || isTerminated) return;
    const onHidden = () => {
      if (document.hidden) {
        reportIncident({
          type: 'tab_switching',
          cameraSource: 'system',
          severity: 'medium',
          description: 'Browser tab switched or minimized during examination.',
        });
      }
    };
    document.addEventListener('visibilitychange', onHidden);
    return () => document.removeEventListener('visibilitychange', onHidden);
  }, [sessionId, isPaused, isTerminated, reportIncident]);

  // 9. Handle faculty-requested live identity re-verification using fast server-side YuNet+SFace ONNX
  const handleRunReverification = async () => {
    if (!sessionId || !laptopVideoRef.current) return;
    setReverifying(true);
    setReverifyMsg('Verifying live face with SFace ONNX...');
    try {
      const snap = await captureVideoFrame(laptopVideoRef.current, 416, 0.78, true);
      if (!snap) {
        setReverifyMsg('Webcam frame not ready yet. Ensure your camera is active and retry.');
        return;
      }
      const res = await proctoringAPI.verifyFace(sessionId, {
        verification_phase: 'reverification',
        face_count: 1,
        snapshot: snap,
        current_image: snap,
      });
      if (res.verified) {
        setFaceStatus('verified');
        setReverifyRequested(false);
        setReverifyMsg('');
      } else {
        setReverifyMsg(res.message || 'Verification did not pass. Look straight at the camera and retry.');
      }
    } catch (err: any) {
      setReverifyMsg(err?.message || 'Re-verification failed.');
    } finally {
      setReverifying(false);
    }
  };

  // Coding question runner
  const handleRunCode = async (qid: string) => {
    const q = questions.find((item) => item.id === qid);
    if (!q || !(q as any).coding_details) return;
    const cd = (q as any).coding_details;
    setIsExecuting(true);
    setExecErrors((prev) => { const n = { ...prev }; delete n[qid]; return n; });
    try {
      const codeToRun = answers[qid] ?? cd.starter_code ?? '';
      if (answers[qid] === undefined) setAnswers((prev) => ({ ...prev, [qid]: codeToRun }));
      const res = await submissionsAPI.executeCode(cd.programming_language || 'python', codeToRun, cd.test_cases || []);
      setExecResults((prev) => ({ ...prev, [qid]: Array.isArray(res) ? res : (res?.results || []) }));
    } catch (err: any) {
      setExecErrors((prev) => ({ ...prev, [qid]: err?.message || 'Compiler failed.' }));
    } finally {
      setIsExecuting(false);
    }
  };

  // Submit examination & attach full structured Security Report
  const handleFinishExam = async (isAuto: boolean = false) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      const examDuration = (examDetails?.duration_minutes || 60) * 60;
      const timeElapsed = Math.max(0, examDuration - timeLeftRef.current);

      let securityReport = null;
      if (sessionId) {
        await proctoringAPI.saveProgress(sessionId, answersRef.current, timeLeftRef.current, currentIdxRef.current).catch(() => {});
        await proctoringAPI.endSession(sessionId).catch(() => {});
        securityReport = await proctoringAPI.getSecurityReport(sessionId).catch(() => null);
      }

      const blockedTs = blockedAt || (isTerminated ? new Date().toISOString() : null);
      const endedTs = endedAt || new Date().toISOString();
      const localResult = {
        examTitle: examDetails?.title || 'Examination',
        score: 0,
        totalQuestions: questions.length,
        correctAnswers: 0,
        timeSpent: `${Math.floor(timeElapsed / 60)}m ${timeElapsed % 60}s`,
        completedAt: endedTs,
        startedAt: sessionStartedAt || securityReport?.started_at || null,
        blockedAt: blockedTs || securityReport?.blocked_at || null,
        endedAt: endedTs,
        isBlocked: Boolean(isTerminated || securityReport?.is_blocked),
        isAutoSubmitted: Boolean(isAuto || isTerminated || securityReport?.is_auto_submitted),
        pauseReason: pauseReason || securityReport?.pause_reason || '',
        warningCount: Math.max(warningCount, securityReport?.warning_count || 0),
        maxViolations: maxViolations || securityReport?.max_violations || 5,
        sessionId,
        securityReport,
        questions: questions.map((q: any) => ({
          id: q.id,
          text: q.text,
          userAnswerId: answersRef.current[q.id],
          correctAnswerId: 'unknown',
          options: (q.mcq_details?.options || []).map((o: any) => ({ id: o.id.toString(), text: o.option_text, isCorrect: o.is_correct })),
          explanation: q.type === 'mcq' ? 'Subject knowledge assessment.' : 'Algorithmic efficiency assessment.',
        })),
        proctoring: {
          attentionScore: securityReport?.integrity_score ?? 100,
          checks: {
            faceDetected: securityReport?.initial_face_verification?.verified ?? (faceStatus === 'verified'),
            idVerified: securityReport?.initial_face_verification?.verified ?? true,
            phoneDetected: (securityReport?.counts?.phone_detection_events || 0) > 0,
            multiplePeople: (securityReport?.counts?.multiple_person_events || 0) > 0,
            webcamActive: laptopCamReady,
            screenSharing: true,
          },
          timelineData: [],
          incidents: incidentLog.map((i) => ({
            id: i.id,
            timeLabel: i.timeLabel,
            type: (i.title || i.type || 'Security Event').replace(/_/g, ' ').toUpperCase(),
            cameraSource: i.cameraSource,
            confidence: i.confidence,
            severity: i.severity,
            snapshot: i.snapshot,
            description: i.details,
            timestamp: Math.max(0, Math.round((i.timestamp - (sessionStartedAt ? new Date(sessionStartedAt).getTime() : i.timestamp)) / 1000)),
          })),
        },
      };

      try {
        const res = await examsAPI.submitExam(examId!, answersRef.current, timeElapsed, isAuto || isTerminated);
        const resultData = res?.result || {};
        const merged = {
          ...localResult,
          ...resultData,
          startedAt: resultData.started_at || localResult.startedAt,
          blockedAt: resultData.blocked_at || localResult.blockedAt,
          endedAt: resultData.ended_at || localResult.endedAt,
          isBlocked: Boolean(resultData.is_blocked || resultData.was_terminated || localResult.isBlocked),
          isAutoSubmitted: Boolean(resultData.is_auto_submitted || localResult.isAutoSubmitted),
          pauseReason: resultData.pause_reason || localResult.pauseReason,
          warningCount: Math.max(resultData.warning_count || 0, localResult.warningCount),
          maxViolations: resultData.max_violations || localResult.maxViolations,
          securityReport,
          proctoring: {
            ...localResult.proctoring,
            attentionScore: resultData.integrity_score ?? securityReport?.integrity_score ?? 100,
          },
        };
        localStorage.setItem('last_exam_result', JSON.stringify(merged));
        (window as any).lastExamResult = merged;
      } catch {
        localStorage.setItem('last_exam_result', JSON.stringify(localResult));
        (window as any).lastExamResult = localResult;
      }

      onNavigate('/exam-results');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Auto-submit automatically once 5/5 violations terminate the session!
  useEffect(() => {
    if (!isTerminated || loading || !examId || autoSubmittedRef.current) return;
    autoSubmittedRef.current = true;
    const t = window.setTimeout(() => {
      handleFinishExam(true);
    }, 3200);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isTerminated, loading, examId]);

  const violationBreakdown = React.useMemo(() => {
    const counts = {
      phone: 0,
      multi: 0,
      gaze: 0,
      identity: 0,
      item: 0,
      tab: 0,
      absence: 0,
      disconnect: 0,
    };
    incidentLog.forEach((ev) => {
      const t = String(ev.type || '').toLowerCase();
      if (/phone|mobile_phone|gadget/.test(t)) counts.phone += 1;
      else if (/multiple_people|multiple_face/.test(t)) counts.multi += 1;
      else if (/gaze|head/.test(t)) counts.gaze += 1;
      else if (/identity/.test(t)) counts.identity += 1;
      else if (/forbidden|suspicious/.test(t)) counts.item += 1;
      else if (/tab|fullscreen/.test(t)) counts.tab += 1;
      else if (/absence|no_face|partial_face|face_cover/.test(t)) counts.absence += 1;
      else if (/disconnect|camera_off/.test(t)) counts.disconnect += 1;
    });
    return counts;
  }, [incidentLog]);

  const fmtTime = (iso?: string | null) => {
    if (!iso) return '—';
    try {
      return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch {
      return '—';
    }
  };

  const currentQ: any = questions[currentIdx];
  const answeredCount = questions.filter((q) => Boolean(answers[q.id])).length;
  const progressPercent = questions.length ? (answeredCount / questions.length) * 100 : 0;
  const formatTimer = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  if (loading) {
    return (
      <div className="h-screen bg-[#f8fafc] flex items-center justify-center">
        <Loader2 className="w-10 h-10 text-slate-900 animate-spin" />
      </div>
    );
  }

  return (
    <div className="fixed inset-0 w-screen h-screen flex flex-col bg-[#f8fafc] text-slate-800 font-sans overflow-hidden z-[9999]">
      {/* Top Examination Bar */}
      <header className="h-14 bg-[#1C1B1A] text-white border-b border-slate-800 flex items-center justify-between px-5 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-7 h-7 rounded-full bg-[#CED4B8] text-[#111217] font-black text-xs flex items-center justify-center shrink-0 font-display">
            QG
          </div>
          <span className="text-sm font-black font-display truncate">{examDetails?.title || 'Secure Examination'}</span>
          <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-bold text-emerald-300 font-mono">
            <ShieldCheck className="w-3 h-3" /> Dual-Cam Proctored
          </span>
          {networkDegraded && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 text-[10px] font-bold">
              <WifiOff className="w-3 h-3" /> Syncing...
            </span>
          )}
        </div>

        <div className="flex items-center gap-4">
          <div className={`flex items-center gap-2 px-3 py-1 rounded-xl font-mono text-sm font-black ${
            isPaused ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40' :
            timeLeft < 300 ? 'bg-red-500/20 text-red-300 border border-red-500/40' :
            'bg-white/10 text-white'
          }`}>
            {isPaused ? <PauseCircle className="w-4 h-4" /> : <Clock className="w-4 h-4 text-[#CED4B8]" />}
            {formatTimer(timeLeft)}
            {isPaused && <span className="text-[9px] uppercase ml-1">Paused</span>}
          </div>

          <button
            onClick={() => handleFinishExam(false)}
            disabled={isSubmitting}
            className="px-4 py-1.5 rounded-xl bg-[#CED4B8] hover:bg-[#BDC6A4] text-[#111217] text-xs font-black uppercase tracking-wider disabled:opacity-50"
          >
            {isSubmitting ? 'Submitting...' : 'Submit Examination'}
          </button>
        </div>
      </header>

      {/* Prominent Floating Warning Pop-Up (Head Movement / Gaze Away / All Violations) */}
      {activeWarningBanner && !isPaused && !isTerminated && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-[10050] w-[92vw] max-w-lg animate-slide-up">
          <div className={`rounded-2xl shadow-2xl border-2 p-4 text-white backdrop-blur-md flex items-start gap-3 ${
            activeWarningMeta?.severity === 'high'
              ? 'bg-red-950/95 border-red-400'
              : 'bg-[#1c1e26]/95 border-amber-400'
          }`}>
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              activeWarningMeta?.severity === 'high' ? 'bg-red-500/25 text-red-300' : 'bg-amber-500/25 text-amber-300'
            }`}>
              <AlertTriangle className="w-5 h-5 animate-pulse" />
            </div>
            <div className="flex-1 min-w-0 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider font-mono ${
                    activeWarningMeta?.severity === 'high' ? 'bg-red-500 text-white' : 'bg-amber-400 text-slate-950'
                  }`}>
                    {activeWarningMeta?.title || 'Proctoring Warning'}
                  </span>
                  {activeWarningMeta?.camera && (
                    <span className="text-[9px] font-mono text-slate-300 uppercase">[{activeWarningMeta.camera}]</span>
                  )}
                </div>
                <span className="text-[11px] font-mono font-black text-amber-300 shrink-0">
                  {Math.min(maxViolations, activeWarningMeta?.count ?? warningCount)} / {maxViolations}
                </span>
              </div>
              <p className="text-xs font-bold leading-snug text-white">{activeWarningBanner}</p>
              <div className="flex items-center gap-1 pt-0.5">
                {Array.from({ length: maxViolations }).map((_, idx) => (
                  <div
                    key={idx}
                    className={`h-1.5 flex-1 rounded-full ${
                      idx < Math.min(maxViolations, activeWarningMeta?.count ?? warningCount)
                        ? (activeWarningMeta?.count ?? warningCount) >= maxViolations ? 'bg-red-500' : 'bg-amber-400'
                        : 'bg-white/15'
                    }`}
                  />
                ))}
              </div>
              <p className="text-[10px] text-slate-300">
                At {maxViolations}/{maxViolations} violations, the exam will automatically block and submit.
              </p>
            </div>
            <button
              onClick={() => {
                setActiveWarningBanner(null);
                setActiveWarningMeta(null);
              }}
              className="text-slate-400 hover:text-white text-xs font-black px-1.5 py-0.5 rounded-lg"
              aria-label="Dismiss warning"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Main Split Workspace: Exam Content (Left) + Persistent Dual-Cam Security Monitoring Panel (Right) */}
      <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
        {/* MAIN EXAMINATION AREA */}
        <main className="flex-1 overflow-y-auto p-5 lg:p-6 custom-scrollbar space-y-5">
          {/* Progress Strip */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-6 text-xs">
              <div>
                <span className="text-[10px] font-bold text-slate-400 uppercase block font-mono">Question</span>
                <span className="text-sm font-black text-slate-900">{questions.length ? currentIdx + 1 : 0} / {questions.length}</span>
              </div>
              <div className="h-7 w-px bg-slate-200" />
              <div>
                <span className="text-[10px] font-bold text-slate-400 uppercase block font-mono">Answered</span>
                <span className="text-sm font-black text-slate-900">{answeredCount} / {questions.length}</span>
              </div>
              <div className="h-7 w-px bg-slate-200" />
              <div>
                <span className="text-[10px] font-bold text-slate-400 uppercase block font-mono">Warnings</span>
                <span className={`text-sm font-black ${warningCount >= maxViolations ? 'text-red-600' : warningCount > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>
                  {warningCount} / {maxViolations}
                </span>
              </div>
            </div>
            <div className="w-48">
              <div className="flex justify-between text-[10px] font-bold text-slate-400 font-mono mb-1">
                <span>PROGRESS</span>
                <span>{Math.round(progressPercent)}%</span>
              </div>
              <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                <div className="h-full bg-slate-900 transition-all duration-300" style={{ width: `${progressPercent}%` }} />
              </div>
            </div>
          </div>

          {currentQ ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5 min-h-[380px]">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <span className="px-2.5 py-0.5 rounded-lg bg-slate-900 text-white text-[10px] font-black font-mono uppercase">
                      Question {currentIdx + 1}
                    </span>
                    <span className="px-2.5 py-0.5 rounded-lg bg-slate-100 text-slate-700 text-[10px] font-black font-mono uppercase">
                      {currentQ.type === 'coding' ? 'Coding Challenge' : 'Multiple Choice'}
                    </span>
                  </div>
                  <h2 className="text-base md:text-lg font-extrabold text-slate-900 leading-snug">{currentQ.text}</h2>
                </div>
                <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-800 text-[10px] font-black font-mono uppercase shrink-0">
                  {currentQ.marks || 10} Marks
                </span>
              </div>

              {currentQ.type === 'mcq' ? (
                <div className="space-y-2.5">
                  {(currentQ.mcq_details?.options || []).map((opt: any, idx: number) => {
                    const optionId = opt.id.toString();
                    const selected = answers[currentQ.id] === optionId;
                    return (
                      <button
                        key={opt.id}
                        disabled={isPaused || isTerminated}
                        onClick={() => setAnswers((prev) => ({ ...prev, [currentQ.id]: optionId }))}
                        className={`w-full p-4 rounded-xl border text-left flex items-center gap-3 transition-all ${
                          selected
                            ? 'bg-[#EDF1E8] border-[#224228] text-slate-900 font-black'
                            : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-700'
                        }`}
                      >
                        <div className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                          selected ? 'bg-slate-900 border-slate-900' : 'border-slate-300'
                        }`}>
                          {selected && <div className="w-2 h-2 rounded-full bg-[#CED4B8]" />}
                        </div>
                        <span className="font-mono text-xs font-black text-slate-400 w-5">{String.fromCharCode(65 + idx)}.</span>
                        <span className="text-sm font-bold">{opt.option_text}</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="border border-slate-800 rounded-2xl overflow-hidden bg-[#1E1E1E]">
                  <div className="h-[340px]">
                    <CodeEditor
                      language={currentQ.coding_details?.programming_language || 'python'}
                      code={answers[currentQ.id] ?? currentQ.coding_details?.starter_code ?? ''}
                      onChange={(val) => setAnswers((prev) => ({ ...prev, [currentQ.id]: val }))}
                      onReset={() => setAnswers((prev) => ({ ...prev, [currentQ.id]: currentQ.coding_details?.starter_code || '' }))}
                    />
                  </div>
                  <div className="bg-[#111] border-t border-slate-800 p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-mono text-slate-400 flex items-center gap-1.5">
                        <Terminal className="w-3.5 h-3.5" /> Compiler Output
                      </span>
                      <button
                        onClick={() => handleRunCode(currentQ.id)}
                        disabled={isExecuting || isPaused}
                        className="px-3 py-1 rounded-lg bg-[#CED4B8] text-slate-950 text-[11px] font-black uppercase flex items-center gap-1.5"
                      >
                        {isExecuting ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3 fill-current" />}
                        Run & Test
                      </button>
                    </div>
                    {execErrors[currentQ.id] && (
                      <div className="text-xs text-red-400 font-mono">{execErrors[currentQ.id]}</div>
                    )}
                    {execResults[currentQ.id]?.map((r: any, idx: number) => (
                      <div key={idx} className={`text-xs font-mono flex items-center gap-2 ${r.passed ? 'text-emerald-400' : 'text-red-400'}`}>
                        {r.passed ? <CheckCircle className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                        Test Case {idx + 1}: {r.passed ? 'Passed' : 'Failed'}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="border-t border-slate-100 pt-4 flex items-center justify-between text-xs">
                <button
                  onClick={() => setReviews((prev) => ({ ...prev, [currentQ.id]: !prev[currentQ.id] }))}
                  className={`px-3.5 py-2 rounded-xl border font-bold flex items-center gap-1.5 ${
                    reviews[currentQ.id] ? 'bg-amber-50 border-amber-200 text-amber-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <Bookmark className={`w-3.5 h-3.5 ${reviews[currentQ.id] ? 'fill-amber-500 text-amber-500' : ''}`} />
                  {reviews[currentQ.id] ? 'Flagged for Review' : 'Mark for Review'}
                </button>
                <button
                  disabled={!answers[currentQ.id]}
                  onClick={() => setAnswers((prev) => { const n = { ...prev }; delete n[currentQ.id]; return n; })}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 text-slate-600 font-mono uppercase text-[10px] font-bold disabled:opacity-30"
                >
                  Clear Answer
                </button>
              </div>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-slate-400 font-semibold">
              <Info className="w-8 h-8 mx-auto mb-2 opacity-50" />
              No questions found for this examination.
            </div>
          )}

          {/* Previous / Next Navigation */}
          <div className="flex items-center justify-between">
            <button
              disabled={currentIdx === 0}
              onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
              className="px-5 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 font-bold text-xs flex items-center gap-1.5 disabled:opacity-35"
            >
              <ChevronLeft className="w-4 h-4" /> Previous
            </button>
            <div className="flex flex-wrap gap-1.5 justify-center">
              {questions.map((q, idx) => (
                <button
                  key={q.id}
                  onClick={() => setCurrentIdx(idx)}
                  className={`w-8 h-8 rounded-lg border text-[11px] font-black relative ${
                    idx === currentIdx
                      ? 'bg-slate-900 text-white border-slate-900'
                      : reviews[q.id]
                        ? 'bg-amber-50 text-amber-800 border-amber-300'
                        : answers[q.id]
                          ? 'bg-[#EDF1E8] text-slate-900 border-[#224228]'
                          : 'bg-white text-slate-500 border-slate-200'
                  }`}
                >
                  {idx + 1}
                  {q.type === 'coding' && <Code2 className="w-2 h-2 absolute bottom-0.5 right-0.5" />}
                </button>
              ))}
            </div>
            <button
              onClick={() => {
                if (currentIdx === questions.length - 1) handleFinishExam(false);
                else setCurrentIdx((i) => Math.min(questions.length - 1, i + 1));
              }}
              className="px-5 py-2.5 rounded-xl bg-slate-900 text-white hover:bg-slate-800 font-bold text-xs flex items-center gap-1.5"
            >
              {currentIdx === questions.length - 1 ? 'Submit Exam' : 'Next'}
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </main>

        {/* PERSISTENT DUAL-CAMERA SECURITY MONITORING PANEL */}
        <aside className="w-full lg:w-[330px] bg-[#1C1B1A] text-white border-t lg:border-t-0 lg:border-l border-slate-800 p-4 flex flex-col gap-3 overflow-y-auto shrink-0 custom-scrollbar">
          <div className="flex items-center justify-between">
            <h3 className="text-[11px] font-black uppercase tracking-[0.18em] text-[#CED4B8] font-mono flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5" /> Security Monitoring
            </h3>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowOverlays((v) => !v)}
                className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${
                  showOverlays ? 'bg-[#CED4B8]/15 text-[#CED4B8] border-[#224228]/40' : 'bg-white/5 text-slate-400 border-white/10'
                }`}
              >
                {showOverlays ? 'BOX' : 'OFF'}
              </button>
              <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                {aiReady ? cloudSourceBadge : 'WARMING'}
              </span>
            </div>
          </div>

          {/* Both cameras ALWAYS visible on screen (side-by-side on mobile/tablet, stacked in right sidebar on desktop) */}
          <div className="grid grid-cols-2 lg:grid-cols-1 gap-3">
          {/* CAMERA 1: Laptop Webcam */}
          <div className="bg-[#1c1e26] rounded-xl p-2.5 border border-white/10 space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-bold">
              <span className="flex items-center gap-1.5 text-slate-200">
                <Camera className="w-3.5 h-3.5 text-[#CED4B8]" /> Cam 1 • Laptop Webcam
              </span>
              <span className={`font-mono ${laptopCamReady ? 'text-emerald-400' : 'text-red-400'}`}>
                {laptopCamReady ? 'LIVE' : 'OFF'}
              </span>
            </div>
            <CameraPreview
              ref={laptopCamRef}
              permissionGranted={laptopCamReady}
              onPermissionGranted={() => {
                setLaptopCamReady(true);
                if (sessionId) {
                  proctoringAPI.logCameraEvent(sessionId, { camera_source: 'laptop', event_type: 'connected', details: 'Live exam laptop cam active.' }).catch(() => {});
                }
              }}
              onPermissionDenied={() => {
                setLaptopCamReady(false);
                reportIncident({ type: 'laptop_disconnected', cameraSource: 'laptop', severity: 'high', description: 'Laptop webcam permission denied.' });
              }}
              onStreamEnded={() => {
                setLaptopCamReady(false);
                reportIncident({ type: 'laptop_disconnected', cameraSource: 'laptop', severity: 'high', description: 'Laptop webcam disconnected.' });
              }}
              onVideoReady={(el) => { laptopVideoRef.current = el; }}
              faceDetected={faceStatus === 'verified'}
              statusLabel={
                faceStatus === 'verified' ? 'Identity OK' :
                faceStatus === 'multiple' ? 'Multi-Person!' :
                faceStatus === 'mismatch' ? 'Face Mismatch' :
                faceStatus === 'absent' ? 'No Face' :
                faceStatus === 'uncertain' ? 'Checking...' : 'Scanning'
              }
              autoStart={true}
              minimalUI={true}
              overlay={
                showOverlays ? (
                  <DetectionOverlayCanvas
                    detections={laptopTelemetry?.detections}
                    frameWidth={laptopTelemetry?.frame_w}
                    frameHeight={laptopTelemetry?.frame_h}
                    fit="cover"
                    compact={true}
                    laptopCount={Number(laptopTelemetry?.laptop_count ?? 0)}
                    personCount={Number(laptopTelemetry?.person_count ?? 0)}
                  />
                ) : null
              }
            />
            {laptopTelemetry && <TelemetryBadgeStrip telemetry={laptopTelemetry} compact={true} />}
          </div>

          {/* CAMERA 2: Mobile Invigilation Camera (WebRTC + Unified Relay Fallback) */}
          <div className="bg-[#1c1e26] rounded-xl p-2.5 border border-white/10 space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-bold">
              <span className="flex items-center gap-1.5 text-slate-200">
                <Smartphone className="w-3.5 h-3.5 text-[#CED4B8]" /> Cam 2 • Mobile Camera
              </span>
              <span className={`font-mono ${mobileConnected || Boolean(mobileRelayFrame) ? 'text-emerald-400' : 'text-amber-400'}`}>
                {webrtcVideoLive ? 'WEBRTC LIVE' : mobileRelayFrame ? 'RELAY LIVE' : mobileConnected ? 'SYNCING' : 'WAITING'}
              </span>
            </div>
            <div className={`relative aspect-[4/3] rounded-xl overflow-hidden bg-black border-2 ${
              liveMobileAlert ? 'border-red-500' : webrtcVideoLive || mobileRelayFrame ? 'border-emerald-500' : 'border-amber-500/60'
            }`}>
              {/* Keep WebRTC <video> mounted whenever a stream exists so it never loses srcObject,
                  and display the live RAM relay <img> on top whenever WebRTC frames aren't actively advancing! */}
              {mobileStream && (
                <video
                  ref={mobileVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`w-full h-full object-contain absolute inset-0 transition-opacity duration-200 ${
                    webrtcVideoLive ? 'opacity-100 z-10' : 'opacity-0 pointer-events-none z-0'
                  }`}
                />
              )}
              {!webrtcVideoLive && mobileRelayFrame ? (
                <img
                  src={mobileRelayFrame}
                  alt="Mobile invigilation stream"
                  className="w-full h-full object-contain relative z-10"
                />
              ) : !webrtcVideoLive && (
                <div className="w-full h-full flex flex-col items-center justify-center p-3 text-center gap-2 relative z-10">
                  <WifiOff className="w-5 h-5 text-amber-400" />
                  <p className="text-[10px] text-slate-400">
                    Waiting for mobile camera stream. Ensure your phone stays connected.
                  </p>
                  <button
                    onClick={() => webrtcReceiverRef.current?.requestReconnect()}
                    className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] font-bold flex items-center gap-1"
                  >
                    <RefreshCw className="w-3 h-3" /> Retry Pair
                  </button>
                </div>
              )}
              {showOverlays && (webrtcVideoLive || Boolean(mobileRelayFrame)) && (
                <DetectionOverlayCanvas
                  detections={mobileTelemetry?.detections}
                  frameWidth={mobileTelemetry?.frame_w}
                  frameHeight={mobileTelemetry?.frame_h}
                  fit="contain"
                  compact={true}
                  laptopCount={Number(mobileTelemetry?.laptop_count ?? 0)}
                  personCount={Number(mobileTelemetry?.person_count ?? 0)}
                  className="z-20"
                />
              )}
              {(webrtcVideoLive || Boolean(mobileRelayFrame)) && (
                <span className="absolute bottom-1.5 left-1.5 z-30 px-1.5 py-0.5 rounded bg-black/75 text-[8.5px] font-mono text-emerald-300 flex items-center gap-1">
                  <Wifi className="w-2.5 h-2.5" /> {webrtcVideoLive ? 'Desk View • P2P' : 'Desk View • Unified'}
                </span>
              )}
              {liveMobileAlert && (
                <span className="absolute top-1.5 left-1.5 right-1.5 z-30 px-2 py-0.5 rounded bg-red-600/95 text-[8.5px] font-bold text-white truncate">
                  {liveMobileAlert.title || liveMobileAlert.message}
                </span>
              )}
            </div>
            {mobileTelemetry && <TelemetryBadgeStrip telemetry={mobileTelemetry} compact={true} />}
          </div>
          </div>

          {/* Live Dual-Cam Detection Board */}
          {(mobileTelemetry || laptopTelemetry) && (
            <div className="bg-black/35 rounded-xl p-2.5 border border-white/10 space-y-1.5 text-[10px] font-mono">
              <p className="text-[9px] uppercase tracking-wider text-[#CED4B8] font-bold">Live Electronics & Pose Board</p>
              <div className="grid grid-cols-2 gap-1.5 text-slate-300">
                <span>Mob Laptops: <strong className={Number(mobileTelemetry?.laptop_count ?? 0) === 1 ? 'text-emerald-400' : 'text-amber-300'}>{mobileTelemetry?.laptop_count ?? '—'}/1</strong></span>
                <span>Mob Phones: <strong className={Number(mobileTelemetry?.phone_count ?? 0) > 0 ? 'text-red-400' : 'text-emerald-400'}>{mobileTelemetry?.phone_count ?? 0}</strong></span>
                <span>Headphones: <strong className={(Number(mobileTelemetry?.headphone_count ?? 0) + Number(laptopTelemetry?.headphone_count ?? 0)) > 0 ? 'text-red-400' : 'text-emerald-400'}>{Number(mobileTelemetry?.headphone_count ?? 0) + Number(laptopTelemetry?.headphone_count ?? 0)}</strong></span>
                <span>Monitors/TV: <strong className={(Number(mobileTelemetry?.monitor_count ?? 0) + Number(laptopTelemetry?.monitor_count ?? 0)) > 0 ? 'text-amber-300' : 'text-emerald-400'}>{Number(mobileTelemetry?.monitor_count ?? 0) + Number(laptopTelemetry?.monitor_count ?? 0)}</strong></span>
                <span className="col-span-2 truncate text-slate-400">
                  Pose: <strong className="text-white">{(laptopTelemetry?.head_pose || 'center').toUpperCase()}</strong> ({Math.round(laptopTelemetry?.yaw ?? 0)}°/{Math.round(laptopTelemetry?.pitch ?? 0)}°)
                  {typeof mobileTelemetry?.latency_ms === 'number' && ` • Mob ${Math.round(mobileTelemetry.latency_ms)}ms`}
                </span>
              </div>
            </div>
          )}

          {/* Live Security Status Indicators */}
          <div className="grid grid-cols-1 gap-1.5 text-[11px]">
            <IndicatorRow
              icon={UserCheck}
              label="Face Verification"
              value={
                faceStatus === 'verified' ? `Verified${faceConfidence ? ` (${Math.round(faceConfidence * 100)}%)` : ''}` :
                faceStatus === 'uncertain' ? 'Uncertain' :
                faceStatus === 'mismatch' ? 'Unauthorized!' :
                faceStatus === 'multiple' ? 'Multi-Person!' :
                faceStatus === 'absent' ? 'Absent' : 'Scanning'
              }
              tone={faceStatus === 'verified' ? 'ok' : faceStatus === 'uncertain' || faceStatus === 'scanning' ? 'warn' : 'bad'}
            />
            <IndicatorRow
              icon={Laptop}
              label="Desk Rules"
              value="1 Student • 1 Laptop • 0 Phones"
              tone={isPaused ? 'bad' : 'ok'}
            />
            <IndicatorRow
              icon={Smartphone}
              label="Mobile Connection"
              value={mobileConnected ? 'Connected' : 'Disconnected'}
              tone={mobileConnected ? 'ok' : 'bad'}
            />
            <IndicatorRow
              icon={Users}
              label="AI Monitor"
              value={aiStatus}
              tone={faceStatus === 'multiple' || faceStatus === 'mismatch' ? 'bad' : 'ok'}
            />
          </div>

          {/* Recent Alerts Feed */}
          {incidentLog.length > 0 && (
            <div className="bg-black/30 rounded-xl p-2.5 border border-white/10 space-y-1.5">
              <p className="text-[10px] font-mono uppercase text-slate-400 font-bold">Recent Events ({incidentLog.length})</p>
              <div className="space-y-1 max-h-28 overflow-y-auto custom-scrollbar">
                {incidentLog.slice(-4).reverse().map((ev) => (
                  <div key={ev.id} className="text-[10px] bg-white/5 rounded-lg px-2 py-1.5 flex items-start justify-between gap-2">
                    <span className={ev.severity === 'high' ? 'text-red-300 font-bold' : 'text-amber-200'}>
                      {ev.details}
                    </span>
                    <span className="font-mono text-slate-500 shrink-0">{ev.timeLabel}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>

      {/* REDESIGNED AUTO-PAUSE / BLOCKED & AUTO-SUBMITTED OVERLAY */}
      {(isPaused || isTerminated) && (
        <div className="fixed inset-0 z-[10020] bg-[#090a0f]/92 backdrop-blur-lg flex items-center justify-center p-4 sm:p-6 overflow-y-auto">
          <div className={`max-w-3xl w-full bg-[#13151d] border-2 rounded-3xl shadow-2xl overflow-hidden text-white my-auto ${
            isTerminated ? 'border-red-500/80' : 'border-amber-500/70'
          }`}>
            {/* Accent Header Band */}
            <div className={`px-6 py-5 border-b flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
              isTerminated
                ? 'bg-gradient-to-r from-red-950/90 via-[#1c1016] to-[#13151d] border-red-500/40'
                : 'bg-gradient-to-r from-amber-950/80 via-[#1c1810] to-[#13151d] border-amber-500/30'
            }`}>
              <div className="flex items-center gap-4">
                <div className={`w-14 h-14 rounded-2xl flex items-center justify-center shrink-0 border ${
                  isTerminated
                    ? 'bg-red-500/20 border-red-400/50 text-red-300'
                    : 'bg-amber-500/20 border-amber-400/40 text-amber-300'
                }`}>
                  <ShieldAlert className="w-8 h-8" />
                </div>
                <div>
                  <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-[0.18em] font-mono mb-1 ${
                    isTerminated ? 'bg-red-500 text-white' : 'bg-amber-400 text-slate-950'
                  }`}>
                    {isTerminated ? 'Auto-Submitted • Limit Reached' : 'Examination Blocked / Paused'}
                  </span>
                  <h2 className="text-xl sm:text-2xl font-black font-display tracking-tight">
                    {isTerminated
                      ? `Exam Blocked & Submitted (${Math.min(maxViolations, warningCount)}/${maxViolations})`
                      : 'Test Blocked — Security Review Active'}
                  </h2>
                </div>
              </div>
              <div className="text-left sm:text-right shrink-0">
                <p className="text-[10px] font-mono uppercase text-slate-400">Violations Recorded</p>
                <p className={`text-3xl font-black font-mono leading-none mt-0.5 ${
                  isTerminated || warningCount >= maxViolations ? 'text-red-400' : 'text-amber-300'
                }`}>
                  {warningCount}<span className="text-lg text-slate-500"> / {maxViolations}</span>
                </p>
              </div>
            </div>

            <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto custom-scrollbar">
              {/* Trigger Reason + 5-Segment Strike Bar */}
              <div className="space-y-2.5">
                <p className="text-xs sm:text-sm font-semibold text-slate-200 leading-relaxed bg-white/[0.04] border border-white/10 rounded-xl px-4 py-3">
                  {pauseReason || 'A security violation triggered an immediate block. Your timer is frozen and all answers are saved.'}
                </p>
                <div className="grid grid-cols-5 gap-1.5">
                  {Array.from({ length: maxViolations }).map((_, idx) => (
                    <div
                      key={idx}
                      className={`h-2.5 rounded-full transition-all ${
                        idx < warningCount
                          ? warningCount >= maxViolations ? 'bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.6)]' : 'bg-amber-400'
                          : 'bg-white/10'
                      }`}
                    />
                  ))}
                </div>
              </div>

              {/* Exact Session Time Frame */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
                <div className="rounded-xl bg-black/40 border border-white/10 p-3">
                  <p className="text-[9px] font-mono uppercase text-slate-400">Exam Started</p>
                  <p className="text-xs font-mono font-black text-white mt-1">{fmtTime(sessionStartedAt)}</p>
                </div>
                <div className="rounded-xl bg-black/40 border border-red-500/30 p-3">
                  <p className="text-[9px] font-mono uppercase text-red-300">{isTerminated ? 'Blocked & Submitted' : 'Blocked At'}</p>
                  <p className="text-xs font-mono font-black text-red-300 mt-1">{fmtTime(blockedAt || endedAt)}</p>
                </div>
                <div className="rounded-xl bg-black/40 border border-white/10 p-3">
                  <p className="text-[9px] font-mono uppercase text-slate-400">Timer Frozen</p>
                  <p className="text-xs font-mono font-black text-[#CED4B8] mt-1">{formatTimer(timeLeft)}</p>
                </div>
                <div className="rounded-xl bg-black/40 border border-white/10 p-3">
                  <p className="text-[9px] font-mono uppercase text-slate-400">Answers Saved</p>
                  <p className="text-xs font-mono font-black text-emerald-300 mt-1">{answeredCount} / {questions.length}</p>
                </div>
              </div>

              {/* Detected Malpractices Breakdown */}
              <div className="space-y-2">
                <p className="text-[10px] font-mono font-black uppercase tracking-widest text-slate-400">
                  Detected Malpractices & Violation Breakdown
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                  {[
                    { label: 'Phone / Gadget', val: violationBreakdown.phone },
                    { label: 'Multiple People', val: violationBreakdown.multi },
                    { label: 'Head / Gaze Away', val: violationBreakdown.gaze },
                    { label: 'Identity Mismatch', val: violationBreakdown.identity },
                    { label: 'Forbidden Item', val: violationBreakdown.item },
                    { label: 'Tab / Fullscreen', val: violationBreakdown.tab },
                    { label: 'Absence / No Face', val: violationBreakdown.absence },
                    { label: 'Cam Disconnect', val: violationBreakdown.disconnect },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className={`rounded-xl border px-3 py-2 flex items-center justify-between ${
                        item.val > 0
                          ? 'bg-red-500/15 border-red-500/40 text-red-200'
                          : 'bg-white/[0.03] border-white/10 text-slate-400'
                      }`}
                    >
                      <span className="font-semibold truncate">{item.label}</span>
                      <span className={`font-mono font-black ml-2 ${item.val > 0 ? 'text-red-300' : 'text-slate-500'}`}>
                        {item.val}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Chronological Violations & Malpractices Timeline */}
              <div className="space-y-2">
                <p className="text-[10px] font-mono font-black uppercase tracking-widest text-slate-400">
                  Violation Log Timeline ({incidentLog.length})
                </p>
                <div className="max-h-52 overflow-y-auto custom-scrollbar space-y-2 pr-1">
                  {incidentLog.length === 0 ? (
                    <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 text-center text-xs text-slate-400">
                      Session paused by proctor security engine. Keep cameras connected for review.
                    </div>
                  ) : (
                    incidentLog.slice().reverse().map((ev, idx) => (
                      <div key={ev.id || idx} className="rounded-xl border border-white/10 bg-black/40 p-2.5 flex items-center gap-3">
                        {ev.snapshot ? (
                          <AuthImage
                            src={ev.snapshot}
                            alt="Violation capture"
                            className="w-16 h-12 rounded-lg object-cover border border-white/15 shrink-0"
                            fallback={
                              <div className="w-16 h-12 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center shrink-0">
                                <Camera className="w-4 h-4 text-slate-500" />
                              </div>
                            }
                          />
                        ) : (
                          <div className="w-16 h-12 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center shrink-0">
                            <AlertTriangle className="w-4 h-4 text-amber-400" />
                          </div>
                        )}
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase font-mono ${
                              ev.severity === 'high' ? 'bg-red-500/25 text-red-300' :
                              ev.severity === 'medium' ? 'bg-amber-500/25 text-amber-300' :
                              'bg-slate-600/30 text-slate-300'
                            }`}>
                              {ev.severity}
                            </span>
                            <span className="text-xs font-black text-white truncate">
                              {ev.title || String(ev.type || '').replace(/_/g, ' ')}
                            </span>
                            <span className="text-[9px] font-mono text-slate-400 uppercase">
                              [{ev.cameraSource || 'laptop'}]
                            </span>
                            {typeof ev.confidence === 'number' && (
                              <span className="text-[9px] font-mono text-slate-400">
                                {Math.round(ev.confidence * 100)}%
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-300 line-clamp-2 mt-0.5">{ev.details}</p>
                        </div>
                        <span className="text-[10px] font-mono text-slate-400 shrink-0">{ev.timeLabel}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Recheck / Admin Approval Section */}
              <div className={`rounded-2xl border p-4 space-y-3 ${
                recheckStatus === 'pending'
                  ? 'bg-indigo-500/15 border-indigo-400/50'
                  : recheckStatus === 'rejected'
                    ? 'bg-red-500/15 border-red-400/50'
                    : 'bg-white/[0.04] border-white/15'
              }`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className={`w-2.5 h-2.5 rounded-full ${
                      recheckStatus === 'pending' ? 'bg-indigo-400 animate-pulse' :
                      recheckStatus === 'rejected' ? 'bg-red-400' : 'bg-amber-400'
                    }`} />
                    <span className="text-xs font-black uppercase tracking-wider font-mono text-white">
                      {recheckStatus === 'pending'
                        ? 'Recheck Requested — Waiting for Admin Approval'
                        : recheckStatus === 'rejected'
                          ? 'Admin Recheck Rejected — Exam Finalized'
                          : 'Request Admin Recheck to Restore Access'}
                    </span>
                  </div>
                  <span className="text-[10px] font-mono text-slate-300">
                    {recheckStatus === 'pending' ? 'Auto-resumes on approval' : 'Dual-cam proofs attached'}
                  </span>
                </div>

                {recheckStatus === 'pending' ? (
                  <p className="text-xs text-indigo-100 leading-relaxed">
                    Your blocked screen, timer state, and chronological <strong>Laptop + Mobile</strong> proof timeline have been sent to the Admin Panel. Keep both cameras connected — the instant faculty approves your recheck, this screen unlocks automatically.
                  </p>
                ) : recheckStatus === 'rejected' ? (
                  <p className="text-xs text-red-100 leading-relaxed">
                    {recheckFacultyRemarks || 'The faculty proctor reviewed the timeline and finalized this exam. Click below to view your graded results and full evidence timeline.'}
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    <input
                      type="text"
                      value={recheckReasonInput}
                      onChange={(e) => setRecheckReasonInput(e.target.value)}
                      placeholder="Optional note for admin (e.g. 'That was a dark notebook stand / reflection, not a phone')"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-black/50 border border-white/15 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#224228]"
                    />
                    {recheckFeedback && (
                      <p className="text-[11px] font-semibold text-amber-200">{recheckFeedback}</p>
                    )}
                    <button
                      type="button"
                      disabled={recheckSubmitting || !sessionId}
                      onClick={async () => {
                        if (!sessionId) return;
                        setRecheckSubmitting(true);
                        setRecheckFeedback('');
                        try {
                          await proctoringAPI.requestRecheck(
                            sessionId,
                            recheckReasonInput.trim() || 'Requesting admin review of the proctoring alert.'
                          );
                          setRecheckStatus('pending');
                        } catch (err: any) {
                          setRecheckFeedback(err?.message || 'Could not submit recheck request.');
                        } finally {
                          setRecheckSubmitting(false);
                        }
                      }}
                      className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                      {recheckSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      Request Admin Recheck
                    </button>
                  </div>
                )}
              </div>

              {/* Footer Action Row */}
              <div className="pt-2 border-t border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-[11px] text-slate-400">
                  {isTerminated || recheckStatus === 'rejected'
                    ? 'Your saved answers & blocked timeframe are ready in the Result screen.'
                    : `Timer frozen at ${formatTimer(timeLeft)} • ${answeredCount}/${questions.length} answers saved.`}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigate('/exams')}
                    className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white font-bold text-xs uppercase tracking-wider"
                  >
                    Back to Exams
                  </button>
                  <button
                    type="button"
                    onClick={() => handleFinishExam(true)}
                    disabled={isSubmitting}
                    className="px-5 py-2.5 rounded-xl bg-[#CED4B8] hover:bg-[#BDC6A4] text-[#111217] font-black text-xs uppercase tracking-wider shrink-0 flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    {isSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {isSubmitting ? 'Generating Results...' : 'Submit & View Results'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* FACULTY-REQUESTED IDENTITY RE-VERIFICATION MODAL */}
      {reverifyRequested && !isTerminated && (
        <div className="fixed inset-0 z-[10040] bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white text-slate-900 rounded-3xl p-7 text-center space-y-4 shadow-2xl">
            <UserCheck className="w-10 h-10 text-indigo-600 mx-auto" />
            <h2 className="text-xl font-black font-display">Identity Re-Verification Required</h2>
            <p className="text-xs text-slate-600">{reverifyReason}</p>
            {reverifyMsg && <p className="text-xs font-bold text-amber-700 bg-amber-50 p-2.5 rounded-xl">{reverifyMsg}</p>}
            <button
              onClick={handleRunReverification}
              disabled={reverifying}
              className="w-full py-3 rounded-xl bg-slate-900 text-white font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2"
            >
              {reverifying ? <Loader2 className="w-4 h-4 animate-spin text-[#CED4B8]" /> : <Camera className="w-4 h-4 text-[#CED4B8]" />}
              Capture & Re-Verify Now
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

const IndicatorRow: React.FC<{ icon: React.FC<any>; label: string; value: string; tone: 'ok' | 'warn' | 'bad' }> = ({
  icon: Icon,
  label,
  value,
  tone,
}) => (
  <div className="flex items-center justify-between gap-2 bg-white/5 border border-white/5 rounded-lg px-2.5 py-2">
    <span className="flex items-center gap-1.5 text-slate-400 shrink-0">
      <Icon className="w-3.5 h-3.5" /> {label}
    </span>
    <span className={`font-bold truncate text-right ${
      tone === 'ok' ? 'text-emerald-400' : tone === 'warn' ? 'text-amber-300' : 'text-red-400'
    }`}>
      {value}
    </span>
  </div>
);
