import React, { useEffect, useRef, useState, useImperativeHandle, forwardRef } from 'react';
import { Camera, AlertTriangle, CheckCircle2, RefreshCw, ShieldAlert } from 'lucide-react';
import { Button } from '../ui/Button';

interface CameraPreviewProps {
  onPermissionGranted?: () => void;
  onPermissionDenied?: (message: string) => void;
  onVideoReady?: (videoEl: HTMLVideoElement) => void;
  onStreamEnded?: () => void;
  permissionGranted: boolean;
  faceDetected: boolean;
  statusLabel?: string;
  autoStart?: boolean;
  minimalUI?: boolean;
  /** Optional canvas overlay rendered precisely over the live video frame. */
  overlay?: React.ReactNode;
}

export interface CameraHandle {
  takeScreenshot: () => string | null;
  videoElement: HTMLVideoElement | null;
  restartCamera: () => Promise<void>;
}

export const CameraPreview = forwardRef<CameraHandle, CameraPreviewProps>(({
  onPermissionGranted = () => {},
  onPermissionDenied,
  onVideoReady,
  onStreamEnded,
  permissionGranted,
  faceDetected,
  statusLabel,
  autoStart = false,
  minimalUI = false,
  overlay,
}, ref) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [error, setError] = useState<string>('');
  const [starting, setStarting] = useState<boolean>(false);
  const hasAutoStarted = useRef(false);

  const stopStream = (s: MediaStream | null) => {
    if (s) {
      s.getTracks().forEach((track) => {
        track.onended = null;
        track.stop();
      });
    }
  };

  const startCamera = async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      const msg = 'Camera API requires a secure HTTPS connection (or localhost) and a modern browser.';
      setError(msg);
      onPermissionDenied?.(msg);
      return;
    }

    setStarting(true);
    setError('');
    try {
      const mediaStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });

      mediaStream.getVideoTracks().forEach((track) => {
        track.onended = () => {
          setError('Laptop webcam disconnected or permission revoked.');
          onStreamEnded?.();
        };
      });

      setStream((prev) => {
        stopStream(prev);
        return mediaStream;
      });
      onPermissionGranted();
    } catch (err: any) {
      let msg = 'Camera access was denied or no webcam was found. Please allow camera permission and try again.';
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
        msg = 'Camera permission denied. Enable camera access in your browser address bar settings and click Retry.';
      } else if (err?.name === 'NotFoundError' || err?.name === 'DevicesNotFoundError') {
        msg = 'No laptop webcam detected. Connect a working camera before starting the examination.';
      } else if (err?.name === 'NotReadableError' || err?.name === 'TrackStartError') {
        msg = 'Your camera is currently in use by another application. Close other camera apps and click Retry.';
      }
      setError(msg);
      onPermissionDenied?.(msg);
    } finally {
      setStarting(false);
    }
  };

  useImperativeHandle(ref, () => ({
    takeScreenshot: () => {
      if (!videoRef.current || videoRef.current.readyState < 2 || !videoRef.current.videoWidth) {
        return null;
      }
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 480;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.72);
    },
    videoElement: videoRef.current,
    restartCamera: startCamera,
  }), [stream]);

  useEffect(() => {
    if (autoStart && !permissionGranted && !hasAutoStarted.current) {
      hasAutoStarted.current = true;
      startCamera();
    }
  }, [autoStart, permissionGranted]);

  useEffect(() => {
    if (videoRef.current && stream) {
      const el = videoRef.current;
      el.srcObject = stream;
      const handlePlaying = () => {
        onVideoReady?.(el);
      };
      if (el.readyState >= 3) {
        handlePlaying();
      } else {
        el.addEventListener('playing', handlePlaying, { once: true });
      }
      el.play().catch(() => {});
      return () => {
        el.removeEventListener('playing', handlePlaying);
      };
    }
  }, [stream, permissionGranted, onVideoReady]);

  useEffect(() => {
    return () => {
      stopStream(stream);
    };
  }, [stream]);

  if (!permissionGranted || !stream) {
    if (minimalUI) {
      return (
        <div className="w-full h-full min-h-[140px] bg-slate-950 rounded-xl flex flex-col items-center justify-center p-3 text-center border border-slate-700 gap-2">
          {error ? (
            <>
              <ShieldAlert className="w-5 h-5 text-red-400" />
              <span className="text-[10px] font-bold text-red-300 leading-tight">{error}</span>
              <button
                type="button"
                onClick={startCamera}
                className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[10px] font-bold"
              >
                Retry Camera
              </button>
            </>
          ) : (
            <>
              <RefreshCw className="w-5 h-5 text-[#c3f53c] animate-spin" />
              <span className="text-[10px] font-bold text-slate-400">Requesting camera permission...</span>
            </>
          )}
        </div>
      );
    }

    return (
      <div className="w-full max-w-[480px] aspect-[4/3] bg-slate-950 rounded-2xl flex flex-col items-center justify-center p-6 text-center border-2 border-slate-800 relative overflow-hidden">
        <div className="relative z-10 flex flex-col items-center">
          <div className={`w-14 h-14 rounded-2xl flex items-center justify-center mb-4 ${error ? 'bg-red-500/15' : 'bg-[#c3f53c]/15'}`}>
            {error ? <AlertTriangle className="w-7 h-7 text-red-400" /> : <Camera className="w-7 h-7 text-[#c3f53c]" />}
          </div>
          <h3 className="text-base font-bold text-white mb-1.5 font-display">
            {error ? 'Camera Permission Required' : 'Laptop Webcam Access'}
          </h3>
          <p className="text-slate-400 text-xs mb-5 max-w-xs leading-relaxed">
            {error || 'Explicit permission is required to activate your laptop camera for identity verification and monitoring.'}
          </p>
          <Button onClick={startCamera} disabled={starting} className="w-auto px-6 py-2.5 text-xs font-black uppercase tracking-wider">
            {starting ? 'Requesting Permission...' : error ? 'Retry Camera Access' : 'Allow & Start Camera'}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full mx-auto">
      <div className={`relative aspect-[4/3] rounded-xl overflow-hidden border-2 transition-colors duration-300 bg-black ${
        error ? 'border-red-500' : faceDetected ? 'border-[#10B981]' : 'border-[#F59E0B]'
      }`}>
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className="w-full h-full object-cover transform -scale-x-100"
        />
        {overlay}

        {error && (
          <div className="absolute inset-0 bg-slate-950/90 flex flex-col items-center justify-center p-4 text-center gap-2">
            <AlertTriangle className="w-6 h-6 text-red-400" />
            <p className="text-[11px] text-red-200 font-semibold">{error}</p>
            <button
              type="button"
              onClick={startCamera}
              className="px-3 py-1.5 rounded-lg bg-[#c3f53c] text-slate-950 text-[10px] font-black uppercase tracking-wider"
            >
              Reconnect
            </button>
          </div>
        )}

        <div className="absolute bottom-0 left-0 right-0 p-2.5 bg-gradient-to-t from-black/85 to-transparent flex items-center justify-between">
          <div className={`flex items-center gap-1.5 text-[11px] font-bold ${faceDetected ? 'text-[#10B981]' : 'text-[#F59E0B]'}`}>
            {faceDetected ? <CheckCircle2 className="w-3.5 h-3.5" /> : <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
            <span>{statusLabel || (faceDetected ? 'Face Verified' : 'Scanning Face...')}</span>
          </div>
          <span className="text-[9px] text-white/80 font-mono bg-black/50 px-1.5 py-0.5 rounded">
            LIVE
          </span>
        </div>
      </div>
    </div>
  );
});
