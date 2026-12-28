/**
 * Real Client-Side AI Proctoring Engine.
 * Powered by TensorFlow.js + MediaPipe FaceMesh (@tensorflow-models/face-landmarks-detection)
 * and COCO-SSD (@tensorflow-models/coco-ssd).
 *
 * Provides:
 * - Real face detection & face counting
 * - Normalized 48-dim geometric facial descriptor extraction (for real identity verification)
 * - Head pose estimation (center / left / right / up / down)
 * - Real multiple-person & prohibited object detection (cell phone, book, laptop)
 * - Conservative uncertainty handling (no auto-accusations on uncertain detections)
 */

import * as tf from '@tensorflow/tfjs';
import * as cocoSsd from '@tensorflow-models/coco-ssd';
import * as faceLandmarksDetection from '@tensorflow-models/face-landmarks-detection';

export interface FaceAnalysisResult {
  faceCount: number;
  descriptor: number[] | null;
  pose: 'center' | 'left' | 'right' | 'up' | 'down';
  isPartial: boolean;
  confidence: number;
  boxes: Array<{ x: number; y: number; width: number; height: number }>;
}

export interface ObjectAnalysisResult {
  personCount: number;
  phoneDetected: boolean;
  phoneCount: number;
  phoneConfidence: number;
  laptopCount: number;
  laptopConfidence: number;
  suspiciousObjects: Array<{ label: string; score: number }>;
  rawDetections: Array<{ class: string; score: number; bbox: number[] }>;
}

export interface FrameAIResult {
  face: FaceAnalysisResult;
  objects: ObjectAnalysisResult;
  timestamp: number;
}

let tfReadyPromise: Promise<void> | null = null;
let faceDetectorPromise: Promise<faceLandmarksDetection.FaceLandmarksDetector> | null = null;
let objectDetectorPromise: Promise<cocoSsd.ObjectDetection> | null = null;

async function ensureTfReady(): Promise<void> {
  if (!tfReadyPromise) {
    tfReadyPromise = (async () => {
      try {
        await tf.ready();
        if (tf.getBackend() !== 'webgl') {
          await tf.setBackend('webgl').catch(() => tf.setBackend('cpu'));
        }
      } catch {
        await tf.setBackend('cpu');
      }
    })();
  }
  return tfReadyPromise;
}

export async function loadFaceDetector(): Promise<faceLandmarksDetection.FaceLandmarksDetector> {
  if (!faceDetectorPromise) {
    faceDetectorPromise = (async () => {
      await ensureTfReady();
      const model = faceLandmarksDetection.SupportedModels.MediaPipeFaceMesh;
      return faceLandmarksDetection.createDetector(model, {
        runtime: 'tfjs',
        maxFaces: 4,
        refineLandmarks: false,
      });
    })().catch((err) => {
      faceDetectorPromise = null;
      throw err;
    });
  }
  return faceDetectorPromise;
}

export async function loadObjectDetector(): Promise<cocoSsd.ObjectDetection> {
  if (!objectDetectorPromise) {
    objectDetectorPromise = (async () => {
      await ensureTfReady();
      return cocoSsd.load({ base: 'lite_mobilenet_v2' });
    })().catch((err) => {
      objectDetectorPromise = null;
      throw err;
    });
  }
  return objectDetectorPromise;
}

function dist(a: { x: number; y: number; z?: number }, b: { x: number; y: number; z?: number }): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = ((a.z ?? 0) - (b.z ?? 0)) * 0.5;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * Extract a scale- and translation-invariant geometric facial descriptor
 * from MediaPipe FaceMesh 468 landmarks. Returns a normalized numeric vector.
 */
export function extractFaceDescriptor(
  keypoints: Array<{ x: number; y: number; z?: number }>
): number[] | null {
  if (!keypoints || keypoints.length < 300) return null;

  const pt = (idx: number) => keypoints[idx];
  const leftEyeOuter = pt(33);
  const rightEyeOuter = pt(263);
  const interOcular = dist(leftEyeOuter, rightEyeOuter);
  if (!interOcular || interOcular < 8) return null;

  // Canonical anchor pairs capturing facial proportions, structure, eye spacing,
  // nose bridge, mouth shape, jawline, and brow height.
  const pairs: Array<[number, number]> = [
    // Eye geometry
    [33, 133], [362, 263], [133, 362], [159, 145], [386, 374],
    [33, 159], [263, 386], [133, 145], [362, 374],
    // Eyebrows relative to eyes & nose
    [70, 159], [105, 159], [107, 133], [336, 362], [334, 386], [300, 386],
    [107, 336], [70, 300],
    // Nose bridge & nostrils
    [168, 1], [168, 6], [6, 1], [1, 2], [98, 327], [1, 98], [1, 327],
    [168, 33], [168, 263], [1, 33], [1, 263],
    // Mouth & lips
    [61, 291], [13, 14], [1, 13], [1, 61], [1, 291], [61, 152], [291, 152],
    [2, 13], [14, 152],
    // Face silhouette / jaw / cheekbones
    [10, 152], [234, 454], [127, 356], [58, 288], [172, 397],
    [234, 152], [454, 152], [10, 234], [10, 454], [127, 152], [356, 152],
  ];

  const raw = pairs.map(([a, b]) => dist(pt(a), pt(b)) / interOcular);
  // L2 normalize vector to stabilize cosine similarity
  const norm = Math.sqrt(raw.reduce((sum, v) => sum + v * v, 0));
  if (!norm || !Number.isFinite(norm)) return null;
  return raw.map((v) => Number((v / norm).toFixed(6)));
}

