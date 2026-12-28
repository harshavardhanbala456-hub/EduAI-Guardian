import React, { useEffect, useRef } from 'react';

export interface DetectionBox {
  class: string;
  label?: string;
  score?: number;
  bbox?: [number, number, number, number];
  bbox_norm?: [number, number, number, number];
  data?: Record<string, any>;
  suppressed?: boolean;
}

export interface CameraTelemetry {
  seq?: number;
  ts?: number;
  source?: 'laptop' | 'mobile';
  frame_w?: number;
  frame_h?: number;
  person_count?: number;
  face_count?: number;
  laptop_count?: number;
  phone_count?: number;
  headphone_count?: number;
  monitor_count?: number;
  keyboard_count?: number;
  mouse_count?: number;
  book_count?: number;
  remote_count?: number;
  phone_confidence?: number;
  laptop_confidence?: number;
  headphone_confidence?: number;
  head_pose?: string;
  yaw?: number;
  pitch?: number;
  student_face_status?: string;
  ai_status?: string;
  latency_ms?: number;
  model_version?: string;
  engine_name?: string;
  electronics_items?: Array<{ label: string; score: number; bbox_norm?: [number, number, number, number] }>;
  detections?: DetectionBox[];
  violations?: Record<string, any>;
  thresholds?: Record<string, number>;
  soft_warning?: boolean;
  same_person?: boolean;
  identity_checked?: boolean;
  identity_uncertain?: boolean;
}

interface DetectionOverlayCanvasProps {
  detections: DetectionBox[] | undefined | null;
  frameWidth?: number;
  frameHeight?: number;
  /** 'contain' prevents cropping portrait phones; 'cover' matches object-cover video/img. */
  fit?: 'contain' | 'cover';
  /** Set true ONLY when backend analyzed an unmirrored frame while the DOM element is CSS-mirrored. */
  mirrorX?: boolean;
  showCoords?: boolean;
  /** Compact mode for small sidebar/admin card thumbnails. */
  compact?: boolean;
  /** Current total counts for context-aware color coding (e.g. >1 laptop turns red). */
  laptopCount?: number;
  personCount?: number;
  className?: string;
}

const SKIP_BOX_CLASSES = new Set([
  'multiple_people_detected',
  'no_person',
  'face_covered',
  'identity_mismatch',
]);

