import React, { useEffect, useRef, useState } from 'react';
import { Scissors, RotateCcw, Lock, Unlock, ExternalLink } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';

interface VideoPlayerProps {
  title: string;
  videoId?: string;
  startSeconds?: number;
  endSeconds?: number;
  clipLabel?: string;
  currentTimeSeconds?: number;
  onComplete?: () => void;
  onTimeUpdate?: (seconds: number) => void;
  className?: string;
}

const formatClipClock = (seconds: number) => {
  const safe = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  title,
  videoId,
  startSeconds = 0,
  endSeconds = 0,
  clipLabel,
  currentTimeSeconds,
  onComplete,
  onTimeUpdate,
  className = '',
}) => {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const { t } = useTranslation();

  const safeStart = Math.max(0, Math.floor(startSeconds || 0));
  const safeEnd = Math.max(0, Math.floor(endSeconds || 0));
  const hasClip = safeEnd > safeStart;
  const clipDuration = hasClip ? safeEnd - safeStart : 0;

  const [lockToClip, setLockToClip] = useState(true);
  const [replayNonce, setReplayNonce] = useState(0);
  const [liveTime, setLiveTime] = useState<number>(safeStart);

  const onCompleteRef = useRef(onComplete);
  const onTimeUpdateRef = useRef(onTimeUpdate);
  const lockToClipRef = useRef(lockToClip);
  const clipEndedRef = useRef(false);

  useEffect(() => { onCompleteRef.current = onComplete; }, [onComplete]);
  useEffect(() => { onTimeUpdateRef.current = onTimeUpdate; }, [onTimeUpdate]);
  useEffect(() => { lockToClipRef.current = lockToClip; }, [lockToClip]);

  useEffect(() => {
    clipEndedRef.current = false;
    setLiveTime(safeStart);
  }, [videoId, safeStart, safeEnd, replayNonce]);

  // Handshake with YouTube IFrame API so infoDelivery (currentTime / state) reliably streams
  const sendCommand = (func: string, args: any[] = []) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage(JSON.stringify({ event: 'command', func, args }), '*');
  };

  const handleIframeLoad = () => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(JSON.stringify({ event: 'listening', id: 'qg-player' }), '*');
      window.setTimeout(() => {
        win.postMessage(JSON.stringify({ event: 'listening', id: 'qg-player' }), '*');
      }, 600);
    } catch {
      // ignore cross-origin handshake errors
    }
  };

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!event.origin.includes('youtube')) return;
      try {
        const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        if (data.event === 'infoDelivery' && data.info && data.info.currentTime !== undefined) {
          const sec = Number(data.info.currentTime);
          if (!Number.isFinite(sec)) return;

          if (hasClip && lockToClipRef.current) {
            if (sec < safeStart - 1) {
              sendCommand('seekTo', [safeStart, true]);
              setLiveTime(safeStart);
              return;
            }
            if (sec >= safeEnd) {
              sendCommand('pauseVideo', []);
              setLiveTime(safeEnd);
              if (!clipEndedRef.current) {
                clipEndedRef.current = true;
                onTimeUpdateRef.current?.(safeEnd);
                onCompleteRef.current?.();
              }
              return;
            }
          }

          setLiveTime(sec);
          onTimeUpdateRef.current?.(sec);
        }

        if (data.event === 'onStateChange' && data.info === 0) {
          if (!clipEndedRef.current) {
            clipEndedRef.current = true;
            onCompleteRef.current?.();
          }
        }
      } catch {
        // ignore non-JSON messages
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [hasClip, safeStart, safeEnd]);

  const handleReplayClip = () => {
    clipEndedRef.current = false;
    setLiveTime(safeStart);
    sendCommand('seekTo', [safeStart, true]);
    sendCommand('playVideo', []);
    setReplayNonce((n) => n + 1);
  };

  if (!videoId) {
    return (
      <div className={`w-full ${className}`}>
        <div className="rounded-[28px] bg-[#050816] border border-slate-800 shadow-2xl p-3 md:p-4">
          <div className="relative aspect-video overflow-hidden rounded-[22px] bg-[#0b0f19] flex items-center justify-center">
            <div className="text-center">
              <div className="w-12 h-12 border-4 border-[#06B6D4] border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
              <p className="text-slate-400 text-sm">{t('player.preparing')}</p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Literally cut the YouTube embed using exact start & end seconds derived from the study plan!
  const params = new URLSearchParams({
    enablejsapi: '1',
    origin: window.location.origin,
    autoplay: '0',
    rel: '0',
    modestbranding: '1',
  });
  if (safeStart > 0) params.set('start', String(safeStart));
  if (hasClip) params.set('end', String(safeEnd));

  const embedUrl = `https://www.youtube-nocookie.com/embed/${videoId}?${params.toString()}`;
  const displayTime = Math.max(safeStart, currentTimeSeconds ?? liveTime);
  const clipElapsed = hasClip ? Math.max(0, Math.min(clipDuration, displayTime - safeStart)) : 0;
  const clipPct = hasClip && clipDuration > 0 ? Math.round((clipElapsed / clipDuration) * 100) : 0;
  const watchOnYtUrl = `https://www.youtube.com/watch?v=${videoId}${safeStart > 0 ? `&t=${safeStart}s` : ''}`;

  return (
    <div className={`w-full ${className}`}>
      <div className="rounded-[28px] bg-[#050816] border border-slate-800 shadow-2xl p-3 md:p-4 space-y-3">
        <div className="relative aspect-video overflow-hidden rounded-[22px] bg-[#0b0f19]">
          <iframe
            key={`${videoId}-${safeStart}-${safeEnd}-${replayNonce}`}
            ref={iframeRef}
            src={embedUrl}
            title={title}
            onLoad={handleIframeLoad}
            className="absolute inset-0 h-full w-full border-none block animate-fade-in"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
          />
        </div>

        {/* Study-Plan Cut Video Control Bar */}
        {hasClip && (
          <div className="rounded-2xl bg-[#0b1120] border border-slate-800/90 px-4 py-3 flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 font-mono font-bold text-[10px] uppercase tracking-wider">
                  <Scissors className="w-3 h-3" />
                  {clipLabel || 'Study Plan Cut'}
                </span>
                <span className="font-mono font-bold text-white text-[11px]">
                  {formatClipClock(safeStart)} → {formatClipClock(safeEnd)}
                </span>
                <span className="font-mono text-slate-400 text-[10px]">
                  ({Math.max(1, Math.round(clipDuration / 60))}m clip)
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleReplayClip}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" /> Replay Cut
                </button>
                <button
                  type="button"
                  onClick={() => setLockToClip((v) => !v)}
                  className={`px-2.5 py-1 rounded-lg border text-[10px] font-bold flex items-center gap-1 cursor-pointer ${
                    lockToClip
                      ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                      : 'bg-slate-800 border-slate-700 text-slate-400'
                  }`}
                  title="Keep playback strictly inside today's cut YouTube segment"
                >
                  {lockToClip ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                  {lockToClip ? 'Locked to Cut' : 'Unlocked'}
                </button>
                <a
                  href={watchOnYtUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="px-2.5 py-1 rounded-lg bg-slate-800/70 hover:bg-slate-700 border border-slate-700 text-slate-300 text-[10px] font-bold flex items-center gap-1"
                >
                  YouTube <ExternalLink className="w-2.5 h-2.5" />
                </a>
              </div>
            </div>

            {/* Segment-Relative Progress Track */}
            <div className="flex items-center gap-3 text-[10px] font-mono text-slate-400">
              <span>{formatClipClock(clipElapsed)}</span>
              <div className="flex-1 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-cyan-400 to-emerald-400 transition-all duration-300"
                  style={{ width: `${clipPct}%` }}
                />
              </div>
              <span>{formatClipClock(clipDuration)}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