function estimatePose(
  keypoints: Array<{ x: number; y: number }>,
  imgW: number,
  imgH: number
): 'center' | 'left' | 'right' | 'up' | 'down' {
  const nose = keypoints[1];
  const lEye = keypoints[33];
  const rEye = keypoints[263];
  const lMouth = keypoints[61];
  const rMouth = keypoints[291];
  if (!nose || !lEye || !rEye || !lMouth || !rMouth) return 'center';

  const eyeDist = Math.abs((rEye.x - lEye.x));
  if (eyeDist < 1) return 'center';
  const minEyeX = Math.min(lEye.x, rEye.x);
  const hRatio = (nose.x - minEyeX) / eyeDist;

  const midEyeY = (lEye.y + rEye.y) / 2;
  const midMouthY = (lMouth.y + rMouth.y) / 2;
  const faceHeight = Math.abs(midMouthY - midEyeY);
  if (faceHeight < 1) return 'center';
  const vRatio = (nose.y - midEyeY) / faceHeight;

  if (hRatio < 0.24) return 'left';
  if (hRatio > 0.76) return 'right';
  if (vRatio > 0.85) return 'down';
  if (vRatio < 0.20) return 'up';
  // Suppress unused param warning while keeping signature explicit
  void imgW;
  void imgH;
  return 'center';
}

