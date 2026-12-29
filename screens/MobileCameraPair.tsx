import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  AlertTriangle,
  Wifi,
  WifiOff,
  Users,
} from 'lucide-react';
import { mobilePairingAPI } from '../services/apiService';
import { getDeviceMetadata } from '../services/deviceService';
import { analyzeFaces, analyzeObjects, captureVideoFrame } from '../services/faceAIService';
import { createMobileWebRTCSender } from '../services/webrtcService';
import {
  CameraTelemetry,
  DetectionBox,
  DetectionOverlayCanvas,
  TelemetryBadgeStrip,
} from '../components/Proctoring/DetectionOverlayCanvas';

type PairStage = 'claiming' | 'consent' | 'active' | 'error' | 'ended';

export const MobileCameraPairScreen: React.FC = () => {
  const [stage, setStage] = useState<PairStage>('claiming');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [examTitle, setExamTitle] = useState<string>('Proctored Examination');
  const [studentName, setStudentName] = useState<string>('Candidate');
  const [mobileSecret, setMobileSecret] = useState<string | null>(null);
  const [consentChecked, setConsentChecked] = useState(false);

  const [cameraActive, setCameraActive] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [webrtcState, setWebrtcState] = useState<string>('connecting');
  const [isPaused, setIsPaused] = useState(false);
  const [monitoringActive, setMonitoringActive] = useState(false);
  const [pauseReason, setPauseReason] = useState('');
  const [recheckStatus, setRecheckStatus] = useState<'none' | 'pending' | 'approved' | 'rejected'>('none');
  const [warningCount, setWarningCount] = useState(0);
  const [aiStatus, setAiStatus] = useState('Monitoring student & desk rules...');
  const [extraPersonAlert, setExtraPersonAlert] = useState(false);
  const [alertMessage, setAlertMessage] = useState<string | null>(null);
  const [laptopCount, setLaptopCount] = useState<number>(0);
  const [phoneDetected, setPhoneDetected] = useState<boolean>(false);
  const [headphoneCount, setHeadphoneCount] = useState<number>(0);
  const [monitorCount, setMonitorCount] = useState<number>(0);
  const [detections, setDetections] = useState<DetectionBox[]>([]);
  const [frameSize, setFrameSize] = useState<{ w: number; h: number }>({ w: 416, h: 312 });
  const [telemetry, setTelemetry] = useState<CameraTelemetry | null>(null);
  const [showCoords, setShowCoords] = useState<boolean>(true);
  const [studentFaceStatus, setStudentFaceStatus] = useState<'checking' | 'verified' | 'mismatch' | 'multiple' | 'absent'>('checking');
  const [cloudBadge, setCloudBadge] = useState<string>('ONNX v3.2 Ready');
  const [networkOk, setNetworkOk] = useState(true);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const senderRef = useRef<{ reconnect: () => void; close: () => void } | null>(null);
  const wakeLockRef = useRef<any>(null);
  const lastEventAtRef = useRef<Record<string, number>>({});
  const lastFaceCheckRef = useRef<number>(0);
  const studentFaceStatusRef = useRef<'checking' | 'verified' | 'mismatch' | 'multiple' | 'absent'>('checking');
  const monitoringActiveRef = useRef<boolean>(false);
  const streakRef = useRef<Record<string, number>>({});
  const claimedRef = useRef(false);

  useEffect(() => {
    studentFaceStatusRef.current = studentFaceStatus;
  }, [studentFaceStatus]);

  useEffect(() => {
    monitoringActiveRef.current = monitoringActive;
  }, [monitoringActive]);

  // 1. Parse token from hash URL & atomically claim single-use QR pairing token
  useEffect(() => {
    if (claimedRef.current) return;
    claimedRef.current = true;

    const hash = window.location.hash;
    const queryStr = hash.includes('?') ? hash.split('?')[1] : window.location.search.replace('?', '');
    const params = new URLSearchParams(queryStr);
    const token = params.get('token');
    const existingSecret = params.get('ms');

    // Guard BEFORE claiming single-use token: if opened over plain HTTP LAN IP,
    // Android Chrome / iOS Safari block camera access (getUserMedia). Redirect to
    // the local HTTPS LAN proxy (:3443) without consuming the token!
    const isInsecureLan =
      !window.isSecureContext &&
      !/^(localhost|127\.0\.0\.1|::1)$/i.test(window.location.hostname);
    if (isInsecureLan && (token || existingSecret)) {
      const targetUrl = `https://${window.location.hostname}:3443${window.location.hash}`;
      setErrorMsg(
        `This page was opened over insecure HTTP (${window.location.origin}). Tap below to switch to Secure HTTPS LAN (${window.location.hostname}:3443) so your phone camera can turn on.`
      );
      setStage('error');
      // Save upgrade URL via sessionStorage for the CTA button (and auto-show button)
      sessionStorage.setItem('qg_upgrade_https_url', targetUrl);
      return;
    }

    if (existingSecret) {
      const resumeSession = async () => {
        try {
          const res = await mobilePairingAPI.reconnect(existingSecret);
          setMobileSecret(existingSecret);
          if (res?.exam_title) setExamTitle(res.exam_title);
          if (res?.student_first_name) setStudentName(res.student_first_name);
          sessionStorage.setItem('qg_mobile_secret', existingSecret);
          setStage('consent');
        } catch (err: any) {
          setErrorMsg(err?.message || 'Unable to resume mobile pairing session. Please scan a fresh QR code.');
          setStage('error');
        }
      };
      resumeSession();
      return;
    }

    if (!token) {
      setErrorMsg('No pairing token found in URL. Please re-scan the QR code from your laptop examination screen.');
      setStage('error');
      return;
    }

    const claimToken = async () => {
      try {
        const meta = getDeviceMetadata('Student Mobile Invigilation Camera');
        const res = await mobilePairingAPI.claim(token, meta);
        setMobileSecret(res.mobile_session_secret);
        setExamTitle(res.exam_title || 'Proctored Examination');
        setStudentName(res.student_first_name || 'Candidate');
        sessionStorage.setItem('qg_mobile_secret', res.mobile_session_secret);
        setStage('consent');
      } catch (err: any) {
        setErrorMsg(
          err?.message || 'Unable to verify QR pairing token. It may have expired or already been used.'
        );
        setStage('error');
      }
    };

    claimToken();
  }, []);

  // Cleanup on unmount + Screen Wake Lock (prevents phone screen sleep from killing Cam 2!)
  useEffect(() => {
    return () => {
      senderRef.current?.close();
      if (wakeLockRef.current) {
        wakeLockRef.current.release?.().catch(() => {});
        wakeLockRef.current = null;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  useEffect(() => {
    if (stage !== 'active' || !cameraActive) return;
    let released = false;
    const acquireWakeLock = async () => {
      try {
        const wl = (navigator as any).wakeLock;
        if (wl && typeof wl.request === 'function' && !released) {
          wakeLockRef.current = await wl.request('screen');
        }
      } catch {
        // Wake lock unsupported or denied in battery-saver mode
      }
    };
    acquireWakeLock();
    const onVis = () => {
      if (document.visibilityState === 'visible') acquireWakeLock();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      released = true;
      document.removeEventListener('visibilitychange', onVis);
      if (wakeLockRef.current) {
        wakeLockRef.current.release?.().catch(() => {});
        wakeLockRef.current = null;
      }
    };
  }, [stage, cameraActive]);

  const startMobileCamera = async (mode: 'environment' | 'user' = facingMode) => {
    if (!mobileSecret) return;
    setErrorMsg('');

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      const msg =
        'Mobile camera access requires HTTPS (secure context). Open this pairing page via HTTPS (e.g., an HTTPS tunnel or TLS reverse proxy) on your phone.';
      setErrorMsg(msg);
      await mobilePairingAPI.reportEvent({
        mobile_session_secret: mobileSecret,
        event_type: 'permission_denied',
        details: msg,
      }).catch(() => {});
      setStage('error');
      return;
    }

    try {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: mode }, width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        });
      } catch {
        // Fallback to any available camera
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }

      streamRef.current = stream;
      setCameraActive(true);
      setStage('active');

      stream.getVideoTracks().forEach((track) => {
        track.onended = () => {
          setCameraActive(false);
          mobilePairingAPI.reportEvent({
            mobile_session_secret: mobileSecret,
            event_type: 'disconnected',
            details: 'Mobile camera track ended or permission revoked.',
          }).catch(() => {});
        };
      });

      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 100);

      // Start WebRTC peer sender to laptop exam page
      senderRef.current?.close();
      senderRef.current = createMobileWebRTCSender({
        stream,
        sendSignal: (sig) =>
          mobilePairingAPI.sendSignal(mobileSecret, 'laptop', sig.signal_type, sig.payload),
        pollSignals: () => mobilePairingAPI.pollSignals(mobileSecret),
        onStateChange: (state) => {
          setWebrtcState(state);
        },
      });
    } catch (err: any) {
      const msg =
        err?.name === 'NotAllowedError'
          ? 'Camera permission was denied on your phone. Please allow camera access in browser settings and retry.'
          : err?.message || 'Could not start mobile camera.';
      setErrorMsg(msg);
      await mobilePairingAPI.reportEvent({
        mobile_session_secret: mobileSecret,
        event_type: 'permission_denied',
        details: msg,
      }).catch(() => {});
      setStage('error');
    }
  };

  // Attach stream whenever videoRef mounts
  useEffect(() => {
    if (stage === 'active' && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      videoRef.current.play().catch(() => {});
    }
  }, [stage, cameraActive]);

  // 2a. Calm DB heartbeat every 3s (status, pause/resume sync, warm RAM cache)
  useEffect(() => {
    if (stage !== 'active' || !mobileSecret) return;
    let cancelled = false;

    const tick = async () => {
      if (cancelled) return;
      try {
        const transportMode: 'webrtc' | 'relay' | 'none' = !cameraActive
          ? 'none'
          : webrtcState === 'connected'
            ? 'webrtc'
            : 'relay';
        const res = await mobilePairingAPI.heartbeat({
          mobile_session_secret: mobileSecret,
          camera_active: cameraActive,
          transport_mode: transportMode,
        });
        setNetworkOk(true);
        setIsPaused(Boolean(res.is_paused));
        setMonitoringActive(Boolean(res.monitoring_active));
        setPauseReason(res.pause_reason || '');
        if (res.recheck_status) setRecheckStatus(res.recheck_status);
        if (typeof res.warning_count === 'number') setWarningCount(res.warning_count);
        if (res.ended) {
          setStage('ended');
          senderRef.current?.close();
          streamRef.current?.getTracks().forEach((t) => t.stop());
          return;
        }
      } catch {
        setNetworkOk(false);
      }
      if (!cancelled) {
        window.setTimeout(tick, 3000);
      }
    };

    tick();
    return () => {
      cancelled = true;
    };
  }, [stage, mobileSecret, cameraActive, webrtcState]);

  // 2b + 3. Unified Single-Upload Live Preview + ONNX v3.2.0 AI Loop:
  //    - Eliminates duplicate /pairing/frame/ + /pairing/analyze-frame/ uploads!
  //    - Captures ONE crisp 416px JPEG (q=0.68) matching YOLO input resolution,
  //      updates the RAM live preview AND runs ONNX detection in a single request,
  //      so laptop & admin receive IDENTICAL frame pixels + normalized bbox_norm coords!
  useEffect(() => {
    if (stage !== 'active' || !mobileSecret || !cameraActive) return;
    let cancelled = false;

    const triggerBlockEvent = async (
      eventType: 'multiple_people' | 'multiple_face' | 'identity_mismatch' | 'phone_detected' | 'suspicious_environment' | 'forbidden_item',
      message: string,
      detMeta: any,
      confidence: number = 0.88,
      preCapturedSnap?: string | null
    ) => {
      setExtraPersonAlert(true);
      setAlertMessage(message);
      setAiStatus(message);
      const now = Date.now();
      if (!lastEventAtRef.current[eventType] || now - lastEventAtRef.current[eventType] > 10000) {
        lastEventAtRef.current[eventType] = now;
        const snapshot = preCapturedSnap ?? (videoRef.current ? await captureVideoFrame(videoRef.current, 480, 0.74, false) : null);
        try {
          const res = await mobilePairingAPI.reportEvent({
            mobile_session_secret: mobileSecret,
            event_type: eventType,
            severity: 'high',
            details: message,
            confidence,
            detections: detMeta,
            snapshot,
          });
          if (res?.security_action?.auto_paused) {
            setIsPaused(true);
            setPauseReason(res.security_action.pause_reason || message);
          }
        } catch {
          // keep local warning active even on transient network blip
        }
      }
    };

    const bumpStreak = (key: string, active: boolean): number => {
      if (!active) {
        streakRef.current[key] = 0;
        return 0;
      }
      streakRef.current[key] = (streakRef.current[key] || 0) + 1;
      return streakRef.current[key];
    };

    const runUnified = async () => {
      if (cancelled) return;
      const startTs = Date.now();
      const video = videoRef.current;
      const isWebRTCUp = webrtcState === 'connected';
      if (video && video.readyState >= 2 && video.videoWidth > 0) {
        let personCount = 0;
        let faceCount = 0;
        let detectedLaptops = 0;
        let detectedPhones = 0;
        let detectedHeadphones = 0;
        let detectedMonitors = 0;
        let phoneConf = 0;
        let headphoneConf = 0;
        let laptopConf = 0;
        let hitItem: { label: string; score: number } | null = null;
        let cloudVerified = false;
        let identityChecked = false;
        let identityUncertain = false;
        let samePerson = true;
        let samePersonConf = 1.0;
        let identityReason = '';
        let frameSnap: string | null = null;

        try {
          // Crisp 512px JPEG (q=0.70) matching YOLO11s@512 mobile detector for flat/angled phones
          frameSnap = await captureVideoFrame(video, 512, 0.70, false);
          if (!frameSnap) throw new Error('No frame');

          const now = Date.now();
          const wantIdentity = now - lastFaceCheckRef.current > 15000;

          let cloudRes: any = null;
          try {
            cloudRes = await mobilePairingAPI.analyzeFrame({
              mobile_session_secret: mobileSecret,
              current_image: frameSnap,
              verify_identity: wantIdentity,
              push_preview: true, // Single unified request — no duplicate /pairing/frame/ upload!
            });
            setNetworkOk(true);
          } catch {
            cloudRes = null;
            // Fallback preview push ONLY if analyze-frame errored
            mobilePairingAPI.pushFrame(mobileSecret, frameSnap).catch(() => {});
          }

          if (cloudRes && cloudRes.ok) {
            personCount = Number(cloudRes.person_count ?? 0);
            faceCount = Number(cloudRes.face_count ?? 0);
            detectedLaptops = Number(cloudRes.laptop_count ?? 0);
            detectedPhones = Number(cloudRes.phone_count ?? 0);
            detectedHeadphones = Number(cloudRes.headphone_count ?? 0);
            detectedMonitors = Number(cloudRes.monitor_count ?? 0);
            phoneConf = Number(cloudRes.phone_confidence ?? (detectedPhones > 0 ? 0.85 : 0));
            headphoneConf = Number(cloudRes.headphone_confidence ?? (detectedHeadphones > 0 ? 0.8 : 0));
            laptopConf = Number(cloudRes.laptop_confidence ?? (detectedLaptops > 0 ? 0.85 : 0));
            cloudVerified = Boolean(cloudRes.cloud_verified);
            identityChecked = Boolean(cloudRes.identity_checked);
            identityUncertain = Boolean(cloudRes.identity_uncertain);
            samePerson = cloudRes.same_person !== false;
            samePersonConf = Number(cloudRes.same_person_confidence ?? 1.0);
            identityReason = String(cloudRes.identity_reason || '');

            // Save exact bounding boxes & frame dimensions for live overlay canvas
            setDetections(Array.isArray(cloudRes.detections) ? cloudRes.detections : []);
            setFrameSize({
              w: Number(cloudRes.frame_w || video.videoWidth || 416),
              h: Number(cloudRes.frame_h || video.videoHeight || 312),
            });
            if (cloudRes.telemetry) setTelemetry(cloudRes.telemetry);

            if (wantIdentity) {
              lastFaceCheckRef.current = now;
            }
            const items = Array.isArray(cloudRes.suspicious_items) ? cloudRes.suspicious_items : [];
            hitItem = items.find((s: any) => !/laptop|tv|monitor|keyboard|mouse/i.test(String(s?.label || ''))) || null;
            if (!hitItem && cloudRes.book_detected) {
              hitItem = { label: 'book/notes', score: 0.82 };
            }
            const ms = Math.round(Number(cloudRes.latency_ms || Date.now() - startTs));
            const verTag = cloudRes.hf_version ? `v${cloudRes.hf_version}` : 'v3.2';
            setCloudBadge(`${cloudRes.engine_name ? verTag : `AI ${verTag}`} • ${ms}ms`);
          } else {
            setCloudBadge('Syncing AI...');
            setAiStatus('Camera live • awaiting local AI engine');
            if (!cancelled) {
              const elapsed = Date.now() - startTs;
              window.setTimeout(runUnified, Math.max(450, 900 - elapsed));
            }
            return;
          }

          // Canonical thresholds directly from backend (single source of truth!)
          const thr = cloudRes.thresholds || {};
          const phoneSoft = Number(thr.phone_soft ?? 0.35);
          const phoneBlock = Number(thr.phone_block ?? 0.56);
          const hpBlock = Number(thr.headphone_block ?? 0.50);
          const bookBlock = Number(thr.book_block ?? 0.58);

          setLaptopCount(detectedLaptops);
          setPhoneDetected(detectedPhones > 0 && phoneConf >= phoneSoft);
          setHeadphoneCount(detectedHeadphones);
          setMonitorCount(detectedMonitors);

          const requiredMultiStreak = cloudVerified ? 2 : 3;
          const requiredItemStreak = 2;
          const hasMultiPeople = personCount > 1 || faceCount > 1;
          const hasPhoneBlock = detectedPhones > 0 && phoneConf >= phoneBlock && cloudVerified;
          const hasPhoneSoft = detectedPhones > 0 && phoneConf >= phoneSoft && !hasPhoneBlock;
          const hasHeadphoneBlock = detectedHeadphones > 0 && headphoneConf >= hpBlock && cloudVerified;

          const multiStreak = bumpStreak('multi', hasMultiPeople);
          const phoneStreak = bumpStreak('phone', hasPhoneBlock);
          const hpStreak = bumpStreak('headphone', hasHeadphoneBlock);
          const multiLaptopStreak = bumpStreak('multi_laptop', detectedLaptops > 1 && cloudVerified);
          const itemStreak = bumpStreak('item', Boolean(hitItem && (hitItem.score || 0) >= bookBlock) && cloudVerified);
          const mismatchStreak = identityChecked
            ? bumpStreak('mismatch', !identityUncertain && !samePerson && samePersonConf >= 0.78)
            : (streakRef.current['mismatch'] || 0);

          // Rule 1: Multiple people
          if (hasMultiPeople) {
            const count = Math.max(personCount, faceCount);
            if (multiStreak >= requiredMultiStreak) {
              setStudentFaceStatus('multiple');
              await triggerBlockEvent(
                'multiple_people',
                `Multiple people detected (${count}). Alert synced to your laptop screen.`,
                { person_count: personCount, face_count: faceCount, cloud_verified: cloudVerified },
                0.90,
                frameSnap
              );
            } else {
              setExtraPersonAlert(false);
              setAlertMessage(`Verifying surroundings (${multiStreak}/${requiredMultiStreak}) — ensure only 1 person is visible.`);
              setAiStatus(`Verifying ${count} people (${multiStreak}/${requiredMultiStreak})`);
            }
          }
          // Rule 2: Mobile phone detected (uses calibrated engine threshold — zero silent dropping!)
          else if (hasPhoneBlock) {
            if (phoneStreak >= requiredItemStreak) {
              await triggerBlockEvent(
                'phone_detected',
                `Secondary mobile phone detected (${Math.round(phoneConf * 100)}% conf.). Synced to laptop & admin timeline.`,
                { phone_count: detectedPhones, phone_confidence: phoneConf, cloud_verified: cloudVerified },
                phoneConf,
                frameSnap
              );
            } else {
              setExtraPersonAlert(false);
              setAlertMessage(`Phone spotted (${Math.round(phoneConf * 100)}%, ${phoneStreak}/${requiredItemStreak}) — remove from desk view.`);
              setAiStatus(`Verifying phone (${phoneStreak}/${requiredItemStreak})`);
            }
          }
          // Rule 3: Headphones / earpiece detected (SentinelVision!)
          else if (hasHeadphoneBlock) {
            if (hpStreak >= requiredItemStreak) {
              await triggerBlockEvent(
                'forbidden_item',
                `Headphones/earpiece detected (${Math.round(headphoneConf * 100)}% conf.). Synced to laptop & admin timeline.`,
                { item: 'headphone', headphone_count: detectedHeadphones, score: headphoneConf, cloud_verified: cloudVerified },
                headphoneConf,
                frameSnap
              );
            } else {
              setExtraPersonAlert(false);
              setAlertMessage(`Headphones spotted (${Math.round(headphoneConf * 100)}%, ${hpStreak}/${requiredItemStreak}) — remove immediately.`);
              setAiStatus(`Verifying headphones (${hpStreak}/${requiredItemStreak})`);
            }
          }
          // Rule 4: More than 1 laptop detected
          else if (detectedLaptops > 1 && cloudVerified) {
            if (multiLaptopStreak >= requiredMultiStreak) {
              await triggerBlockEvent(
                'suspicious_environment',
                `${detectedLaptops} laptops detected (1 allowed). Synced to laptop & admin timeline.`,
                { laptop_count: detectedLaptops, cloud_verified: cloudVerified },
                laptopConf,
                frameSnap
              );
            } else {
              setExtraPersonAlert(false);
              setAlertMessage(`Checking desk (${multiLaptopStreak}/${requiredMultiStreak}) — only 1 laptop is allowed.`);
              setAiStatus(`Verifying laptops (${multiLaptopStreak}/${requiredMultiStreak})`);
            }
          }
          // Rule 5: Book / notes / remote
          else if (hitItem && (hitItem.score || 0) >= bookBlock && cloudVerified) {
            if (itemStreak >= requiredMultiStreak) {
              await triggerBlockEvent(
                'forbidden_item',
                `Prohibited item detected (${hitItem.label}, ${Math.round((hitItem.score || 0.7) * 100)}% conf.). Synced to laptop & admin timeline.`,
                { item: hitItem.label, score: hitItem.score, cloud_verified: cloudVerified },
                hitItem.score || 0.75,
                frameSnap
              );
            } else {
              setExtraPersonAlert(false);
              setAlertMessage(`Checking desk (${itemStreak}/${requiredMultiStreak}): remove ${hitItem.label} from desk view.`);
              setAiStatus(`Verifying ${hitItem.label} (${itemStreak}/${requiredMultiStreak})`);
            }
          }
          // Rule 6: Identity mismatch (frontal-gated SFace only)
          else if (identityChecked && !identityUncertain && !samePerson && samePersonConf >= 0.78) {
            if (mismatchStreak >= 2 && monitoringActiveRef.current) {
              setStudentFaceStatus('mismatch');
              await triggerBlockEvent(
                'identity_mismatch',
                identityReason || 'Unauthorized person detected on mobile camera. Only the registered student is allowed.',
                { same_person_confidence: samePersonConf, cloud_verified: cloudVerified },
                samePersonConf,
                frameSnap
              );
            } else {
              setStudentFaceStatus('checking');
              setAlertMessage('Re-verifying registered student identity...');
              setAiStatus('Identity re-check in progress');
            }
          } else {
            if (identityChecked && samePerson) {
              setStudentFaceStatus('verified');
            } else if (personCount === 0 && faceCount === 0) {
              setStudentFaceStatus('absent');
            } else if (studentFaceStatusRef.current === 'multiple' || studentFaceStatusRef.current === 'absent') {
              setStudentFaceStatus('checking');
            }

            if (hasPhoneSoft) {
              setExtraPersonAlert(false);
              setAlertMessage(`Possible phone detected (${Math.round(phoneConf * 100)}%) — keep desk clear.`);
              setAiStatus(`Soft alert: phone ${Math.round(phoneConf * 100)}%`);
            } else if (detectedMonitors > 0) {
              setExtraPersonAlert(false);
              setAlertMessage(`Secondary screen/TV detected (${detectedMonitors}). Keep desk clear.`);
              setAiStatus(`Desk check: ${detectedMonitors} monitor/TV`);
            } else if (studentFaceStatusRef.current !== 'mismatch' || (identityChecked && samePerson)) {
              setExtraPersonAlert(false);
              if (detectedLaptops === 0) {
                setAlertMessage('No laptop visible. Angle phone 45° to your side so 1 laptop is in view.');
                setAiStatus('Desk Check: 0 laptops visible (1 required)');
              } else {
                setAlertMessage(null);
                setAiStatus('Clear • 1 Laptop • 0 Phones • 0 Headphones');
              }
            }
          }
        } catch {
          setAiStatus('Camera streaming (connecting to AI engine...)');
        }
      }
      if (!cancelled) {
        const elapsed = Date.now() - startTs;
        // Single clean cadence: ~2.2–2.6 FPS when relay-only, ~1.4 FPS when WebRTC video is live
        const target = isWebRTCUp ? 700 : 380;
        window.setTimeout(runUnified, Math.max(90, target - elapsed));
      }
    };

    const startTimer = window.setTimeout(runUnified, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
    };
  }, [stage, mobileSecret, cameraActive, webrtcState]);

  const handleReconnect = async () => {
    const isInsecureLan =
      !window.isSecureContext &&
      !/^(localhost|127\.0\.0\.1|::1)$/i.test(window.location.hostname);
    if (isInsecureLan) {
      const baseHash = window.location.hash || '#/mobile-camera';
      const sep = baseHash.includes('?') ? '&' : '?';
      const nextHash = mobileSecret && !baseHash.includes('ms=')
        ? `${baseHash}${sep}ms=${encodeURIComponent(mobileSecret)}`
        : baseHash;
      window.location.href = `https://${window.location.hostname}:3443${nextHash}`;
      return;
    }
    if (!mobileSecret) return;
    try {
      await mobilePairingAPI.reconnect(mobileSecret);
      senderRef.current?.reconnect();
      setNetworkOk(true);
      if (!cameraActive) {
        await startMobileCamera(facingMode);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Reconnection failed.');
    }
  };

  const toggleCameraFacing = async () => {
    const next = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(next);
    await startMobileCamera(next);
  };

  return (
    <div className="min-h-screen bg-[#1C1B1A] text-white font-sans flex flex-col">
      {/* Header */}
      <header className="px-4 py-3 border-b border-white/10 flex items-center justify-between bg-[#1c1e26]">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-full bg-[#CED4B8] text-[#111217] font-black text-xs flex items-center justify-center font-display">
            QG
          </div>
          <div>
            <p className="text-xs font-black tracking-tight font-display">EduAI-Guardian Mobile Proctor</p>
            <p className="text-[10px] text-slate-400 truncate max-w-[180px]">{examTitle}</p>
          </div>
        </div>
        <span className={`px-2 py-1 rounded-full text-[10px] font-bold flex items-center gap-1 ${
          networkOk ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30' : 'bg-red-500/15 text-red-300 border border-red-500/30'
        }`}>
          {networkOk ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
          {networkOk ? 'Online' : 'Reconnecting'}
        </span>
      </header>

      <main className="flex-1 flex flex-col items-center justify-center p-4 max-w-md w-full mx-auto">
        {stage === 'claiming' && (
          <div className="text-center space-y-4">
            <Loader2 className="w-10 h-10 text-[#CED4B8] animate-spin mx-auto" />
            <h1 className="text-lg font-bold font-display">Authenticating Pairing Token...</h1>
            <p className="text-xs text-slate-400">Verifying single-use secure QR session with the examination server.</p>
          </div>
        )}

        {stage === 'error' && (
          <div className="w-full bg-[#1c1e26] border border-red-500/30 rounded-2xl p-6 text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-red-500/15 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-7 h-7 text-red-400" />
            </div>
            <h1 className="text-lg font-black font-display">Pairing Unavailable</h1>
            <p className="text-xs text-slate-300 leading-relaxed">{errorMsg}</p>
            {(!window.isSecureContext && !/^(localhost|127\.0\.0\.1|::1)$/i.test(window.location.hostname)) ? (
              <div className="space-y-2.5">
                <button
                  onClick={handleReconnect}
                  className="w-full py-3 rounded-xl bg-[#CED4B8] text-[#111217] font-black text-xs uppercase tracking-wider"
                >
                  Switch to Secure HTTPS Camera (LAN)
                </button>
                <p className="text-[10px] text-slate-400 leading-relaxed">
                  Opens <code className="text-[#CED4B8]">https://{window.location.hostname}:3443</code> directly over your Wi-Fi. If Chrome warns once, tap <strong>Advanced → Proceed</strong> to unlock the camera.
                </p>
              </div>
            ) : mobileSecret && (
              <button
                onClick={handleReconnect}
                className="w-full py-3 rounded-xl bg-[#CED4B8] text-[#111217] font-black text-xs uppercase tracking-wider"
              >
                Retry Camera & Reconnect
              </button>
            )}
          </div>
        )}

        {stage === 'consent' && (
          <div className="w-full bg-[#1c1e26] border border-white/10 rounded-2xl p-6 space-y-5">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-[#CED4B8]/15 flex items-center justify-center shrink-0">
                <Smartphone className="w-6 h-6 text-[#CED4B8]" />
              </div>
              <div>
                <h1 className="text-lg font-black font-display leading-tight">Pair Secondary Camera</h1>
                <p className="text-xs text-slate-400">Authenticated for {studentName}</p>
              </div>
            </div>

            <div className="bg-black/30 rounded-xl p-4 space-y-2 text-xs text-slate-300 border border-white/5">
              <p className="font-bold text-white flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#CED4B8]" /> Recommended Placement
              </p>
              <ul className="list-disc pl-5 space-y-1 text-[11px] text-slate-400">
                <li>Place your phone 45° to your side so your desk, laptop screen, and surroundings are visible.</li>
                <li>Keep this browser tab open and plug your phone into a charger.</li>
                <li>Video is streamed encrypted to your exam session and authorized faculty only.</li>
              </ul>
            </div>

            <label className="flex items-start gap-3 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={consentChecked}
                onChange={(e) => setConsentChecked(e.target.checked)}
                className="w-4 h-4 mt-0.5 accent-[#224228]"
              />
              <span>
                I explicitly consent to activating my mobile camera as a secondary invigilation camera for <strong>{examTitle}</strong>.
              </span>
            </label>

            <button
              onClick={() => startMobileCamera('environment')}
              disabled={!consentChecked}
              className="w-full py-3.5 rounded-xl bg-[#CED4B8] text-[#111217] font-black text-xs uppercase tracking-widest disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              <Camera className="w-4 h-4" />
              Activate Mobile Camera
            </button>
          </div>
        )}

        {stage === 'active' && (
          <div className="w-full space-y-4">
            <div className={`relative rounded-2xl overflow-hidden border-2 bg-black w-full aspect-[4/3] max-h-[54vh] ${
              extraPersonAlert ? 'border-red-500' : cameraActive ? 'border-emerald-500' : 'border-amber-500'
            }`}>
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-contain"
              />
              <DetectionOverlayCanvas
                detections={detections}
                frameWidth={frameSize.w}
                frameHeight={frameSize.h}
                fit="contain"
                showCoords={showCoords}
                laptopCount={laptopCount}
                personCount={Number(telemetry?.person_count ?? 0)}
              />
              <div className="absolute top-3 left-3 flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/75 backdrop-blur text-[10px] font-bold">
                <span className={`w-2 h-2 rounded-full ${cameraActive ? 'bg-emerald-400 animate-pulse' : 'bg-red-400'}`} />
                {webrtcState === 'connected' ? 'WebRTC Live' : cameraActive ? 'Unified Relay Live' : 'Camera Off'}
              </div>
              <button
                type="button"
                onClick={() => setShowCoords((v) => !v)}
                className="absolute top-3 right-3 px-2 py-1 rounded-full bg-black/75 border border-white/15 text-[9px] font-mono font-bold text-[#CED4B8]"
              >
                {showCoords ? 'BOX+COORDS' : 'BOXES'}
              </button>
              {extraPersonAlert && (
                <div className="absolute bottom-3 left-3 right-3 bg-red-600/95 text-white text-xs font-bold p-2.5 rounded-xl flex items-center gap-2 shadow-lg">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{alertMessage || 'Security violation detected! Test blocked.'}</span>
                </div>
              )}
              {!extraPersonAlert && alertMessage && (
                <div className="absolute bottom-3 left-3 right-3 bg-amber-500/95 text-slate-950 text-[11px] font-bold p-2 rounded-xl flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{alertMessage}</span>
                </div>
              )}
            </div>

            {/* Live normalized count + latency strip */}
            {telemetry && <TelemetryBadgeStrip telemetry={telemetry} />}

            {/* Desk & Identity Rules Live Checklist (4 live chips incl. Electronics) */}
            <div className="grid grid-cols-4 gap-1.5 text-center text-[10px] font-bold">
              <div className={`p-2 rounded-xl border ${
                studentFaceStatus === 'verified' ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300' :
                studentFaceStatus === 'mismatch' || studentFaceStatus === 'multiple' ? 'bg-red-500/20 border-red-500/50 text-red-300' :
                'bg-white/5 border-white/10 text-slate-300'
              }`}>
                <p className="font-mono uppercase text-[8px] opacity-75">Student</p>
                <p className="truncate">{studentFaceStatus === 'verified' ? 'Verified' : studentFaceStatus === 'mismatch' ? 'Blocked!' : studentFaceStatus === 'multiple' ? 'Multiple!' : 'Alone'}</p>
              </div>
              <div className={`p-2 rounded-xl border ${
                laptopCount === 1 ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300' :
                laptopCount > 1 ? 'bg-red-500/20 border-red-500/50 text-red-300' :
                'bg-amber-500/15 border-amber-500/40 text-amber-300'
              }`}>
                <p className="font-mono uppercase text-[8px] opacity-75">Laptops</p>
                <p>{laptopCount} / 1</p>
              </div>
              <div className={`p-2 rounded-xl border ${
                phoneDetected ? 'bg-red-500/20 border-red-500/50 text-red-300' :
                'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
              }`}>
                <p className="font-mono uppercase text-[8px] opacity-75">Phones</p>
                <p>{phoneDetected ? 'Alert!' : '0 Clear'}</p>
              </div>
              <div className={`p-2 rounded-xl border ${
                headphoneCount > 0 ? 'bg-red-500/20 border-red-500/50 text-red-300' :
                monitorCount > 0 ? 'bg-amber-500/15 border-amber-500/40 text-amber-300' :
                'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
              }`}>
                <p className="font-mono uppercase text-[8px] opacity-75">Headph/TV</p>
                <p>{headphoneCount > 0 ? `${headphoneCount} HP!` : monitorCount > 0 ? `${monitorCount} TV` : 'Clear'}</p>
              </div>
            </div>

            {isPaused && (
              <div className={`rounded-2xl border p-3.5 text-xs space-y-1.5 ${
                recheckStatus === 'pending'
                  ? 'bg-indigo-500/15 border-indigo-400/50 text-indigo-100'
                  : 'bg-amber-500/15 border-amber-400/50 text-amber-100'
              }`}>
                <div className="flex items-center justify-between gap-2">
                  <p className="font-black uppercase tracking-wider text-[10px]">
                    {recheckStatus === 'pending'
                      ? 'Recheck Pending • Waiting for Admin Approval'
                      : 'Synced With Laptop — Paused for Review'}
                  </p>
                  <span className="font-mono text-[10px] font-bold opacity-80">Strikes: {warningCount}/5</span>
                </div>
                <p className="text-[11px] opacity-90 leading-snug">
                  {recheckStatus === 'pending'
                    ? 'Your request is in the Admin Queue. Keep this camera angled at your desk — access resumes automatically once approved.'
                    : (pauseReason || 'Use the Request Admin Recheck button on your laptop screen to resume.')}
                </p>
              </div>
            )}

            <div className="bg-[#1c1e26] border border-white/10 rounded-2xl p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Connection Status</span>
                <span className="text-emerald-400 font-bold flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Connected to Laptop
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Transport</span>
                <span className="font-mono text-[11px] text-white uppercase">
                  {webrtcState === 'connected' ? 'WebRTC P2P' : 'Encrypted Relay'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Cloud AI Engine</span>
                <span className="font-mono text-[10px] text-emerald-300 font-bold">
                  {cloudBadge}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">AI Environment Monitor</span>
                <span className={`font-bold text-[11px] text-right ${extraPersonAlert ? 'text-red-400' : 'text-[#CED4B8]'}`}>
                  {aiStatus}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <button
                onClick={toggleCameraFacing}
                className="py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-xs font-bold flex items-center justify-center gap-2"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Switch Lens
              </button>
              <button
                onClick={handleReconnect}
                className="py-2.5 rounded-xl bg-[#CED4B8]/15 hover:bg-[#CED4B8]/25 border border-[#224228]/30 text-[#CED4B8] text-xs font-bold flex items-center justify-center gap-2"
              >
                <Wifi className="w-3.5 h-3.5" /> Reconnect
              </button>
            </div>
          </div>
        )}

        {stage === 'ended' && (
          <div className="w-full bg-[#1c1e26] border border-emerald-500/30 rounded-2xl p-6 text-center space-y-3">
            <CheckCircle2 className="w-12 h-12 text-emerald-400 mx-auto" />
            <h1 className="text-lg font-black font-display">Session Complete</h1>
            <p className="text-xs text-slate-400">The examination session has ended and this mobile camera stream has been securely disconnected.</p>
          </div>
        )}
      </main>
    </div>
  );
};
