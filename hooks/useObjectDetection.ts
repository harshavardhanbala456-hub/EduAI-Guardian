import React, { useState, useEffect, useCallback, useRef } from 'react';

// Shape of the proctoring detection response
export interface Detection {
  bbox?: [number, number, number, number];
  class: string;
  score: number;
  data?: any;
}

// Cloud API base URL - priority: env var > hardcoded HF endpoint > localhost fallback
const PROCTORING_API_BASE = (
  (typeof process !== 'undefined' && process.env?.REACT_APP_PROCTORING_API_URL) ||
  'https://venkat6789-proctoringengine.hf.space'
).replace(/\/$/, '');

const API_ENDPOINT = `${PROCTORING_API_BASE}/analyze-frame`;
const HEALTH_ENDPOINT = `${PROCTORING_API_BASE}/health`;

// Performance tuning constants (optimized for low-latency cloud analysis)
const DETECTION_INTERVAL_MS = 1400;  // Balanced cadence for cloud proctoring
const CAPTURE_WIDTH = 416;           // Compact JPEG (~9-16KB) for fast HF cloud RTT (~370-500ms)
const CAPTURE_HEIGHT = 312;
const JPEG_QUALITY = 0.6;
const REQUEST_TIMEOUT_MS = 8000;
const MAX_RETRIES = 1;

// Calibrated NMS + containment dedup for direct HF v1.0 fallback responses
function dedupBoxes<T extends { bbox?: [number, number, number, number]; score: number }>(items: T[], iouThreshold = 0.38): T[] {
  const sorted = [...items].sort((a, b) => b.score - a.score);
  const kept: T[] = [];
  for (const cand of sorted) {
    const cb = cand.bbox;
    if (!cb || cb.length !== 4) {
      kept.push(cand);
      continue;
    }
    const overlaps = kept.some((k) => {
      const kb = k.bbox;
      if (!kb || kb.length !== 4) return false;
      const ix1 = Math.max(kb[0], cb[0]);
      const iy1 = Math.max(kb[1], cb[1]);
      const ix2 = Math.min(kb[2], cb[2]);
      const iy2 = Math.min(kb[3], cb[3]);
      const inter = Math.max(0, ix2 - ix1) * Math.max(0, iy2 - iy1);
      if (inter <= 0) return false;
      const areaK = Math.max(1, (kb[2] - kb[0]) * (kb[3] - kb[1]));
      const areaC = Math.max(1, (cb[2] - cb[0]) * (cb[3] - cb[1]));
      const iou = inter / (areaK + areaC - inter);
      const contain = inter / Math.min(areaK, areaC);
      return Math.max(iou, contain * 0.85) >= iouThreshold;
    });
    if (!overlaps) kept.push(cand);
  }
  return kept;
}

