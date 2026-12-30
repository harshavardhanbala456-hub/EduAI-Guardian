import React, { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Laptop,
  Loader2,
  Lock,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  UserCheck,
  Wifi,
} from 'lucide-react';
import { CameraHandle, CameraPreview } from '../components/Proctoring/CameraPreview';
import {
  CameraTelemetry,
  DetectionOverlayCanvas,
  TelemetryBadgeStrip,
} from '../components/Proctoring/DetectionOverlayCanvas';
import { examsAPI, proctoringAPI } from '../services/apiService';
import {
  getDeviceMetadata,
  getStoredDeviceToken,
  isLikelyMobileDevice,
  storeDeviceToken,
} from '../services/deviceService';
import { analyzeFaces, captureVideoFrame } from '../services/faceAIService';
import { useAuth } from '../services/authContext';
import { AuthImage, clearAuthImageCache } from '../components/Proctoring/AuthImage';

interface ProctoringScreenProps {
  onNavigate: (path: string) => void;
}

export const ProctoringScreen: React.FC<ProctoringScreenProps> = ({ onNavigate }) => {
  const { refreshUser } = useAuth();
  const [examId, setExamId] = useState<string | null>(null);
  const [examDetails, setExamDetails] = useState<any>(null);
  const [enrollmentId, setEnrollmentId] = useState<number | null>(null);
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [policy, setPolicy] = useState<any>({
    require_mobile_camera: true,
    require_device_verification: false,
    require_face_verification: true,
    qr_token_ttl_seconds: 300,
  });

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [consentChecked, setConsentChecked] = useState(false);
  const [consentSaved, setConsentSaved] = useState(false);

  // Verification statuses (no laptop device scan prompt)
  const [laptopCamConnected, setLaptopCamConnected] = useState(false);
  const [faceEnrolled, setFaceEnrolled] = useState<boolean | null>(null);
  const [faceVerified, setFaceVerified] = useState(false);
  const [capturedFacePhoto, setCapturedFacePhoto] = useState<string | null>(null);
  const [faceMessage, setFaceMessage] = useState('Allow camera access to capture and verify your face.');
  const [faceConfidence, setFaceConfidence] = useState<number | null>(null);
  const [verifyingFace, setVerifyingFace] = useState(false);
  const [enrollingFace, setEnrollingFace] = useState(false);

  const [mobileConnected, setMobileConnected] = useState(false);
  const [mobileTransport, setMobileTransport] = useState<string>('none');
  const [mobilePreviewFrame, setMobilePreviewFrame] = useState<string | null>(null);
  const [mobileTelemetry, setMobileTelemetry] = useState<CameraTelemetry | null>(null);
  const [liveMobileAlert, setLiveMobileAlert] = useState<any>(null);
  const [qrPairUrl, setQrPairUrl] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrExpiresAt, setQrExpiresAt] = useState<number | null>(null);
  const [qrSecondsLeft, setQrSecondsLeft] = useState<number>(0);
  const [qrStatus, setQrStatus] = useState<string>('idle');
  const [qrLoading, setQrLoading] = useState(false);
  const [qrOriginIp, setQrOriginIp] = useState<string>('');
  const [currentLanIp, setCurrentLanIp] = useState<string>('');
  const isRemoteHttpsOrigin =
    typeof window !== 'undefined' &&
    window.location.protocol === 'https:' &&
    !/^(localhost|127\.0\.0\.1|0\.0\.0\.0|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(
      window.location.hostname
    );
  const [customOrigin, setCustomOrigin] = useState<string>(window.location.origin);
  const [connectionMode, setConnectionMode] = useState<'tunnel' | 'lan'>(
    isRemoteHttpsOrigin ? 'tunnel' : 'lan'
  );
  const [lanUrl, setLanUrl] = useState<string>('');
  const [publicUrl, setPublicUrl] = useState<string>(isRemoteHttpsOrigin ? window.location.origin : '');
  const [mobileOriginNote, setMobileOriginNote] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [cloudHealth, setCloudHealth] = useState<any>(null);

  const [monitoringActive, setMonitoringActive] = useState(false);
  const [startingExam, setStartingExam] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isMobile, setIsMobile] = useState(false);

  const cameraRef = useRef<CameraHandle>(null);
  const lastMobileFrameSeqRef = useRef<number>(0);
  const originAutoDetectedRef = useRef(isRemoteHttpsOrigin);
  const connectionModeRef = useRef<'tunnel' | 'lan'>(isRemoteHttpsOrigin ? 'tunnel' : 'lan');

  useEffect(() => {
    connectionModeRef.current = connectionMode;
  }, [connectionMode]);

  useEffect(() => {
    setIsMobile(isLikelyMobileDevice());
    if (sessionStorage.getItem('completed_exam_result_guard') === 'true') {
      onNavigate('/exams');
      return;
    }
    const params = new URLSearchParams(window.location.hash.split('?')[1]);
    setExamId(params.get('examId'));
    const eId = params.get('enrollmentId');
    if (eId && !isNaN(parseInt(eId, 10))) {
      setEnrollmentId(parseInt(eId, 10));
    }
  }, [onNavigate]);

  // Initialize exam details, enrollment, face enrollment status, and proctoring session
  useEffect(() => {
    if (!examId) {
      setLoading(false);
      return;
    }

    const init = async () => {
      try {
        setLoading(true);
        setLoadError(null);

        const myExams = await examsAPI.getMyExams();
        let match = myExams.find((e: any) => String(e.id) === String(examId));
        if (!match) {
          match = await examsAPI.getExam(examId);
        }
        setExamDetails(match);

        let resolvedEnrollId = enrollmentId || (match?.enrollment_id ? Number(match.enrollment_id) : null);
        if (!resolvedEnrollId) {
          const enrolled = await examsAPI.enrollInExam(examId);
          resolvedEnrollId = enrolled?.id ? Number(enrolled.id) : null;
        }
        setEnrollmentId(resolvedEnrollId);

        const [faceStatus, ch] = await Promise.all([
          proctoringAPI.getFaceIdentityStatus().catch(() => ({ enrolled: false })),
          proctoringAPI.getCloudHealth().catch(() => null),
        ]);
        setFaceEnrolled(Boolean(faceStatus?.enrolled));
        if (faceStatus?.enrolled && faceStatus?.identity?.reference_image_url) {
          setCapturedFacePhoto(faceStatus.identity.reference_image_url);
        } else {
          setCapturedFacePhoto(null);
        }
        if (ch) setCloudHealth(ch);

        if (resolvedEnrollId) {
          const session = await proctoringAPI.startSession(
            resolvedEnrollId,
            getDeviceMetadata(),
            getStoredDeviceToken()
          );
          setSessionId(session.id);
          if (session.policy) setPolicy(session.policy);
          if (session.consent_granted) {
            setConsentChecked(true);
            setConsentSaved(true);
          }
          if (session.face_verified && faceStatus?.enrolled) {
            setFaceVerified(true);
            setFaceConfidence(session.initial_face_confidence || null);
            setFaceMessage('Facial identity verified for this session.');
          } else if (!faceStatus?.enrolled) {
            setFaceVerified(false);
            setFaceMessage('No Face ID registered yet. Capture your face below to register and verify.');
          }
          if (session.mobile_camera_connected) {
            setMobileConnected(true);
            setMobileTransport(session.mobile_transport_mode || 'relay');
            setQrStatus('connected');
          }
          if (session.monitoring_active) {
            setMonitoringActive(true);
          }
        }
      } catch (err: any) {
        setLoadError(err?.message || 'Unable to load examination security verification.');
      } finally {
        setLoading(false);
      }
    };

    init();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examId]);

  // Countdown for QR token expiry
  useEffect(() => {
    if (!qrExpiresAt) return;
    const t = window.setInterval(() => {
      const left = Math.max(0, Math.floor((qrExpiresAt - Date.now()) / 1000));
      setQrSecondsLeft(left);
      if (left <= 0 && !mobileConnected) {
        setQrStatus('expired');
      }
    }, 1000);
    return () => window.clearInterval(t);
  }, [qrExpiresAt, mobileConnected]);

  // Poll backend verification status so mobile QR pairing flips green automatically in real time
  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    const poll = async () => {
      if (cancelled) return;
      try {
        const st = await proctoringAPI.getVerificationStatus(sessionId);
        if (st.policy) setPolicy(st.policy);
        setMobileConnected(Boolean(st.mobile_camera_connected));
        setMobileTransport(st.mobile_transport_mode || 'none');
        if (st.mobile_frame) {
          setMobilePreviewFrame(st.mobile_frame);
        }
        if (st.mobile_telemetry) setMobileTelemetry(st.mobile_telemetry);
        setLiveMobileAlert(st.live_mobile_alert || null);
        if (st.lan_ip) setCurrentLanIp(st.lan_ip);
        if (st.lan_url !== undefined) setLanUrl(st.lan_url || '');
        if (st.public_url && !isRemoteHttpsOrigin) setPublicUrl(st.public_url);
        if (st.mobile_note !== undefined) setMobileOriginNote(st.mobile_note || null);
        if (isRemoteHttpsOrigin) {
          setConnectionMode('tunnel');
          connectionModeRef.current = 'tunnel';
          setCustomOrigin(window.location.origin);
        } else if (!originAutoDetectedRef.current) {
          // Never leave localhost/127.0.0.1 as the QR base URL — auto-replace with detected LAN HTTPS (:3443) or tunnel origin
          const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/i.test(window.location.origin);
          const preferred = connectionModeRef.current === 'lan' ? (st.lan_url || st.recommended_mobile_origin) : st.recommended_mobile_origin;
          if (isLocal && preferred && !/localhost|127\.0\.0\.1/i.test(preferred)) {
            setCustomOrigin(preferred);
            originAutoDetectedRef.current = true;
          }
        }
        if (st.latest_pairing?.status) {
          setQrStatus(st.latest_pairing.status);
        }
        if (st.face_verified) setFaceVerified(true);
        if (st.monitoring_active) setMonitoringActive(true);
      } catch {
        // ignore transient errors
      }
      if (!cancelled) window.setTimeout(poll, 2000);
    };
    const timer = window.setTimeout(poll, 1500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [sessionId]);

  // Fast RAM-only mobile frame poller (~4–5 FPS) for smooth live preview on laptop
  useEffect(() => {
    if (!sessionId || !mobileConnected) return;
    let cancelled = false;
    const pollFrame = async () => {
      if (cancelled) return;
      const start = Date.now();
      try {
        const res = await proctoringAPI.getMobileFrame(sessionId, lastMobileFrameSeqRef.current);
        if (res && res.changed && res.frame) {
          lastMobileFrameSeqRef.current = res.seq || lastMobileFrameSeqRef.current;
          setMobilePreviewFrame(res.frame);
        }
        if (res?.mobile_telemetry) setMobileTelemetry(res.mobile_telemetry);
        setLiveMobileAlert(res?.live_mobile_alert || null);
        if (res?.lan_ip) setCurrentLanIp(res.lan_ip);
      } catch {
        // ignore transient network blips
      }
      if (!cancelled) {
        const elapsed = Date.now() - start;
        window.setTimeout(pollFrame, Math.max(80, 220 - elapsed));
      }
    };
    pollFrame();
    return () => {
      cancelled = true;
    };
  }, [sessionId, mobileConnected]);

  // Handle explicit monitoring consent
  const handleConsentToggle = async (checked: boolean) => {
    setConsentChecked(checked);
    setActionError(null);
    if (checked && sessionId) {
      try {
        await proctoringAPI.recordConsent(sessionId, true);
        setConsentSaved(true);
      } catch (err: any) {
        setActionError(err?.message || 'Failed to record consent.');
      }
    }
  };

  // Laptop camera callbacks
  const handleCameraGranted = async () => {
    setLaptopCamConnected(true);
    setActionError(null);
    if (sessionId) {
      proctoringAPI.logCameraEvent(sessionId, {
        camera_source: 'laptop',
        event_type: 'connected',
        details: 'Laptop webcam permission granted and stream active.',
      }).catch(() => {});
    }
  };

  const handleCameraDenied = async (msg: string) => {
    setLaptopCamConnected(false);
    setActionError(msg);
    if (sessionId) {
      proctoringAPI.logCameraEvent(sessionId, {
        camera_source: 'laptop',
        event_type: 'permission_denied',
        details: msg,
      }).catch(() => {});
    }
  };

  const handleCameraEnded = async () => {
    setLaptopCamConnected(false);
    if (sessionId) {
      proctoringAPI.logCameraEvent(sessionId, {
        camera_source: 'laptop',
        event_type: 'disconnected',
        details: 'Laptop webcam disconnected during pre-exam checks.',
      }).catch(() => {});
    }
  };

  // Enroll student's facial identity (only when not yet enrolled & consent given)
  const handleEnrollFaceIdentity = async () => {
    if (!consentChecked) {
      setActionError('Please grant explicit camera & biometric consent first.');
      return;
    }
    const videoEl = cameraRef.current?.videoElement;
    if (!videoEl || videoEl.readyState < 2) {
      setFaceMessage('Laptop webcam must be active first.');
      return;
    }

    setEnrollingFace(true);
    setFaceMessage('Analyzing face landmarks with MediaPipe FaceMesh...');
    try {
      const analysis = await analyzeFaces(videoEl);
      if (analysis.faceCount === 0 || !analysis.descriptor) {
        setFaceMessage('No face detected. Ensure good lighting and center your face in the frame.');
        return;
      }
      if (analysis.faceCount > 1) {
        setFaceMessage('Multiple faces detected. Only the registered student should be in front of the camera.');
        return;
      }
      const snapshot = await captureVideoFrame(videoEl, 480, 0.78, true);
      if (snapshot) setCapturedFacePhoto(snapshot);
      await proctoringAPI.registerFaceIdentity({
        consent_given: true,
        descriptor: analysis.descriptor,
        reference_image: snapshot,
      });
      clearAuthImageCache('student-reference');
      setFaceEnrolled(true);
      await refreshUser();
      if (enrollmentId && snapshot) {
        localStorage.setItem(`proctoring_reference_photo_${enrollmentId}`, snapshot);
      }
      setFaceMessage('Student face captured & encrypted! Now verifying session...');
      // Immediately verify this session against the newly registered identity
      await runFaceVerification();
    } catch (err: any) {
      setFaceMessage(err?.message || 'Face enrollment failed. Please try again.');
    } finally {
      setEnrollingFace(false);
    }
  };

  // Real AI face verification against registered identity
  const runFaceVerification = async () => {
    if (!sessionId) return;
    if (!consentChecked) {
      setActionError('Please check the explicit consent box first.');
      return;
    }
    const videoEl = cameraRef.current?.videoElement;
    if (!videoEl || videoEl.readyState < 2) {
      setFaceMessage('Start the laptop webcam first before verifying your face.');
      return;
    }

    setVerifyingFace(true);
    setActionError(null);
    setFaceMessage('Running MediaPipe FaceMesh identity verification...');
    try {
      const analysis = await analyzeFaces(videoEl);
      const snapshot = await captureVideoFrame(videoEl, 480, 0.7, true);
      const res = await proctoringAPI.verifyFace(sessionId, {
        verification_phase: 'pre_exam',
        descriptor: analysis.descriptor,
        face_count: analysis.faceCount,
        snapshot,
      });

      if (res.verified) {
        setFaceVerified(true);
        setFaceConfidence(res.confidence || res.similarity_score || 0.9);
        setFaceMessage(`Identity verified (${Math.round((res.similarity_score || 0) * 100)}% match).`);
        if (snapshot) {
          setCapturedFacePhoto(snapshot);
          if (enrollmentId) {
            localStorage.setItem(`proctoring_reference_photo_${enrollmentId}`, snapshot);
          }
        }
      } else if (res.result === 'no_face') {
        setFaceVerified(false);
        setFaceMessage('No face detected. Face the camera directly with good lighting and retry.');
      } else if (res.result === 'multiple_faces') {
        setFaceVerified(false);
        setFaceMessage('Multiple faces detected! Ensure you are alone before verifying.');
      } else if (res.result === 'uncertain') {
        setFaceVerified(false);
        setFaceMessage('Verification uncertain (angle/lighting). Center your face steadily and retry — no penalty recorded.');
      } else {
        setFaceVerified(false);
        setFaceMessage(res.message || 'Face did not match registered identity. Ensure the registered student is present.');
      }
    } catch (err: any) {
      setFaceVerified(false);
      setFaceMessage(err?.message || 'Face verification failed.');
    } finally {
      setVerifyingFace(false);
    }
  };

  // Generate unique single-use QR pairing token & render real QR code image
  const handleGenerateQR = async (overrideMode?: 'tunnel' | 'lan', overrideOrigin?: string) => {
    if (!sessionId) return;
    const modeToUse = isRemoteHttpsOrigin ? 'tunnel' : (overrideMode || connectionMode);
    const originToUse = (
      overrideOrigin ??
      (isRemoteHttpsOrigin
        ? window.location.origin
        : (modeToUse === 'lan' ? (lanUrl || customOrigin) : (publicUrl || customOrigin))) ??
      window.location.origin
    ).trim();
    setQrLoading(true);
    setActionError(null);
    try {
      const res = await proctoringAPI.generateQR(sessionId, originToUse, modeToUse);
      setQrPairUrl(res.pair_url);
      if (res.resolved_origin) {
        setCustomOrigin(res.resolved_origin);
        originAutoDetectedRef.current = true;
      }
      if (res.lan_ip) {
        setQrOriginIp(res.lan_ip);
        setCurrentLanIp(res.lan_ip);
      }
      if (res.lan_url !== undefined) setLanUrl(res.lan_url || '');
      if (res.public_url && !isRemoteHttpsOrigin) setPublicUrl(res.public_url);
      if (res.mobile_note !== undefined) setMobileOriginNote(res.mobile_note || null);
      setQrExpiresAt(new Date(res.expires_at).getTime());
      setQrSecondsLeft(res.ttl_seconds || 300);
      setQrStatus('pending');
      const dataUrl = await QRCode.toDataURL(res.pair_url, {
        width: 240,
        margin: 2,
        color: { dark: '#111217', light: '#FFFFFF' },
      });
      setQrDataUrl(dataUrl);
    } catch (err: any) {
      setActionError(err?.message || 'Failed to generate QR pairing code.');
    } finally {
      setQrLoading(false);
    }
  };

  const handleSelectConnectionMode = async (mode: 'tunnel' | 'lan') => {
    setConnectionMode(mode);
    connectionModeRef.current = mode;
    const nextOrigin =
      mode === 'lan'
        ? (lanUrl || customOrigin)
        : (isRemoteHttpsOrigin ? window.location.origin : (publicUrl || customOrigin));
    if (nextOrigin) {
      setCustomOrigin(nextOrigin);
    }
    if (sessionId && qrDataUrl) {
      await handleGenerateQR(mode, nextOrigin);
    }
  };

  const copyPairUrl = async () => {
    if (!qrPairUrl) return;
    await navigator.clipboard.writeText(qrPairUrl).catch(() => {});
    setCopiedUrl(true);
    window.setTimeout(() => setCopiedUrl(false), 2000);
  };

  const allMandatoryPassed = useMemo(() => {
    const faceGate = policy.require_face_verification ? faceVerified : true;
    const mobileGate = policy.require_mobile_camera ? mobileConnected : true;
    return consentChecked && laptopCamConnected && faceGate && mobileGate;
  }, [consentChecked, laptopCamConnected, faceVerified, mobileConnected, policy]);

  const handleStartExam = async () => {
    if (!sessionId || !allMandatoryPassed) return;
    setStartingExam(true);
    setActionError(null);
    try {
      if (!consentSaved) {
        await proctoringAPI.recordConsent(sessionId, true);
      }
      await proctoringAPI.activateMonitoring(sessionId);
      setMonitoringActive(true);

      try {
        if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
          await document.documentElement.requestFullscreen();
        }
      } catch {
        // Fullscreen request can be deferred inside LiveExam
      }

      onNavigate(`/live-exam?examId=${examId}&enrollmentId=${enrollmentId}&sessionId=${sessionId}`);
    } catch (err: any) {
      setActionError(err?.message || 'Unable to activate security monitoring. Complete all required checks.');
    } finally {
      setStartingExam(false);
    }
  };

  if (isMobile) {
    return (
      <div className="min-h-screen bg-[#1C1B1A] text-white flex flex-col items-center justify-center p-8 text-center">
        <Laptop className="w-14 h-14 text-[#CED4B8] mb-5" />
        <h1 className="text-2xl font-black font-display mb-2">Laptop Required for Examination</h1>
        <p className="text-slate-400 max-w-md text-sm">
          The laptop acts as your primary examination device. Your mobile phone is paired only as the secondary invigilation camera by scanning the QR code on your laptop screen.
        </p>
        <button
          onClick={() => onNavigate('/dashboard')}
          className="mt-6 px-5 py-3 rounded-xl bg-[#CED4B8] text-[#111217] text-xs font-black uppercase tracking-widest"
        >
          Return to Dashboard
        </button>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#f8fafc] flex items-center justify-center">
        <div className="text-center space-y-3">
          <Loader2 className="w-10 h-10 text-slate-900 animate-spin mx-auto" />
          <p className="text-xs font-black uppercase tracking-widest text-slate-500 font-mono">
            Initializing Security Verification...
          </p>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-screen bg-[#f8fafc] flex items-center justify-center p-6">
        <div className="max-w-md bg-white border border-red-200 rounded-2xl p-8 text-center shadow-sm space-y-4">
          <AlertTriangle className="w-10 h-10 text-red-500 mx-auto" />
          <h1 className="text-xl font-black font-display text-slate-900">Verification Failed to Load</h1>
          <p className="text-sm text-slate-600">{loadError}</p>
          <button
            onClick={() => onNavigate('/exams')}
            className="px-5 py-3 rounded-xl bg-slate-900 text-white text-xs font-black uppercase tracking-widest"
          >
            Back to Exams
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f8fafc] text-slate-900 font-sans flex flex-col">
      {/* Header */}
      <header className="h-16 bg-white border-b border-slate-200 flex items-center justify-between px-6 shrink-0">
        <button
          onClick={() => onNavigate('/exams')}
          className="flex items-center gap-2 text-xs font-black uppercase tracking-widest font-mono text-slate-700 hover:text-slate-950"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Exams
        </button>
        <div className="text-center">
          <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 font-mono">
            Multi-Device AI Proctoring Gate
          </p>
          <p className="text-sm font-black font-display text-slate-900">{examDetails?.title || 'Secure Examination'}</p>
        </div>
        <div className="text-right font-mono text-[10px] text-slate-500">
          <p className="font-bold">Session #{sessionId || '--'}</p>
          <p>{examDetails?.duration_minutes || 60} mins</p>
          {cloudHealth && (
            <p className={`font-bold ${cloudHealth.status === 'healthy' ? 'text-emerald-600' : 'text-amber-600'}`}>
              Cloud AI: {cloudHealth.hf_healthy ? 'HF' : ''}{cloudHealth.hf_healthy && cloudHealth.gemini_active ? '+' : ''}{cloudHealth.gemini_active ? 'Gemini' : ''}{cloudHealth.hf_latency_ms ? ` (${Math.round(cloudHealth.hf_latency_ms)}ms)` : ''}
            </p>
          )}
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-5 py-8 space-y-6">
        {/* Mandatory 4 Verification Status Strip (no laptop scan step) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <StatusPill label="Face Captured & Verified" active={faceVerified} icon={UserCheck} optional={!policy.require_face_verification} />
          <StatusPill label="Laptop Webcam Live" active={laptopCamConnected} icon={Camera} />
          <StatusPill label="Mobile Camera Connected" active={mobileConnected} icon={Smartphone} optional={!policy.require_mobile_camera} />
          <StatusPill label="Dual-Cam Monitoring Ready" active={monitoringActive || allMandatoryPassed} icon={ShieldCheck} />
        </div>

        {/* Explicit Privacy & Camera Consent Banner */}
        <div className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
          consentChecked ? 'bg-emerald-50 border-emerald-200' : 'bg-white border-slate-200'
        }`}>
          <label className="flex items-start gap-3 cursor-pointer text-xs text-slate-700 leading-relaxed">
            <input
              type="checkbox"
              checked={consentChecked}
              onChange={(e) => handleConsentToggle(e.target.checked)}
              className="w-4 h-4 mt-0.5 accent-slate-900 shrink-0"
            />
            <span>
              <strong className="text-slate-900">Explicit Camera & AI Monitoring Consent:</strong> I consent to activating my laptop webcam and mobile camera, encrypted biometric identity verification, and advisory AI monitoring during this examination. No hidden recording occurs and snapshots are accessible only to authorized faculty under configurable retention policy ({policy.data_retention_days || 30} days).
            </span>
          </label>
          <span className="shrink-0 inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider font-mono text-slate-600">
            <Lock className="w-3.5 h-3.5" /> Encrypted
          </span>
        </div>

        {actionError && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs font-bold text-red-700 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{actionError}</span>
          </div>
        )}

        {/* Dual-Camera Pre-Exam Gate Grid (No Laptop Scan Required) */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Panel 1: Laptop Webcam & Student Face Capture */}
          <section className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col gap-4 shadow-sm">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-slate-900 text-[#CED4B8] flex items-center justify-center">
                  <Camera className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-black font-display">1. Laptop Camera & Face Capture</h2>
                  <p className="text-[11px] text-slate-500">Capture your face — only you will be allowed on both cameras</p>
                </div>
              </div>
              {faceVerified && <CheckCircle2 className="w-5 h-5 text-emerald-500" />}
            </div>

            <CameraPreview
              ref={cameraRef}
              permissionGranted={laptopCamConnected}
              onPermissionGranted={handleCameraGranted}
              onPermissionDenied={handleCameraDenied}
              onStreamEnded={handleCameraEnded}
              faceDetected={faceVerified}
              statusLabel={faceVerified ? 'Face Verified' : laptopCamConnected ? 'Ready to Capture' : 'Camera Off'}
            />

            {/* Captured Face Preview Thumbnail (loaded from DB reference or live capture) */}
            {capturedFacePhoto && (
              <div className="flex items-center gap-3 p-2.5 rounded-xl bg-emerald-50 border border-emerald-200">
                <AuthImage
                  src={capturedFacePhoto}
                  alt="Registered Student Face"
                  className="w-16 h-12 rounded-lg object-cover border border-emerald-300 shrink-0"
                />
                <div className="min-w-0 text-xs">
                  <p className="font-black text-emerald-900 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" /> {faceVerified ? 'Student Face Verified' : 'Registered Face ID'}
                  </p>
                  <p className="text-[10px] text-emerald-700 leading-tight mt-0.5">
                    Encrypted reference locked for both laptop webcam and mobile camera checks.
                  </p>
                </div>
              </div>
            )}

            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs text-slate-600 space-y-1">
              <p className="font-bold text-slate-800">{faceMessage}</p>
              {faceConfidence !== null && (
                <p className="text-[10px] font-mono text-emerald-700">
                  Confidence: {Math.round(faceConfidence * 100)}%
                </p>
              )}
            </div>

            {faceEnrolled === false ? (
              <button
                onClick={handleEnrollFaceIdentity}
                disabled={!laptopCamConnected || !consentChecked || enrollingFace}
                className="mt-auto w-full py-3 rounded-xl bg-[#CED4B8] text-slate-950 font-black text-xs uppercase tracking-wider disabled:opacity-40 flex items-center justify-center gap-2"
              >
                {enrollingFace ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserCheck className="w-4 h-4" />}
                Register & Verify Face ID
              </button>
            ) : (
              <button
                onClick={runFaceVerification}
                disabled={!laptopCamConnected || !consentChecked || verifyingFace}
                className="mt-auto w-full py-3 rounded-xl bg-slate-900 text-white hover:bg-slate-800 font-black text-xs uppercase tracking-wider disabled:opacity-40 flex items-center justify-center gap-2"
              >
                {verifyingFace ? <Loader2 className="w-4 h-4 animate-spin text-[#CED4B8]" /> : <UserCheck className="w-4 h-4 text-[#CED4B8]" />}
                {faceVerified ? 'Re-Capture & Verify Face' : 'Capture & Verify Student Face'}
              </button>
            )}
          </section>

          {/* Panel 2: Mobile Camera QR Pairing & Live Preview */}
          <section className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col gap-4 shadow-sm">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-slate-900 text-[#CED4B8] flex items-center justify-center">
                  <QrCode className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-black font-display">2. Mobile Camera & Live Desk Feed</h2>
                  <p className="text-[11px] text-slate-500">Short-lived, single-use mobile camera link</p>
                </div>
              </div>
              {mobileConnected && <CheckCircle2 className="w-5 h-5 text-emerald-500" />}
            </div>

            {mobileConnected ? (
              <div className="space-y-2.5">
                {mobilePreviewFrame ? (
                  <div className={`relative rounded-2xl overflow-hidden border-2 bg-black aspect-[4/3] ${
                    liveMobileAlert ? 'border-red-500' : 'border-emerald-500'
                  }`}>
                    <img src={mobilePreviewFrame} alt="Live Mobile Camera Feed" className="w-full h-full object-contain" />
                    <DetectionOverlayCanvas
                      detections={mobileTelemetry?.detections}
                      frameWidth={mobileTelemetry?.frame_w}
                      frameHeight={mobileTelemetry?.frame_h}
                      fit="contain"
                      showCoords={true}
                      laptopCount={Number(mobileTelemetry?.laptop_count ?? 0)}
                      personCount={Number(mobileTelemetry?.person_count ?? 0)}
                    />
                    <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-full bg-black/75 text-[10px] font-bold text-emerald-300 flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                      Mobile Cam Live ({mobileTransport === 'webrtc' ? 'WebRTC' : 'Unified Relay'})
                    </span>
                    {liveMobileAlert && (
                      <div className="absolute bottom-2 left-2 right-2 px-2.5 py-1.5 rounded-xl bg-red-600/95 text-white text-[10px] font-bold flex items-center gap-1.5 shadow-lg">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{liveMobileAlert.message}</span>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-5 text-center space-y-2">
                    <Wifi className="w-10 h-10 text-emerald-600 mx-auto" />
                    <p className="text-sm font-black text-emerald-900 font-display">Mobile Camera Connected!</p>
                    <p className="text-xs text-emerald-700">
                      Live preview syncing ({mobileTransport === 'webrtc' ? 'WebRTC P2P' : 'Unified Relay'}).
                    </p>
                  </div>
                )}
                {mobileTelemetry && (
                  <div className="bg-[#1C1B1A] rounded-xl p-2 space-y-1.5">
                    <TelemetryBadgeStrip telemetry={mobileTelemetry} />
                    <p className="text-[10px] font-mono text-slate-300 truncate">{mobileTelemetry.ai_status}</p>
                  </div>
                )}
                <button
                  onClick={() => handleGenerateQR()}
                  className="w-full py-2 rounded-lg bg-white border border-emerald-300 text-emerald-800 text-[11px] font-bold"
                >
                  Re-pair Another Phone
                </button>
              </div>
            ) : qrDataUrl ? (
              <div className="flex flex-col items-center gap-3">
                <div className="p-2 bg-white rounded-2xl border-2 border-slate-900 shadow-sm">
                  <img src={qrDataUrl} alt="Mobile Pairing QR Code" className="w-44 h-44" />
                </div>
                <div className="flex items-center gap-3 text-[11px] font-mono">
                  <span className={`px-2 py-0.5 rounded-full font-bold ${
                    qrStatus === 'expired' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'
                  }`}>
                    {qrStatus === 'expired' ? 'EXPIRED' : qrStatus === 'paired' ? 'WAITING CAMERA...' : 'SCAN WITH PHONE'}
                  </span>
                  <span className="flex items-center gap-1 text-slate-500">
                    <Clock className="w-3 h-3" />
                    {Math.floor(qrSecondsLeft / 60)}:{String(qrSecondsLeft % 60).padStart(2, '0')}
                  </span>
                </div>
                <div className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-[10px] font-mono text-slate-600 break-all text-center">
                  {qrPairUrl}
                </div>
                <div className="flex items-center gap-2 w-full">
                  <button
                    onClick={copyPairUrl}
                    className="flex-1 py-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-bold flex items-center justify-center gap-1.5"
                  >
                    <Copy className="w-3 h-3" /> {copiedUrl ? 'Copied!' : 'Copy Link'}
                  </button>
                  <a
                    href={qrPairUrl || '#'}
                    target="_blank"
                    rel="noreferrer"
                    className="flex-1 py-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-bold flex items-center justify-center gap-1.5 text-slate-800"
                  >
                    <ExternalLink className="w-3 h-3" /> Open Pair Page
                  </a>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl bg-slate-50 border border-dashed border-slate-300 p-6 text-center space-y-2">
                <Smartphone className="w-8 h-8 text-slate-400 mx-auto" />
                <p className="text-xs font-semibold text-slate-600">
                  Generate a unique QR code for this exam session and scan it with your phone. Both webcam & mobile feed will stay visible on screen.
                </p>
              </div>
            )}

            {/* Mobile Camera Rules Banner */}
            <div className="grid grid-cols-3 gap-2 text-[10px] font-bold text-center">
              <div className="p-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-700">
                Registered Student Only
              </div>
              <div className="p-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-700">
                Only 1 Laptop Visible
              </div>
              <div className="p-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-700">
                No Mobile Phone Allowed
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[10px] font-black uppercase tracking-wider text-slate-400 font-mono">
                  Phone Connection Mode
                </label>
                <span className="text-[9px] font-mono font-bold text-slate-500">
                  {isRemoteHttpsOrigin
                    ? 'VERIFIED HTTPS • WI-FI & 5G'
                    : (connectionMode === 'lan' ? 'DIRECT WI-FI • LOW LATENCY' : 'HTTPS • WORKS ON 5G & WI-FI')}
                </span>
              </div>
              {isRemoteHttpsOrigin ? (
                <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-[11px] leading-snug flex items-start gap-2">
                  <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                  <span>
                    <strong>Verified HTTPS Pairing:</strong> QR codes open directly on <code className="font-mono">{window.location.origin}</code> over both <strong>Wi-Fi &amp; 5G</strong> with full camera access and no certificate warnings.
                  </span>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => handleSelectConnectionMode('tunnel')}
                      className={`py-2 px-2.5 rounded-xl border text-[11px] font-bold flex items-center justify-center gap-1.5 transition-colors ${
                        connectionMode === 'tunnel'
                          ? 'bg-slate-900 text-[#CED4B8] border-slate-900'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <ShieldCheck className="w-3.5 h-3.5" /> 5G / HTTPS Tunnel
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectConnectionMode('lan')}
                      className={`py-2 px-2.5 rounded-xl border text-[11px] font-bold flex items-center justify-center gap-1.5 transition-colors ${
                        connectionMode === 'lan'
                          ? 'bg-slate-900 text-[#CED4B8] border-slate-900'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <Wifi className="w-3.5 h-3.5" /> Same Wi-Fi (LAN IP)
                    </button>
                  </div>
                  <input
                    type="text"
                    value={customOrigin}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCustomOrigin(val);
                      if (val.trim().toLowerCase().startsWith('http://') && !/localhost|127\.0\.0\.1/i.test(val)) {
                        setConnectionMode('lan');
                      } else if (val.trim().toLowerCase().startsWith('https://')) {
                        setConnectionMode('tunnel');
                      }
                    }}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 text-[11px] font-mono text-slate-700"
                    placeholder={connectionMode === 'lan' ? (lanUrl || 'https://10.226.50.164:3443') : (publicUrl || 'https://xxxx.trycloudflare.com')}
                  />
                  {/localhost|127\.0\.0\.1/i.test(customOrigin) && (
                    <p className="text-[10px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 leading-snug">
                      <strong>Heads up:</strong> <code>localhost</code> will NOT open on a mobile phone. Click <strong>Generate QR</strong> to switch to {connectionMode === 'lan' ? (lanUrl || 'your secure LAN HTTPS URL') : 'your Cloudflare HTTPS tunnel URL'}.
                    </p>
                  )}
                  {connectionMode === 'lan' && qrOriginIp && currentLanIp && qrOriginIp !== currentLanIp && (
                    <div className="text-[10px] text-amber-950 bg-amber-100 border border-amber-400 rounded-lg px-2.5 py-2 flex items-center justify-between gap-2">
                      <span>
                        <strong>Wi-Fi IP changed</strong> ({qrOriginIp} → <code>{currentLanIp}</code>). Refresh QR to update phone link.
                      </span>
                      <button
                        type="button"
                        onClick={() => handleGenerateQR('lan', `https://${currentLanIp}:3443`)}
                        className="px-2 py-1 rounded bg-slate-900 text-[#CED4B8] font-black shrink-0"
                      >
                        Refresh
                      </button>
                    </div>
                  )}
                  {connectionMode === 'lan' && (
                    <p className="text-[10px] text-indigo-900 bg-indigo-50 border border-indigo-200 rounded-lg px-2.5 py-1.5 leading-snug">
                      <strong>Same Wi-Fi HTTPS Mode:</strong> Direct LAN speed (~2ms, zero internet lag) via <code>{lanUrl || customOrigin || 'https://<LAN-IP>:3443'}</code>. On first open, if your phone shows <em>"Your connection is not private"</em>, tap <strong>Advanced → Proceed</strong> once to unlock the camera.
                    </p>
                  )}
                  {connectionMode === 'tunnel' && !customOrigin.toLowerCase().startsWith('https://') && (
                    <p className="text-[10px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 leading-snug">
                      {mobileOriginNote || 'Click Generate QR to auto-start a free Cloudflare HTTPS tunnel so your phone camera opens on 5G or Wi-Fi without extra flags.'}
                    </p>
                  )}
                </>
              )}
            </div>

            <button
              onClick={() => handleGenerateQR()}
              disabled={qrLoading || !sessionId}
              className="mt-auto w-full py-3 rounded-xl bg-slate-900 text-white hover:bg-slate-800 font-black text-xs uppercase tracking-wider disabled:opacity-40 flex items-center justify-center gap-2"
            >
              {qrLoading ? <Loader2 className="w-4 h-4 animate-spin text-[#CED4B8]" /> : <RefreshCw className="w-4 h-4 text-[#CED4B8]" />}
              {qrDataUrl ? 'Refresh QR Code' : 'Generate Unique QR Code'}
            </button>
          </section>
        </div>

        {/* Final Gate Action */}
        <div className="bg-[#1C1B1A] text-white rounded-2xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 border border-slate-800">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.2em] text-[#CED4B8] font-mono">
              Mandatory Verification Gate
            </p>
            <h3 className="text-lg font-black font-display mt-0.5">
              {allMandatoryPassed
                ? 'All Security Checks Complete — Ready to Begin'
                : 'Complete all mandatory verification checks to unlock the examination'}
            </h3>
            <p className="text-xs text-slate-400 mt-1">
              Both laptop and mobile camera feeds will remain visible and monitored continuously throughout the exam.
            </p>
          </div>

          <button
            onClick={handleStartExam}
            disabled={!allMandatoryPassed || startingExam}
            className="shrink-0 px-8 py-4 rounded-xl bg-[#CED4B8] text-[#111217] hover:bg-[#BDC6A4] disabled:opacity-35 disabled:cursor-not-allowed font-black text-xs uppercase tracking-widest flex items-center justify-center gap-2 transition-all"
          >
            {startingExam ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
            Start Examination
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </main>
    </div>
  );
};

const StatusPill: React.FC<{ label: string; active: boolean; icon: React.FC<any>; optional?: boolean }> = ({
  label,
  active,
  icon: Icon,
  optional = false,
}) => (
  <div className={`rounded-xl border px-3 py-2.5 flex items-center gap-2.5 transition-all ${
    active
      ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
      : 'bg-white border-slate-200 text-slate-500'
  }`}>
    <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
      active ? 'bg-emerald-500 text-white' : 'bg-slate-100 text-slate-400'
    }`}>
      {active ? <CheckCircle2 className="w-4 h-4" /> : <Icon className="w-3.5 h-3.5" />}
    </div>
    <div className="min-w-0">
      <p className="text-[11px] font-black leading-tight truncate">{label}</p>
      <p className="text-[9px] font-mono uppercase tracking-wider opacity-75">
        {active ? 'Passed' : optional ? 'Optional' : 'Required'}
      </p>
    </div>
  </div>
);
