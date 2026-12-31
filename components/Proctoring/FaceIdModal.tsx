import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, Loader2, RefreshCw } from 'lucide-react';
import { ModalShell } from '../ui/ModalShell';
import { Button } from '../ui/Button';
import { analyzeFaces, captureVideoFrame } from '../../services/faceAIService';
import { proctoringAPI } from '../../services/apiService';
import { useAuth } from '../../services/authContext';
import { formatCameraError, openBestCameraStream } from '../../services/cameraService';
import { clearAuthImageCache } from './AuthImage';

interface FaceIdModalProps {
  open: boolean;
  isUpdate?: boolean;
  allowSkip?: boolean;
  onClose: () => void;
  onSuccess?: (referenceUrl?: string | null) => void;
}

type ModalStatus = 'idle' | 'starting' | 'ready' | 'capturing' | 'saved' | 'error';

export const FaceIdModal: React.FC<FaceIdModalProps> = ({
  open,
  isUpdate = false,
  allowSkip = true,
  onClose,
  onSuccess,
}) => {
  const { refreshUser } = useAuth();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const attemptRef = useRef(0);

  const [stream, setStream] = useState<MediaStream | null>(null);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [status, setStatus] = useState<ModalStatus>('idle');
  const [consent, setConsent] = useState(true);
  const [message, setMessage] = useState('Center your face in the frame.');
  const [preview, setPreview] = useState<string | null>(null);

  const stopCamera = useCallback(() => {
    attemptRef.current += 1;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.onended = null;
          t.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setStream(null);
  }, []);

  const startCamera = useCallback(async (preferredDeviceId?: string) => {
    // Cancel any in-flight start and release any prior track first
    attemptRef.current += 1;
    const myAttempt = attemptRef.current;

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.onended = null;
          t.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    setStream(null);
    setPreview(null);
    setStatus('starting');
    setMessage('Starting camera…');

    try {
      const opened = await openBestCameraStream({
        preferredDeviceId,
        isCancelled: () => attemptRef.current !== myAttempt,
      });

      if (attemptRef.current !== myAttempt) {
        opened.stream.getTracks().forEach((t) => t.stop());
        return;
      }

      opened.stream.getVideoTracks().forEach((track) => {
        track.onended = () => {
          if (attemptRef.current === myAttempt) {
            setStatus('error');
            setMessage('Camera disconnected. Click Retry camera to reconnect.');
          }
        };
      });

      streamRef.current = opened.stream;
      setCameras(opened.devices);
      if (opened.activeDeviceId) setSelectedDeviceId(opened.activeDeviceId);
      setStream(opened.stream);
      setStatus('ready');
      setMessage('Look straight at the camera in clear light.');
    } catch (err: any) {
      if (err?.name === 'CancelledError' || attemptRef.current !== myAttempt) return;
      setStatus('error');
      setMessage(formatCameraError(err));
    }
  }, []);

  // Attach MediaStream only after the portal <video> node is mounted in the DOM
  useEffect(() => {
    if (!open || !stream || !videoRef.current) return;
    const el = videoRef.current;
    el.srcObject = stream;
    el.play().catch(() => {});
  }, [open, stream]);

  // Brief debounce prevents React 19 StrictMode mount→cleanup→remount from racing getUserMedia
  useEffect(() => {
    if (!open) {
      stopCamera();
      setStatus('idle');
      setPreview(null);
      return;
    }
    setConsent(true);
    const timer = window.setTimeout(() => {
      startCamera(selectedDeviceId || undefined);
    }, 90);
    return () => {
      window.clearTimeout(timer);
      stopCamera();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const handleCameraChange = (nextDeviceId: string) => {
    setSelectedDeviceId(nextDeviceId);
    startCamera(nextDeviceId || undefined);
  };

  const handleCapture = async () => {
    if (!consent) {
      setMessage('Please confirm consent to continue.');
      return;
    }
    const videoEl = videoRef.current;
    if (!videoEl || videoEl.readyState < 2 || !videoEl.videoWidth) {
      setMessage('Camera frame is still warming up. Wait a second and try again.');
      return;
    }

    setStatus('capturing');
    setMessage('Scanning face…');
    try {
      const analysis = await analyzeFaces(videoEl);
      if (analysis.faceCount === 0 || !analysis.descriptor) {
        setStatus('ready');
        setMessage('No face detected. Center your face and try again.');
        return;
      }
      if (analysis.faceCount > 1) {
        setStatus('ready');
        setMessage('Multiple faces detected. Ensure only you are in view.');
        return;
      }

      const snapshot = await captureVideoFrame(videoEl, 480, 0.82, true);
      if (!snapshot) {
        setStatus('ready');
        setMessage('Could not capture photo. Please try again.');
        return;
      }

      const res = await proctoringAPI.registerFaceIdentity({
        consent_given: true,
        descriptor: analysis.descriptor,
        reference_image: snapshot,
      });

      clearAuthImageCache('student-reference');
      setPreview(snapshot);
      setStatus('saved');
      setMessage('Face ID saved to your profile.');
      stopCamera();
      await refreshUser();

      window.setTimeout(() => {
        onSuccess?.(res?.identity?.reference_image_url || null);
        onClose();
      }, 900);
    } catch (err: any) {
      setStatus('ready');
      setMessage(err?.message || 'Unable to save Face ID. Please try again.');
    }
  };

  return (
    <ModalShell
      open={open}
      onClose={allowSkip && status !== 'capturing' ? onClose : undefined}
      hideClose={!allowSkip || status === 'capturing'}
      size="md"
      title={isUpdate ? 'Update Face ID' : 'Register your Face ID'}
      description="Saved securely for exam verification and shown on your profile."
      footer={
        <>
          {allowSkip && status !== 'saved' && (
            <Button
              variant="ghost"
              size="sm"
              onClick={onClose}
              disabled={status === 'capturing'}
            >
              Skip for now
            </Button>
          )}
          {status === 'error' ? (
            <Button
              variant="primary"
              size="sm"
              onClick={() => startCamera(selectedDeviceId || undefined)}
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            >
              Retry camera
            </Button>
          ) : (
            <Button
              variant="primary"
              size="sm"
              onClick={handleCapture}
              disabled={status !== 'ready' || !consent}
              isLoading={status === 'capturing'}
              leftIcon={status === 'saved' ? <CheckCircle2 className="w-4 h-4" /> : <Camera className="w-4 h-4" />}
            >
              {status === 'saved' ? 'Saved' : isUpdate ? 'Save new Face ID' : 'Capture Face ID'}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="relative w-full aspect-[4/3] rounded-[14px] overflow-hidden bg-[#1C1B1A] border border-qg-line">
          {preview ? (
            <img
              src={preview}
              alt="Registered Face ID"
              className="w-full h-full object-cover"
            />
          ) : (
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`w-full h-full object-cover -scale-x-100 transition-opacity duration-200 ${
                status === 'ready' || status === 'capturing' ? 'opacity-100' : 'opacity-0'
              }`}
            />
          )}

          {/* Subtle editorial oval alignment guide */}
          {(status === 'ready' || status === 'capturing') && !preview && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="w-[46%] h-[70%] rounded-full border border-white/65 shadow-[0_0_0_999px_rgba(28,27,26,0.34)]" />
            </div>
          )}

          {status === 'saved' && (
            <div className="absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-qg-forest text-white text-xs font-medium inline-flex items-center gap-1.5 shadow-sm">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Face ID registered
            </div>
          )}

          {(status === 'starting' || status === 'error') && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 p-6 text-center text-[#F7F1E8]">
              {status === 'starting' ? (
                <Loader2 className="w-6 h-6 animate-spin text-[#CED4B8]" />
              ) : (
                <Camera className="w-6 h-6 text-[#DDAA61]" />
              )}
              <p className="text-[13px] max-w-xs leading-relaxed text-[#E7E1D6]">{message}</p>
            </div>
          )}
        </div>

        {cameras.length > 1 && status !== 'saved' && (
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="face-id-camera-select" className="text-xs font-medium text-qg-muted shrink-0">
              Camera
            </label>
            <select
              id="face-id-camera-select"
              value={selectedDeviceId}
              onChange={(e) => handleCameraChange(e.target.value)}
              className="flex-1 h-9 px-3 rounded-[10px] border border-qg-line bg-qg-surface text-[12.5px] text-qg-ink focus:outline-none focus:border-qg-cobalt"
            >
              {cameras.map((cam, idx) => (
                <option key={cam.deviceId || idx} value={cam.deviceId}>
                  {cam.label || `Camera ${idx + 1}`}
                </option>
              ))}
            </select>
          </div>
        )}

        <p
          className={`text-[13px] leading-snug ${
            status === 'saved'
              ? 'text-qg-mint-ink font-medium'
              : status === 'error'
                ? 'text-qg-peach-ink'
                : 'text-qg-secondary'
          }`}
        >
          {message}
        </p>

        <label className="flex items-start gap-2.5 text-[12.5px] text-qg-muted cursor-pointer select-none leading-relaxed">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
            className="mt-0.5 w-4 h-4 rounded accent-[#224228] shrink-0 cursor-pointer"
          />
          <span>I consent to encrypted Face ID verification for my exams.</span>
        </label>
      </div>
    </ModalShell>
  );
};