function pickColor(det: DetectionBox, laptopCount: number, personCount: number): {
  stroke: string;
  fill: string;
  badgeBg: string;
  badgeText: string;
  displayLabel: string;
} {
  const cls = (det.class || '').toLowerCase();
  const item = String(det.data?.item || det.label || cls).toLowerCase();
  const score = Number(det.score ?? 0);

  if (det.suppressed) {
    return {
      stroke: 'rgba(148,163,184,0.45)',
      fill: 'rgba(148,163,184,0.06)',
      badgeBg: 'rgba(51,65,85,0.75)',
      badgeText: '#cbd5e1',
      displayLabel: `${item} (bg)`,
    };
  }

  // Confirmed prohibited electronics & items
  if (
    cls === 'cell phone' ||
    cls === 'phone' ||
    cls === 'headphone' ||
    cls === 'earphone' ||
    item.includes('phone') ||
    item.includes('headphone') ||
    item.includes('earbud')
  ) {
    const isSoft = score > 0 && score < 0.55;
    return isSoft
      ? {
          stroke: '#fbbf24',
          fill: 'rgba(251,191,36,0.14)',
          badgeBg: 'rgba(180,83,9,0.92)',
          badgeText: '#fef3c7',
          displayLabel: `${item}?`,
        }
      : {
          stroke: '#ef4444',
          fill: 'rgba(239,68,68,0.16)',
          badgeBg: 'rgba(185,28,28,0.95)',
          badgeText: '#ffffff',
          displayLabel: item,
        };
  }

  // External monitor / TV / suspicious objects (book, remote, extra keyboard)
  if (
    cls === 'tv' ||
    cls === 'monitor' ||
    cls === 'suspicious_object' ||
    cls === 'book' ||
    cls === 'remote' ||
    item === 'book' ||
    item === 'remote' ||
    item === 'tv' ||
    item === 'monitor'
  ) {
    return {
      stroke: score >= 0.55 ? '#f97316' : '#fbbf24',
      fill: 'rgba(249,115,22,0.13)',
      badgeBg: 'rgba(154,52,18,0.92)',
      badgeText: '#ffedd5',
      displayLabel: item === 'suspicious_object' ? String(det.data?.item || 'item') : item === 'tv' ? 'monitor/tv' : item,
    };
  }

  // Laptop: 1 allowed = emerald, >1 = red
  if (cls === 'laptop') {
    if (laptopCount > 1) {
      return {
        stroke: '#ef4444',
        fill: 'rgba(239,68,68,0.14)',
        badgeBg: 'rgba(185,28,28,0.95)',
        badgeText: '#ffffff',
        displayLabel: 'extra laptop',
      };
    }
    return {
      stroke: '#38bdf8',
      fill: 'rgba(56,189,248,0.10)',
      badgeBg: 'rgba(3,105,161,0.90)',
      badgeText: '#e0f2fe',
      displayLabel: 'laptop',
    };
  }

  // Person: 1 = emerald, >1 = red
  if (cls === 'person') {
    if (personCount > 1) {
      return {
        stroke: '#ef4444',
        fill: 'rgba(239,68,68,0.12)',
        badgeBg: 'rgba(185,28,28,0.95)',
        badgeText: '#ffffff',
        displayLabel: 'person',
      };
    }
    return {
      stroke: 'rgba(195,245,60,0.85)',
      fill: 'rgba(195,245,60,0.05)',
      badgeBg: 'rgba(17,18,23,0.84)',
      badgeText: '#224228',
      displayLabel: 'person',
    };
  }

  // Face: green if center, amber if head turned
  if (cls === 'face') {
    const pose = String(det.data?.pose || 'center');
    const turned = pose !== 'center';
    return turned
      ? {
          stroke: '#fbbf24',
          fill: 'rgba(251,191,36,0.08)',
          badgeBg: 'rgba(146,64,14,0.92)',
          badgeText: '#fef3c7',
          displayLabel: `face ${pose}`,
        }
      : {
          stroke: '#10b981',
          fill: 'rgba(16,185,129,0.07)',
          badgeBg: 'rgba(6,95,70,0.90)',
          badgeText: '#d1fae5',
          displayLabel: 'face',
        };
  }

  // Passive desk peripherals (keyboard / mouse)
  if (cls === 'keyboard' || cls === 'mouse') {
    return {
      stroke: 'rgba(148,163,184,0.7)',
      fill: 'rgba(148,163,184,0.06)',
      badgeBg: 'rgba(30,41,59,0.82)',
      badgeText: '#e2e8f0',
      displayLabel: cls,
    };
  }

  return {
    stroke: '#224228',
    fill: 'rgba(195,245,60,0.08)',
    badgeBg: 'rgba(17,18,23,0.85)',
    badgeText: '#f8fafc',
    displayLabel: item || cls,
  };
}

/**
 * Tactical normalized bounding-box overlay canvas.
 * Maps normalized [0..1] coords to the exact rendered media rectangle (object-contain or object-cover)
 * so boxes never drift on portrait phones, landscape laptops, or resized admin cards.
 */