export function cosineSimilarity(vecA: number[], vecB: number[]): number {
  if (!vecA.length || vecA.length !== vecB.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < vecA.length; i++) {
    dot += vecA[i] * vecB[i];
    na += vecA[i] * vecA[i];
    nb += vecB[i] * vecB[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
}

function computeIoU(a: number[], b: number[]): number {
  const ax1 = a[0], ay1 = a[1], ax2 = a[0] + a[2], ay2 = a[1] + a[3];
  const bx1 = b[0], by1 = b[1], bx2 = b[0] + b[2], by2 = b[1] + b[3];
  const ix1 = Math.max(ax1, bx1);
  const iy1 = Math.max(ay1, by1);
  const ix2 = Math.min(ax2, bx2);
  const iy2 = Math.min(ay2, by2);
  const inter = Math.max(0, ix2 - ix1) * Math.max(0, iy2 - iy1);
  if (inter <= 0) return 0;
  const areaA = Math.max(1, a[2] * a[3]);
  const areaB = Math.max(1, b[2] * b[3]);
  // Check both classic IoU and containment ratio (prevents nested head-inside-body double counting!)
  const iou = inter / (areaA + areaB - inter);
  const containment = inter / Math.min(areaA, areaB);
  return Math.max(iou, containment * 0.8);
}

/** Deduplicate overlapping/nested bounding boxes from COCO-SSD / FaceMesh using greedy NMS. */
function deduplicateBoxes<T extends { score: number; bbox: number[] }>(
  items: T[],
  overlapThreshold: number = 0.38
): T[] {
  const sorted = [...items].sort((a, b) => b.score - a.score);
  const kept: T[] = [];
  for (const item of sorted) {
    if (!kept.some((k) => computeIoU(k.bbox, item.bbox) >= overlapThreshold)) {
      kept.push(item);
    }
  }
  return kept;
}

function renderEnhancedCanvas(
  source: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement,
  filter: string = 'none',
  maxWidth: number = 640
): HTMLCanvasElement | null {
  const srcW = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
  const srcH = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
  if (!srcW || !srcH) return null;
  const scale = Math.min(1, maxWidth / srcW);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(srcW * scale));
  canvas.height = Math.max(1, Math.round(srcH * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  if (filter !== 'none' && 'filter' in ctx) {
    ctx.filter = filter;
  }
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export async function analyzeFaces(
  source: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement
): Promise<FaceAnalysisResult> {
  const detector = await loadFaceDetector();
  const baseCanvas = renderEnhancedCanvas(source, 'none', 640);
  const width = baseCanvas ? baseCanvas.width : (source instanceof HTMLVideoElement ? source.videoWidth : source.width);
  const height = baseCanvas ? baseCanvas.height : (source instanceof HTMLVideoElement ? source.videoHeight : source.height);

  if (!width || !height) {
    return {
      faceCount: 0,
      descriptor: null,
      pose: 'center',
      isPartial: false,
      confidence: 0,
      boxes: [],
    };
  }

  // Pass 1: clean 2D canvas frame (far more reliable across WebGL/GPU drivers than raw <video>)
  let faces = await detector.estimateFaces(baseCanvas || source, { flipHorizontal: false });

  // Pass 2: gentle brightness & contrast boost for dim rooms or backlit webcams
  if (!faces || faces.length === 0) {
    const brightCanvas = renderEnhancedCanvas(source, 'brightness(1.25) contrast(1.2)', 640);
    if (brightCanvas) {
      faces = await detector.estimateFaces(brightCanvas, { flipHorizontal: false });
    }
  }

  // Pass 3: horizontal flip retry (handles mirrored camera streams)
  if (!faces || faces.length === 0) {
    faces = await detector.estimateFaces(baseCanvas || source, { flipHorizontal: true });
  }

  if (!faces || faces.length === 0) {
    return {
      faceCount: 0,
      descriptor: null,
      pose: 'center',
      isPartial: false,
      confidence: 0,
      boxes: [],
    };
  }

  // Filter out tiny/ghost detections (shadows, posters, doorframes) and deduplicate overlapping boxes
  const rawFaceItems = faces
    .map((f) => ({
      face: f,
      score: f.box.width * f.box.height,
      bbox: [f.box.xMin, f.box.yMin, f.box.width, f.box.height],
    }))
    .filter((item) => item.face.box.width >= 36 && item.face.box.height >= 36);

  const uniqueFaces = deduplicateBoxes(rawFaceItems, 0.35).map((item) => item.face);
  if (uniqueFaces.length === 0) {
    return {
      faceCount: 0,
      descriptor: null,
      pose: 'center',
      isPartial: false,
      confidence: 0,
      boxes: [],
    };
  }

  const primary = uniqueFaces[0];
  const kp = primary.keypoints as Array<{ x: number; y: number; z?: number }>;
  const descriptor = extractFaceDescriptor(kp);
  const pose = estimatePose(kp, width, height);

  const boxes = uniqueFaces.map((f) => ({
    x: f.box.xMin,
    y: f.box.yMin,
    width: f.box.width,
    height: f.box.height,
  }));

  const b = primary.box;
  const isPartial =
    b.xMin < 4 || b.yMin < 4 || b.xMax > width - 4 || b.yMax > height - 4;

  return {
    faceCount: uniqueFaces.length,
    descriptor,
    pose,
    isPartial,
    confidence: descriptor ? 0.92 : 0.55,
    boxes,
  };
}

export async function analyzeObjects(
  source: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement,
  minScore: number = 0.58
): Promise<ObjectAnalysisResult> {
  const detector = await loadObjectDetector();
  const canvas = renderEnhancedCanvas(source, 'none', 640);
  const predictions = await detector.detect(canvas || source);

  // Use strong thresholds + NMS/containment deduplication so 1 person/laptop is NEVER double-counted
  const personThreshold = Math.max(0.58, minScore);
  const personBoxes = deduplicateBoxes(
    predictions.filter((p) => p.class === 'person' && p.score >= personThreshold),
    0.32
  );
  const phoneBoxes = deduplicateBoxes(
    predictions.filter((p) => p.class === 'cell phone' && p.score >= 0.55),
    0.40
  );
  const laptopBoxes = deduplicateBoxes(
    predictions.filter((p) => p.class === 'laptop' && p.score >= 0.52),
    0.38
  );
  const suspicious = deduplicateBoxes(
    predictions.filter(
      (p) =>
        (p.class === 'book' || p.class === 'remote' || (p.class === 'laptop' && laptopBoxes.length > 1)) &&
        p.score >= 0.60
    ),
    0.40
  ).map((p) => ({ label: p.class, score: Number(p.score.toFixed(2)) }));

  return {
    personCount: personBoxes.length,
    phoneDetected: phoneBoxes.length > 0,
    phoneCount: phoneBoxes.length,
    phoneConfidence: phoneBoxes.length
      ? Number(Math.max(...phoneBoxes.map((p) => p.score)).toFixed(2))
      : 0,
    laptopCount: laptopBoxes.length,
    laptopConfidence: laptopBoxes.length
      ? Number(Math.max(...laptopBoxes.map((p) => p.score)).toFixed(2))
      : 0,
    suspiciousObjects: suspicious,
    rawDetections: predictions.map((p) => ({
      class: p.class,
      score: Number(p.score.toFixed(2)),
      bbox: p.bbox,
    })),
  };
}

export async function captureVideoFrame(
  video: HTMLVideoElement,
  maxWidth: number = 480,
  quality: number = 0.65,
  mirror: boolean = false
): Promise<string | null> {
  if (!video || video.readyState < 2 || !video.videoWidth) return null;
  const scale = Math.min(1, maxWidth / video.videoWidth);
  const w = Math.max(1, Math.round(video.videoWidth * scale));
  const h = Math.max(1, Math.round(video.videoHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  if (mirror) {
    ctx.translate(w, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(video, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', quality);
}

export function drawVideoToCanvas(
  video: HTMLVideoElement,
  maxWidth: number = 480
): HTMLCanvasElement | null {
  if (!video || video.readyState < 2 || !video.videoWidth) return null;
  const scale = Math.min(1, maxWidth / video.videoWidth);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas;
}