export const useObjectDetection = (videoRef: React.RefObject<HTMLVideoElement | null>, enabled: boolean = true) => {
  const [detections, setDetections] = useState<Detection[]>([]);
  const [loading, setLoading] = useState(false);
  const [apiHealthy, setApiHealthy] = useState<boolean | null>(null);
  const requestRef = useRef<number>(undefined);
  const lastDetectionTime = useRef<number>(0);
  const isFetching = useRef<boolean>(false);
  const retryCount = useRef<number>(0);
  const consecutiveFailures = useRef<number>(0);

  // Connection health check on mount
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;

    const checkHealth = async () => {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10000);
        const res = await fetch(HEALTH_ENDPOINT, { signal: controller.signal });
        clearTimeout(timeout);
        if (!cancelled && res.ok) {
          const data = await res.json();
          setApiHealthy(data.status === 'healthy');
          console.log('[Proctoring] Cloud API health:', data);
        }
      } catch (err) {
        if (!cancelled) {
          console.warn('[Proctoring] Cloud API health check failed:', err);
          setApiHealthy(false);
        }
      }
    };

    checkHealth();
    return () => { cancelled = true; };
  }, [enabled]);

  // Parse enrollment ID from URL hash query parameters for calibration reference photo
  const getEnrollmentId = (): string | null => {
    try {
      const hash = window.location.hash;
      if (hash.includes('?')) {
        const params = new URLSearchParams(hash.split('?')[1]);
        return params.get('enrollmentId');
      }
    } catch (e) {
      console.warn('[useObjectDetection] Failed to parse enrollmentId from URL hash:', e);
    }
    return null;
  };

  // Normalize detection objects - handles both 'class' and 'className' field names from API
  const normalizeDetection = (d: any): Detection => ({
    bbox: d.bbox,
    class: d.class || d.className || 'unknown',
    score: d.score,
    data: d.data
  });

  const detect = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !enabled || video.readyState !== 4) {
      requestRef.current = requestAnimationFrame(detect);
      return;
    }

    const now = Date.now();
    // Dynamic throttle: increase interval after consecutive failures to avoid hammering
    const effectiveInterval = consecutiveFailures.current > 2
      ? DETECTION_INTERVAL_MS * 2
      : DETECTION_INTERVAL_MS;

    if (now - lastDetectionTime.current < effectiveInterval || isFetching.current) {
      requestRef.current = requestAnimationFrame(detect);
      return;
    }

    // Capture the frame snapshot using canvas
    const canvas = document.createElement('canvas');
    canvas.width = CAPTURE_WIDTH;
    canvas.height = CAPTURE_HEIGHT;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      requestRef.current = requestAnimationFrame(detect);
      return;
    }

    try {
      isFetching.current = true;

      // Draw mirrored video frame matching the CameraPreview output
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const currentBase64 = canvas.toDataURL('image/jpeg', JPEG_QUALITY);

      // Retrieve cached calibration reference image from localStorage
      const enrollId = getEnrollmentId();
      const referenceBase64 = enrollId ? localStorage.getItem(`proctoring_reference_photo_${enrollId}`) : null;

      // Prepare request with AbortController timeout
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

      const response = await fetch(API_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          current_image: currentBase64,
          reference_image: referenceBase64 || undefined,
          mode: 'laptop',
        })
      });

      clearTimeout(timeout);

      if (response.ok) {
        const result = await response.json();
        const mappedDetections: Detection[] = [];

        // Reset failure tracking on success
        consecutiveFailures.current = 0;
        retryCount.current = 0;

        const isV2 = String(result.model_version || '1.0.0').startsWith('2.');

        // 1. Process identity lock verification status
        if (result.same_person === false && (!isV2 || result.identity_checked)) {
          mappedDetections.push({
            class: 'identity_mismatch',
            score: 1.0 - (result.same_person_confidence || 0),
            data: { reason: result.identity_reason || 'Active candidate face does not match calibration ID reference.' }
          });
        }

        // 2. Map & NMS-deduplicate detections (fixes HF v1.0 0.20 person / 0.12 phone / 1-laptop false positives)
        const rawList: Detection[] = Array.isArray(result.detections) ? result.detections.map(normalizeDetection) : [];
        const persons = dedupBoxes(rawList.filter((d) => (d.class === 'person' || d.class === 'ssd_person') && d.score >= (isV2 ? 0.45 : 0.52)), 0.35);
        const phones = dedupBoxes(rawList.filter((d) => d.class === 'cell phone' && d.score >= (isV2 ? 0.36 : 0.42)), 0.40);
        const laptops = dedupBoxes(
          rawList.filter(
            (d) =>
              (d.class === 'laptop' && d.score >= 0.45) ||
              (d.class === 'suspicious_object' && d.data?.item === 'laptop' && d.score >= 0.45)
          ),
          0.38
        );
        const books = dedupBoxes(
          rawList.filter(
            (d) =>
              ((d.class === 'book' || d.class === 'remote') && d.score >= 0.55) ||
              (d.class === 'suspicious_object' && d.data?.item && d.data.item !== 'laptop' && d.score >= 0.55)
          ),
          0.40
        );
        const faces = dedupBoxes(rawList.filter((d) => d.class === 'face'), 0.35);

        persons.forEach((p) => mappedDetections.push({ ...p, class: 'person' }));
        phones.forEach((ph) => mappedDetections.push(ph));
        laptops.forEach((lp) => mappedDetections.push({ ...lp, class: 'laptop' }));
        books.forEach((bk) => mappedDetections.push(bk));
        faces.forEach((f) => mappedDetections.push(f));

        // 3. Calibrated violation flags
        const v = result.violations;
        const personCount = isV2 ? Number(result.person_count ?? persons.length) : persons.length;
        const faceCount = isV2 ? Number(result.face_count ?? faces.length) : faces.length;
        const laptopCount = isV2 ? Number(result.laptop_count ?? laptops.length) : laptops.length;

        if (personCount > 1 || faceCount > 1) {
          mappedDetections.push({ class: 'multiple_people_detected', score: 1.0 });
        }
        if (Math.max(personCount, faceCount) === 0) {
          mappedDetections.push({ class: 'no_person', score: 1.0 });
        }
        if (laptopCount > 1) {
          mappedDetections.push({ class: 'suspicious_object', score: 0.95, data: { originalClass: 'multiple_laptops', count: laptopCount } });
        }
        if (v?.face_covered && personCount > 0 && faceCount === 0) {
          mappedDetections.push({ class: 'face_covered', score: 0.9 });
        }
        if (v?.head_turned && v?.head_pose && v.head_pose !== 'center') {
          const mainFace = mappedDetections.find((d) => d.class === 'face');
          if (mainFace) {
            mainFace.data = { ...mainFace.data, pose: v.head_pose };
          } else {
            mappedDetections.push({
              class: 'face',
              score: 0.95,
              data: { pose: v.head_pose, isPartial: false },
            });
          }
        }

        setDetections(mappedDetections);
        lastDetectionTime.current = now;
      } else {
        consecutiveFailures.current++;
        console.warn(`[Proctoring] API response ${response.status}:`, await response.text().catch(() => ''));
      }
    } catch (err: any) {
      consecutiveFailures.current++;

      // Retry once on abort/network error
      if (retryCount.current < MAX_RETRIES && (err.name === 'AbortError' || err.message?.includes('Failed to fetch'))) {
        retryCount.current++;
        console.warn(`[Proctoring] Request failed, retry ${retryCount.current}/${MAX_RETRIES}:`, err.message);
      } else {
        retryCount.current = 0;
        console.warn('[Proctoring] Cloud API connection error:', err.message || err);
      }
    } finally {
      isFetching.current = false;
      requestRef.current = requestAnimationFrame(detect);
    }
  }, [enabled, videoRef]);

  useEffect(() => {
    if (enabled) {
      requestRef.current = requestAnimationFrame(detect);
    }
    return () => {
      if (requestRef.current) cancelAnimationFrame(requestRef.current);
    };
  }, [enabled, detect]);

  return { loading, detections, apiHealthy };
};