export const DetectionOverlayCanvas: React.FC<DetectionOverlayCanvasProps> = ({
  detections,
  frameWidth,
  frameHeight,
  fit = 'contain',
  mirrorX = false,
  showCoords = false,
  compact = false,
  laptopCount = 0,
  personCount = 0,
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const draw = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cw = Math.round(rect.width * dpr);
      const ch = Math.round(rect.height * dpr);
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, rect.width, rect.height);

      if (!detections || detections.length === 0) return;

      const srcW = frameWidth && frameWidth > 0 ? frameWidth : rect.width;
      const srcH = frameHeight && frameHeight > 0 ? frameHeight : rect.height;

      const scale =
        fit === 'cover'
          ? Math.max(rect.width / srcW, rect.height / srcH)
          : Math.min(rect.width / srcW, rect.height / srcH);
      const drawW = srcW * scale;
      const drawH = srcH * scale;
      const offsetX = (rect.width - drawW) * 0.5;
      const offsetY = (rect.height - drawH) * 0.5;

      const fontSize = compact ? 9 : 10;
      ctx.font = `700 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.textBaseline = 'middle';

      for (const det of detections) {
        if (!det || SKIP_BOX_CLASSES.has(det.class)) continue;

        let nx1: number;
        let ny1: number;
        let nx2: number;
        let ny2: number;
        if (det.bbox_norm && det.bbox_norm.length === 4) {
          [nx1, ny1, nx2, ny2] = det.bbox_norm;
        } else if (det.bbox && det.bbox.length === 4 && frameWidth && frameHeight) {
          nx1 = det.bbox[0] / frameWidth;
          ny1 = det.bbox[1] / frameHeight;
          nx2 = det.bbox[2] / frameWidth;
          ny2 = det.bbox[3] / frameHeight;
        } else {
          continue;
        }

        // Clamp strictly into [0, 1]
        nx1 = Math.max(0, Math.min(1, nx1));
        ny1 = Math.max(0, Math.min(1, ny1));
        nx2 = Math.max(0, Math.min(1, nx2));
        ny2 = Math.max(0, Math.min(1, ny2));
        if (nx2 <= nx1 || ny2 <= ny1) continue;

        if (mirrorX) {
          const mx1 = 1 - nx2;
          const mx2 = 1 - nx1;
          nx1 = mx1;
          nx2 = mx2;
        }

        const x = offsetX + nx1 * drawW;
        const y = offsetY + ny1 * drawH;
        const w = (nx2 - nx1) * drawW;
        const h = (ny2 - ny1) * drawH;
        if (w < 6 || h < 6) continue;

        const style = pickColor(det, laptopCount, personCount);

        // Soft fill + crisp hairline frame
        ctx.fillStyle = style.fill;
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = style.stroke;
        ctx.lineWidth = det.suppressed ? 1 : compact ? 1.2 : 1.5;
        ctx.setLineDash(det.suppressed ? [3, 3] : []);
        ctx.strokeRect(x, y, w, h);
        ctx.setLineDash([]);

        // Tactical corner brackets (inspired by reference repo's corner reticle)
        if (!det.suppressed) {
          const cLen = Math.min(compact ? 8 : 13, w * 0.28, h * 0.28);
          ctx.lineWidth = compact ? 2 : 2.6;
          ctx.beginPath();
          // Top-left
          ctx.moveTo(x, y + cLen); ctx.lineTo(x, y); ctx.lineTo(x + cLen, y);
          // Top-right
          ctx.moveTo(x + w - cLen, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + cLen);
          // Bottom-left
          ctx.moveTo(x, y + h - cLen); ctx.lineTo(x, y + h); ctx.lineTo(x + cLen, y + h);
          // Bottom-right
          ctx.moveTo(x + w - cLen, y + h); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w, y + h - cLen);
          ctx.stroke();
        }

        // Pill label with confidence (+ optional normalized coords)
        const pct = det.score ? ` ${Math.round(det.score * 100)}%` : '';
        const coordText =
          showCoords && !compact && !det.suppressed
            ? ` [${Math.round(nx1 * 100)},${Math.round(ny1 * 100)}]`
            : '';
        const text = `${style.displayLabel.toUpperCase()}${pct}${coordText}`;
        const padX = compact ? 3 : 5;
        const badgeH = compact ? 13 : 16;
        const badgeW = Math.min(rect.width - 4, ctx.measureText(text).width + padX * 2);
        const bx = Math.max(2, Math.min(rect.width - badgeW - 2, x));
        const by = y > badgeH + 3 ? y - badgeH - 2 : Math.min(rect.height - badgeH - 2, y + 2);

        ctx.fillStyle = style.badgeBg;
        ctx.fillRect(bx, by, badgeW, badgeH);
        ctx.fillStyle = style.badgeText;
        ctx.fillText(text, bx + padX, by + badgeH * 0.5 + 0.5);
      }
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [detections, frameWidth, frameHeight, fit, mirrorX, showCoords, compact, laptopCount, personCount]);

  return (
    <canvas
      ref={canvasRef}
      className={`pointer-events-none select-none absolute inset-0 w-full h-full ${className}`}
    />
  );
};

interface TelemetryBadgeStripProps {
  telemetry?: CameraTelemetry | null;
  compact?: boolean;
}

export const TelemetryBadgeStrip: React.FC<TelemetryBadgeStripProps> = ({ telemetry, compact = false }) => {
  if (!telemetry) return null;
  const laptops = Number(telemetry.laptop_count ?? 0);
  const phones = Number(telemetry.phone_count ?? 0);
  const headphones = Number(telemetry.headphone_count ?? 0);
  const monitors = Number(telemetry.monitor_count ?? 0);
  const persons = Number(telemetry.person_count ?? 0);
  const books = Number(telemetry.book_count ?? 0);
  const pose = telemetry.head_pose || 'center';
  const yaw = typeof telemetry.yaw === 'number' ? Math.round(telemetry.yaw) : null;
  const pitch = typeof telemetry.pitch === 'number' ? Math.round(telemetry.pitch) : null;

  const chipCls = (tone: 'ok' | 'warn' | 'bad' | 'neutral') => {
    if (tone === 'bad') return 'bg-red-500/20 border-red-500/50 text-red-200';
    if (tone === 'warn') return 'bg-amber-500/20 border-amber-500/40 text-amber-200';
    if (tone === 'ok') return 'bg-emerald-500/15 border-emerald-500/35 text-emerald-200';
    return 'bg-white/5 border-white/10 text-slate-300';
  };

  return (
    <div className={`flex flex-wrap gap-1 font-mono ${compact ? 'text-[8.5px]' : 'text-[9.5px]'} font-bold`}>
      <span className={`px-1.5 py-0.5 rounded border ${chipCls(persons === 1 ? 'ok' : persons > 1 ? 'bad' : 'warn')}`}>
        P:{persons}
      </span>
      <span className={`px-1.5 py-0.5 rounded border ${chipCls(laptops === 1 ? 'ok' : laptops > 1 ? 'bad' : 'warn')}`}>
        LAP:{laptops}
      </span>
      <span className={`px-1.5 py-0.5 rounded border ${chipCls(phones > 0 ? 'bad' : 'ok')}`}>
        PHN:{phones}
      </span>
      <span className={`px-1.5 py-0.5 rounded border ${chipCls(headphones > 0 ? 'bad' : 'neutral')}`}>
        HP:{headphones}
      </span>
      {(monitors > 0 || books > 0) && (
        <span className={`px-1.5 py-0.5 rounded border ${chipCls('warn')}`}>
          {monitors > 0 ? `TV:${monitors}` : ''}{monitors > 0 && books > 0 ? ' ' : ''}{books > 0 ? `BK:${books}` : ''}
        </span>
      )}
      {!compact && yaw !== null && pitch !== null && (
        <span className={`px-1.5 py-0.5 rounded border ${chipCls(pose === 'center' ? 'neutral' : 'warn')}`}>
          {pose.toUpperCase()} {yaw}°/{pitch}°
        </span>
      )}
      {typeof telemetry.latency_ms === 'number' && (
        <span className="px-1.5 py-0.5 rounded border bg-black/40 border-white/10 text-[#CED4B8]">
          {Math.round(telemetry.latency_ms)}ms
        </span>
      )}
    </div>
  );
};
