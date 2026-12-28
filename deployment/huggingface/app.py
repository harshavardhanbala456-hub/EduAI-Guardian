"""
QuantumGuard Proctoring Engine v3.2.0
Dual-Head CPU-Optimized Exam Proctoring API (Zero PyTorch / Zero TensorFlow / Zero MediaPipe Bloat).

Architecture (Empirically benchmarked across 71 real student exam photos):
  1. Primary Detector: YOLO11s Dynamic Simplify+NMS ONNX (COCO 80 classes, C2PSA small-object attention).
     - laptop mode: 416x416 (~51ms CPU, strong phone/person/laptop/tv/book/remote recall)
     - mobile mode: 512x512 (~84ms CPU, catches flat/angled/small phones next to laptops!)
     - Built-in ONNX NMS output (1, 300, 6) -> zero Python NMS overhead.
     - Class names resolved dynamically from ONNX metadata (never fragile hard-coded indices).
  2. Specialist Headphone Detector: SentinelVision YOLOv8n ONNX (416x416, ~21ms CPU, parallel thread).
     - ONLY consumes the `headphone` class (benchmark showed SentinelVision had 0 false headphone hits
       across all 71 real photos, while avoiding its domain-shift book/person/phone errors!).
  3. Static-Region False-Positive Suppression: per-session occupancy grid (adapted from SentinelVision)
     with `held_by_person` escape hatch so stationary background shelves/lamps are suppressed while
     phones held still in a student's hand are ALWAYS reported.
  4. Face Detection + 5-Point Landmarks: OpenCV FaceDetectorYN (YuNet 2023mar ONNX, ~4-8ms).
  5. Hybrid Head Pose Estimation: geometric eye/nose/mouth ratios + solvePnP (<0.3ms).
  6. Biometric Identity Lock: OpenCV FaceRecognizerSF (SFace 2021dec ONNX, frontal-gated, LRU cache).
  7. Normalized Coordinates (`bbox_norm: [nx1, ny1, nx2, ny2]`) + pixel `bbox` + `frame_w/frame_h`
     + canonical `thresholds` dict (single source of truth across engine, Django, and React overlays).
"""
import ast
import base64
import hashlib
import logging
import os
import threading
import time
import warnings
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np
import onnxruntime as ort
import uvicorn
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from static_region_filter import SessionStaticFilterPool

warnings.filterwarnings("ignore", category=FutureWarning, module="google")

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(message)s")
logger = logging.getLogger("QuantumGuardProctorV32")

ENGINE_VERSION = "3.2.0"
MODELS_DIR = os.getenv("MODELS_DIR", "/app/models")
YOLO11S_MODEL_PATH = os.path.join(MODELS_DIR, "yolo11s_dynamic_simplify_nms.onnx")
YOLO11N_FALLBACK_PATH = os.path.join(MODELS_DIR, "yolo11n.onnx")
SENTINEL_HP_MODEL_PATH = os.path.join(MODELS_DIR, "sentinelvision_yolov8n.onnx")
YUNET_MODEL_PATH = os.path.join(MODELS_DIR, "face_detection_yunet_2023mar.onnx")
SFACE_MODEL_PATH = os.path.join(MODELS_DIR, "face_recognition_sface_2021dec.onnx")

# Avoid OpenCV + ONNX Runtime thread-pool fighting during concurrent dual-cam requests
try:
    cv2.setNumThreads(1)
except Exception:
    pass

# Classes tracked from primary COCO YOLO11s detector (resolved by NAME from metadata)
TRACKED_COCO_CLASSES = frozenset({
    "person", "laptop", "cell phone", "book", "remote", "tv", "keyboard", "mouse"
})
DEFAULT_COCO_NAMES = {
    0: "person", 62: "tv", 63: "laptop", 64: "mouse",
    65: "remote", 66: "keyboard", 67: "cell phone", 73: "book",
}
DEFAULT_SV_NAMES = {
    0: "book", 1: "cell phone", 2: "headphone", 3: "laptop", 4: "person", 5: "tv",
}

# Empirically calibrated single-source-of-truth thresholds (71-photo real benchmark):
# - YOLO11s@512 caught all 4/4 real phones (0.518, 0.538, 0.389->0.541, 0.921) with 0 FPs across 67 clean frames.
# - SentinelVision headphone-only caught 0 FPs across all 71 frames.
CONF_THRESH = {
    "person": 0.45,
    "cell phone": 0.35,   # soft visual warning floor
    "laptop": 0.35,
    "headphone": 0.32,    # soft visual warning floor
    "book": 0.55,
    "remote": 0.58,       # catches back-facing phones misclassified as remote (e.g. 0.662) with 0 FPs on clean frames
    "tv": 0.58,
    "keyboard": 0.35,
    "mouse": 0.35,
}
CANONICAL_THRESHOLDS = {
    "phone_soft": 0.35,
    "phone_block": 0.50,
    "headphone_soft": 0.32,
    "headphone_block": 0.48,
    "book_block": 0.55,
    "laptop": 0.35,
    "tv": 0.58,
    "remote": 0.58,
    "person": 0.45,
    "cell phone": 0.35,
    "headphone": 0.32,
}

NMS_IOU_THRESH = 0.40
SFACE_COSINE_MATCH_THRESHOLD = 0.363  # Official OpenCV Zoo LFW match threshold
SFACE_UNCERTAIN_FLOOR = 0.260         # 0.260..0.363 = uncertain (never auto-block!)

_YUNET_LOCK = threading.Lock()
_SFACE_LOCK = threading.Lock()
_STATS_LOCK = threading.Lock()
_CACHE_LOCK = threading.Lock()

_EXECUTOR = ThreadPoolExecutor(max_workers=3, thread_name_prefix="qg_infer")
_STATIC_FILTERS = SessionStaticFilterPool(max_sessions=128, idle_ttl=300.0)
_REF_EMBED_CACHE: "OrderedDict[str, np.ndarray]" = OrderedDict()
_REF_CACHE_MAX = 256
_STATS = {"requests": 0, "total_ms_sum": 0.0, "warmup_ms": 0.0}


def _build_ort_session(model_path: str, threads: int = 2) -> ort.InferenceSession:
    opts = ort.SessionOptions()
    opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    opts.intra_op_num_threads = threads
    opts.inter_op_num_threads = 1
    opts.add_session_config_entry("session.intra_op.allow_spinning", "0")
    return ort.InferenceSession(model_path, sess_options=opts, providers=["CPUExecutionProvider"])


def _parse_names_metadata(sess: ort.InferenceSession, fallback: Dict[int, str]) -> Dict[int, str]:
    try:
        meta = sess.get_modelmeta().custom_metadata_map or {}
        raw = meta.get("names")
        if raw:
            parsed = ast.literal_eval(raw)
            if isinstance(parsed, dict):
                return {int(k): str(v).strip().lower() for k, v in parsed.items()}
    except Exception:
        pass
    return dict(fallback)


# ─── Load Primary Detector (YOLO11s Dynamic NMS preferred, fallback YOLO11n) ───
YOLO_AVAILABLE = False
YOLO_MODEL_NAME = "none"
yolo_session: Optional[ort.InferenceSession] = None
yolo_input_name = ""
yolo_names: Dict[int, str] = {}
yolo_has_builtin_nms = False
try:
    ort_threads = int(os.getenv("ORT_THREADS", "2"))
    chosen_path = YOLO11S_MODEL_PATH if os.path.isfile(YOLO11S_MODEL_PATH) else YOLO11N_FALLBACK_PATH
    YOLO_MODEL_NAME = "yolo11s-onnx-nms" if chosen_path == YOLO11S_MODEL_PATH else "yolo11n-onnx"
    yolo_session = _build_ort_session(chosen_path, threads=ort_threads)
    yolo_input_name = yolo_session.get_inputs()[0].name
    yolo_names = _parse_names_metadata(yolo_session, DEFAULT_COCO_NAMES)
    out_shape = yolo_session.get_outputs()[0].shape
    yolo_has_builtin_nms = len(out_shape) == 3 and out_shape[2] == 6
    t_w = time.perf_counter()
    for sz in (416, 512):
        yolo_session.run(None, {yolo_input_name: np.zeros((1, 3, sz, sz), dtype=np.float32)})
    _STATS["warmup_ms"] = round((time.perf_counter() - t_w) * 1000.0, 1)
    YOLO_AVAILABLE = True
    logger.info(
        "%s loaded (builtin_nms=%s, warmup 416+512=%.1fms)",
        YOLO_MODEL_NAME, yolo_has_builtin_nms, _STATS["warmup_ms"],
    )
except Exception as exc:
    logger.exception("Failed to load primary YOLO ONNX model: %s", exc)

# ─── Load SentinelVision Headphone-Only Specialist (Zero FP across 71 real photos) ───
HEADPHONE_MODEL_AVAILABLE = False
sv_session: Optional[ort.InferenceSession] = None
sv_input_name = ""
sv_headphone_idx: Optional[int] = None
if os.path.isfile(SENTINEL_HP_MODEL_PATH):
    try:
        sv_session = _build_ort_session(SENTINEL_HP_MODEL_PATH, threads=1)
        sv_input_name = sv_session.get_inputs()[0].name
        sv_names = _parse_names_metadata(sv_session, DEFAULT_SV_NAMES)
        sv_headphone_idx = next((i for i, n in sv_names.items() if "headphone" in n or "ear" in n), None)
        if sv_headphone_idx is not None:
            sv_session.run(None, {sv_input_name: np.zeros((1, 3, 416, 416), dtype=np.float32)})
            HEADPHONE_MODEL_AVAILABLE = True
            logger.info("SentinelVision headphone-only specialist loaded (class_id=%d).", sv_headphone_idx)
        else:
            logger.warning("SentinelVision model missing headphone class label: %s", sv_names)
    except Exception as exc:
        logger.warning("Failed to load SentinelVision headphone ONNX: %s", exc)

# ─── Load YuNet Face Detector + SFace Identity Recognizer ──────────────
YUNET_AVAILABLE = False
yunet_detector = None
try:
    yunet_detector = cv2.FaceDetectorYN.create(
        model=YUNET_MODEL_PATH,
        config="",
        input_size=(320, 320),
        score_threshold=0.70,
        nms_threshold=0.30,
        top_k=50,
    )
    YUNET_AVAILABLE = True
    logger.info("OpenCV YuNet face detector loaded.")
except Exception as exc:
    logger.exception("Failed to load YuNet ONNX from %s: %s", YUNET_MODEL_PATH, exc)

SFACE_AVAILABLE = False
sface_recognizer = None
try:
    sface_recognizer = cv2.FaceRecognizerSF.create(model=SFACE_MODEL_PATH, config="")
    SFACE_AVAILABLE = True
    logger.info("OpenCV SFace identity recognizer loaded.")
except Exception as exc:
    logger.exception("Failed to load SFace ONNX from %s: %s", SFACE_MODEL_PATH, exc)

GEMINI_AVAILABLE = bool(os.getenv("GEMINI_API_KEY", "").strip())

ENGINE_NAME = (
    f"{YOLO_MODEL_NAME}+sv-hp+yunet+sface" if HEADPHONE_MODEL_AVAILABLE else f"{YOLO_MODEL_NAME}+yunet+sface"
)

# ─── FastAPI App ──────────────────────────────────────────────────────
app = FastAPI(
    title="QuantumGuard Proctoring Engine v3.2",
    description="Dual-head CPU ONNX engine: YOLO11s-NMS + SentinelVision headphone-only + YuNet + SFace + StaticRegionFilter.",
    version=ENGINE_VERSION,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ProctoringFrameRequest(BaseModel):
    current_image: str = Field(description="Base64 encoded JPEG/PNG active camera frame.")
    reference_image: Optional[str] = Field(default=None)
    ref_hash: Optional[str] = Field(default=None)
    mode: Optional[str] = Field(default="laptop")
    verify_identity: Optional[bool] = Field(default=None)
    session_key: Optional[str] = Field(default="")


class EnrollReferenceRequest(BaseModel):
    reference_image: str
    ref_hash: Optional[str] = None


# ─── Fast Decode & Geometry Helpers ───────────────────────────────────
def _decode_bytes(img_bytes: bytes) -> np.ndarray:
    if not img_bytes:
        raise HTTPException(status_code=400, detail="Empty image payload.")
    arr = np.frombuffer(img_bytes, dtype=np.uint8)
    bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if bgr is None or bgr.size == 0:
        raise HTTPException(status_code=400, detail="Invalid JPEG/PNG image bytes.")
    return bgr


def _decode_base64(b64_str: str) -> Tuple[np.ndarray, bytes]:
    try:
        raw = b64_str.split(",", 1)[1] if "," in b64_str else b64_str
        img_bytes = base64.b64decode(raw)
        return _decode_bytes(img_bytes), img_bytes
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid base64 image data.")


def _letterbox(bgr: np.ndarray, size: int) -> Tuple[np.ndarray, float, int, int]:
    h, w = bgr.shape[:2]
    scale = min(size / w, size / h)
    nw, nh = int(round(w * scale)), int(round(h * scale))
    resized = cv2.resize(bgr, (nw, nh), interpolation=cv2.INTER_LINEAR) if (w, h) != (nw, nh) else bgr
    pad_x = (size - nw) // 2
    pad_y = (size - nh) // 2
    canvas = np.full((size, size, 3), 114, dtype=np.uint8)
    canvas[pad_y:pad_y + nh, pad_x:pad_x + nw] = resized
    blob = cv2.dnn.blobFromImage(canvas, scalefactor=1.0 / 255.0, size=(size, size), swapRB=True, crop=False)
    return blob, scale, pad_x, pad_y


def _norm_box(bbox: List[float], w: int, h: int) -> List[float]:
    fw = float(max(1, w))
    fh = float(max(1, h))
    return [
        round(max(0.0, min(1.0, bbox[0] / fw)), 4),
        round(max(0.0, min(1.0, bbox[1] / fh)), 4),
        round(max(0.0, min(1.0, bbox[2] / fw)), 4),
        round(max(0.0, min(1.0, bbox[3] / fh)), 4),
    ]


def _box_iou_or_containment(a: List[float], b: List[float]) -> float:
    ix1, iy1 = max(a[0], b[0]), max(a[1], b[1])
    ix2, iy2 = min(a[2], b[2]), min(a[3], b[3])
    inter = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
    if inter <= 0.0:
        return 0.0
    area_a = max(1.0, (a[2] - a[0]) * (a[3] - a[1]))
    area_b = max(1.0, (b[2] - b[0]) * (b[3] - b[1]))
    iou = inter / (area_a + area_b - inter)
    contain = inter / min(area_a, area_b)
    return max(iou, contain * 0.85)


def _nms_dedup(items: List[Dict[str, Any]], threshold: float = NMS_IOU_THRESH) -> List[Dict[str, Any]]:
    if len(items) <= 1:
        return items
    items.sort(key=lambda x: x["score"], reverse=True)
    kept: List[Dict[str, Any]] = []
    for cand in items:
        if not any(_box_iou_or_containment(k["bbox"], cand["bbox"]) >= threshold for k in kept):
            kept.append(cand)
    return kept


# ─── Stage 1a: Primary YOLO11s-NMS ONNX Object Detection ──────────────
def _run_primary_yolo(bgr: np.ndarray, mode: str) -> Tuple[Dict[str, List[Dict[str, Any]]], float]:
    t0 = time.perf_counter()
    buckets: Dict[str, List[Dict[str, Any]]] = {c: [] for c in TRACKED_COCO_CLASSES}
    if not YOLO_AVAILABLE or yolo_session is None:
        return buckets, 0.0

    # 512px on mobile catches tiny flat phones next to laptops; 416px on laptop keeps ~50ms responsiveness
    imgsz = 512 if mode == "mobile" else 416
    h, w = bgr.shape[:2]
    img_area = float(max(1, w * h))
    blob, scale, pad_x, pad_y = _letterbox(bgr, imgsz)
    out = yolo_session.run(None, {yolo_input_name: blob})[0]

    if yolo_has_builtin_nms:
        for row in out[0]:
            score = float(row[4])
            cid = int(row[5])
            cls_name = yolo_names.get(cid)
            if not cls_name or cls_name not in TRACKED_COCO_CLASSES:
                continue
            if score < CONF_THRESH[cls_name]:
                continue
            x1 = float(np.clip((row[0] - pad_x) / scale, 0.0, float(w)))
            y1 = float(np.clip((row[1] - pad_y) / scale, 0.0, float(h)))
            x2 = float(np.clip((row[2] - pad_x) / scale, 0.0, float(w)))
            y2 = float(np.clip((row[3] - pad_y) / scale, 0.0, float(h)))
            bw, bh = x2 - x1, y2 - y1
            if bw < 10.0 or bh < 10.0:
                continue
            if cls_name == "cell phone" and (bw * bh) / img_area < 0.0025:
                continue
            px_box = [round(x1, 1), round(y1, 1), round(x2, 1), round(y2, 1)]
            buckets[cls_name].append({
                "class": cls_name,
                "score": round(score, 3),
                "bbox": px_box,
                "bbox_norm": _norm_box(px_box, w, h),
            })
    else:
        preds = out[0].T
        target_ids = np.array([i for i, n in yolo_names.items() if n in TRACKED_COCO_CLASSES], dtype=np.int32)
        target_scores = preds[:, 4 + target_ids]
        min_global = min(CONF_THRESH[c] for c in TRACKED_COCO_CLASSES)
        keep_mask = target_scores.max(axis=1) >= min_global
        if np.any(keep_mask):
            kp, ks = preds[keep_mask], target_scores[keep_mask]
            bi = np.argmax(ks, axis=1)
            bs = ks[np.arange(len(kp)), bi]
            bc = target_ids[bi]
            cx, cy, bw_a, bh_a = kp[:, 0], kp[:, 1], kp[:, 2], kp[:, 3]
            for i in range(len(kp)):
                cls_name = yolo_names[int(bc[i])]
                score = float(bs[i])
                if score < CONF_THRESH[cls_name]:
                    continue
                x1 = float(np.clip((cx[i] - bw_a[i] * 0.5 - pad_x) / scale, 0.0, float(w)))
                y1 = float(np.clip((cy[i] - bh_a[i] * 0.5 - pad_y) / scale, 0.0, float(h)))
                x2 = float(np.clip((cx[i] + bw_a[i] * 0.5 - pad_x) / scale, 0.0, float(w)))
                y2 = float(np.clip((cy[i] + bh_a[i] * 0.5 - pad_y) / scale, 0.0, float(h)))
                if (x2 - x1) < 10.0 or (y2 - y1) < 10.0:
                    continue
                if cls_name == "cell phone" and ((x2 - x1) * (y2 - y1)) / img_area < 0.0025:
                    continue
                px_box = [round(x1, 1), round(y1, 1), round(x2, 1), round(y2, 1)]
                buckets[cls_name].append({
                    "class": cls_name,
                    "score": round(score, 3),
                    "bbox": px_box,
                    "bbox_norm": _norm_box(px_box, w, h),
                })

    for cls_name in buckets:
        buckets[cls_name] = _nms_dedup(buckets[cls_name], threshold=0.36 if cls_name == "person" else 0.40)

    return buckets, round((time.perf_counter() - t0) * 1000.0, 2)


# ─── Stage 1b: SentinelVision Headphone-Only Specialist (Parallel!) ───
def _run_headphone_specialist(bgr: np.ndarray) -> Tuple[List[Dict[str, Any]], float]:
    t0 = time.perf_counter()
    if not HEADPHONE_MODEL_AVAILABLE or sv_session is None or sv_headphone_idx is None:
        return [], 0.0
    h, w = bgr.shape[:2]
    blob, scale, pad_x, pad_y = _letterbox(bgr, 416)
    preds = sv_session.run(None, {sv_input_name: blob})[0][0].T
    scores = preds[:, 4 + sv_headphone_idx]
    mask = scores >= CONF_THRESH["headphone"]
    items: List[Dict[str, Any]] = []
    if np.any(mask):
        kp, ks = preds[mask], scores[mask]
        cx, cy, bw, bh = kp[:, 0], kp[:, 1], kp[:, 2], kp[:, 3]
        for i in range(len(kp)):
            x1 = float(np.clip((cx[i] - bw[i] * 0.5 - pad_x) / scale, 0.0, float(w)))
            y1 = float(np.clip((cy[i] - bh[i] * 0.5 - pad_y) / scale, 0.0, float(h)))
            x2 = float(np.clip((cx[i] + bw[i] * 0.5 - pad_x) / scale, 0.0, float(w)))
            y2 = float(np.clip((cy[i] + bh[i] * 0.5 - pad_y) / scale, 0.0, float(h)))
            if (x2 - x1) < 10.0 or (y2 - y1) < 10.0:
                continue
            px_box = [round(x1, 1), round(y1, 1), round(x2, 1), round(y2, 1)]
            items.append({
                "class": "headphone",
                "score": round(float(ks[i]), 3),
                "bbox": px_box,
                "bbox_norm": _norm_box(px_box, w, h),
            })
        items = _nms_dedup(items, threshold=0.40)
    return items, round((time.perf_counter() - t0) * 1000.0, 2)


# ─── Stage 2: YuNet Face Detection + Hybrid Head Pose + SFace ID ──────
_MODEL_POINTS_5 = np.array([
    [-35.0, 35.0, -35.0],
    [35.0, 35.0, -35.0],
    [0.0, 0.0, 0.0],
    [-30.0, -40.0, -30.0],
    [30.0, -40.0, -30.0],
], dtype=np.float64)


def _estimate_head_pose(face_row: np.ndarray, img_w: int, img_h: int) -> Tuple[str, float, float]:
    try:
        lms = face_row[4:14].reshape((5, 2))
        r_eye, l_eye, nose, r_mouth, l_mouth = lms
        min_ex, max_ex = min(float(r_eye[0]), float(l_eye[0])), max(float(r_eye[0]), float(l_eye[0]))
        eye_dist = max_ex - min_ex
        if eye_dist <= 1.0:
            return "center", 0.0, 0.0
        h_ratio = (float(nose[0]) - min_ex) / eye_dist
        mid_eye_y = (float(r_eye[1]) + float(l_eye[1])) * 0.5
        mid_mouth_y = (float(r_mouth[1]) + float(l_mouth[1])) * 0.5
        face_h = mid_mouth_y - mid_eye_y
        if face_h <= 1.0:
            return "center", 0.0, 0.0
        v_ratio = (float(nose[1]) - mid_eye_y) / face_h
        yaw = (h_ratio - 0.5) * 90.0
        pitch = (v_ratio - 0.56) * 80.0

        focal = float(max(img_w, img_h))
        cam_mat = np.array([[focal, 0.0, img_w * 0.5], [0.0, focal, img_h * 0.5], [0.0, 0.0, 1.0]], dtype=np.float64)
        ok, rvec, _ = cv2.solvePnP(_MODEL_POINTS_5, lms.astype(np.float64), cam_mat, np.zeros((4, 1)), flags=cv2.SOLVEPNP_EPNP)
        if ok:
            rmat, _ = cv2.Rodrigues(rvec)
            angles, _, _, _, _, _ = cv2.RQDecomp3x3(rmat)
            if abs(angles[1]) < 75.0:
                yaw = 0.65 * yaw + 0.35 * float(angles[1])

        if h_ratio < 0.16:
            pose = "left"
        elif h_ratio > 0.84:
            pose = "right"
        elif v_ratio > 0.90:
            pose = "down"
        elif v_ratio < 0.16:
            pose = "up"
        else:
            pose = "center"
        return pose, round(float(yaw), 1), round(float(pitch), 1)
    except Exception:
        return "center", 0.0, 0.0


def _detect_faces_yunet(bgr: np.ndarray) -> List[np.ndarray]:
    if not YUNET_AVAILABLE or yunet_detector is None:
        return []
    h, w = bgr.shape[:2]
    with _YUNET_LOCK:
        yunet_detector.setInputSize((w, h))
        _, faces = yunet_detector.detect(bgr)
    if faces is None or len(faces) == 0:
        return []
    rows = [f for f in faces if float(f[14]) >= 0.70 and float(f[2]) >= 34.0 and float(f[3]) >= 34.0]
    rows.sort(key=lambda f: float(f[2]) * float(f[3]), reverse=True)
    return rows


def _extract_sface_embedding(bgr: np.ndarray, face_row: np.ndarray) -> Optional[np.ndarray]:
    if not SFACE_AVAILABLE or sface_recognizer is None:
        return None
    with _SFACE_LOCK:
        aligned = sface_recognizer.alignCrop(bgr, face_row)
        feat = sface_recognizer.feature(aligned)
    return feat.copy()


def _cache_get_ref(ref_hash: str) -> Optional[np.ndarray]:
    if not ref_hash:
        return None
    with _CACHE_LOCK:
        emb = _REF_EMBED_CACHE.get(ref_hash)
        if emb is not None:
            _REF_EMBED_CACHE.move_to_end(ref_hash)
        return emb


def _cache_set_ref(ref_hash: str, emb: np.ndarray) -> None:
    if not ref_hash:
        return
    with _CACHE_LOCK:
        _REF_EMBED_CACHE[ref_hash] = emb
        _REF_EMBED_CACHE.move_to_end(ref_hash)
        while len(_REF_EMBED_CACHE) > _REF_CACHE_MAX:
            _REF_EMBED_CACHE.popitem(last=False)


def _match_sface_cosine(ref_emb: np.ndarray, live_emb: np.ndarray) -> Tuple[bool, bool, float, float]:
    with _SFACE_LOCK:
        cos = float(sface_recognizer.match(ref_emb, live_emb, cv2.FaceRecognizerSF_FR_COSINE))
    if cos >= SFACE_COSINE_MATCH_THRESHOLD:
        conf = min(0.99, 0.72 + (cos - SFACE_COSINE_MATCH_THRESHOLD) * 0.90)
        return True, False, round(cos, 4), round(max(0.0, conf), 3)
    if cos >= SFACE_UNCERTAIN_FLOOR:
        return True, True, round(cos, 4), 0.55
    conf = min(0.98, 0.72 + (SFACE_UNCERTAIN_FLOOR - cos) * 1.15)
    return False, False, round(cos, 4), round(max(0.0, conf), 3)


def _is_frontal_face(face_row: np.ndarray, yaw: float, pitch: float) -> Tuple[bool, str]:
    fw, fh = float(face_row[2]), float(face_row[3])
    det_score = float(face_row[14])
    lms = face_row[4:14].reshape((5, 2))
    r_eye, l_eye, nose = lms[0], lms[1], lms[2]
    min_ex, max_ex = min(float(r_eye[0]), float(l_eye[0])), max(float(r_eye[0]), float(l_eye[0]))
    eye_dist = max_ex - min_ex
    if det_score < 0.85:
        return False, f"low detection score ({det_score:.2f})"
    if fw < 46.0 or fh < 54.0:
        return False, f"face too small ({int(fw)}x{int(fh)})"
    if eye_dist <= 10.0:
        return False, "eyes too close/side-profile"
    h_ratio = (float(nose[0]) - min_ex) / eye_dist
    if not (0.26 <= h_ratio <= 0.74):
        return False, f"side profile (h_ratio={h_ratio:.2f})"
    if abs(yaw) > 22.0 or abs(pitch) > 22.0:
        return False, f"non-frontal angle (yaw={yaw:.1f}, pitch={pitch:.1f})"
    return True, "frontal"


def _run_face_stage(
    bgr: np.ndarray,
    ref_bytes: Optional[bytes],
    ref_hash: Optional[str],
    verify_identity: bool,
) -> Dict[str, Any]:
    t0 = time.perf_counter()
    h, w = bgr.shape[:2]
    rows = _detect_faces_yunet(bgr)
    head_pose, yaw, pitch = "center", 0.0, 0.0
    faces_out: List[Dict[str, Any]] = []

    if rows:
        if float(rows[0][14]) >= 0.80:
            head_pose, yaw, pitch = _estimate_head_pose(rows[0], w, h)
        for idx, f in enumerate(rows):
            x, y, fw, fh = float(f[0]), float(f[1]), float(f[2]), float(f[3])
            px_box = [round(x, 1), round(y, 1), round(x + fw, 1), round(y + fh, 1)]
            faces_out.append({
                "bbox": px_box,
                "bbox_norm": _norm_box(px_box, w, h),
                "score": round(float(f[14]), 3),
                "isMain": idx == 0,
                "pose": head_pose if idx == 0 else "center",
                "yaw": yaw if idx == 0 else 0.0,
                "pitch": pitch if idx == 0 else 0.0,
            })

    face_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    same_person, same_person_conf = True, 1.0
    identity_checked, identity_uncertain = False, False
    identity_score, identity_method, identity_reason = None, "none", ""
    identity_ms = 0.0

    if verify_identity and SFACE_AVAILABLE and rows:
        ti = time.perf_counter()
        is_frontal, gate_reason = _is_frontal_face(rows[0], yaw, pitch)
        if not is_frontal:
            identity_reason = f"Skipped identity check ({gate_reason})"
            identity_ms = round((time.perf_counter() - ti) * 1000.0, 2)
        else:
            cache_key = ref_hash or (hashlib.sha256(ref_bytes).hexdigest() if ref_bytes else "")
            ref_emb = _cache_get_ref(cache_key)
            if ref_emb is None and ref_bytes:
                try:
                    ref_bgr = _decode_bytes(ref_bytes)
                    ref_rows = _detect_faces_yunet(ref_bgr)
                    if ref_rows:
                        ref_emb = _extract_sface_embedding(ref_bgr, ref_rows[0])
                        if ref_emb is not None and cache_key:
                            _cache_set_ref(cache_key, ref_emb)
                except Exception as exc:
                    logger.warning("Reference SFace enroll failed: %s", exc)
            if ref_emb is not None:
                try:
                    live_emb = _extract_sface_embedding(bgr, rows[0])
                    if live_emb is not None:
                        same_person, identity_uncertain, identity_score, same_person_conf = _match_sface_cosine(ref_emb, live_emb)
                        identity_checked = True
                        identity_method = "sface_onnx"
                        if identity_uncertain:
                            identity_reason = f"Uncertain match (SFace cosine={identity_score:.3f}, angle/lighting)."
                        elif same_person:
                            identity_reason = f"Verified match (SFace cosine={identity_score:.3f})."
                        else:
                            identity_reason = f"SFace cosine={identity_score:.3f} (below {SFACE_UNCERTAIN_FLOOR}) — face differs from enrolled student."
                except Exception as exc:
                    logger.warning("Live SFace compare failed: %s", exc)
            identity_ms = round((time.perf_counter() - ti) * 1000.0, 2)

    return {
        "faces": faces_out,
        "head_pose": head_pose,
        "yaw": yaw,
        "pitch": pitch,
        "same_person": same_person,
        "same_person_confidence": same_person_conf,
        "identity_checked": identity_checked,
        "identity_uncertain": identity_uncertain,
        "identity_score": identity_score,
        "identity_method": identity_method,
        "identity_reason": identity_reason,
        "face_ms": face_ms,
        "identity_ms": identity_ms,
    }


def _analyze_core(
    bgr: np.ndarray,
    mode: str,
    verify_identity: bool,
    ref_bytes: Optional[bytes] = None,
    ref_hash: Optional[str] = None,
    session_key: str = "",
    decode_ms: float = 0.0,
) -> Dict[str, Any]:
    t_total = time.perf_counter()
    h, w = bgr.shape[:2]
    norm_mode = "mobile" if str(mode or "").strip().lower() == "mobile" else "laptop"

    # Execute YOLO11s-NMS, SentinelVision Headphone-only, and YuNet(+SFace) IN PARALLEL!
    fut_yolo = _EXECUTOR.submit(_run_primary_yolo, bgr, norm_mode)
    fut_hp = _EXECUTOR.submit(_run_headphone_specialist, bgr)
    fut_face = _EXECUTOR.submit(_run_face_stage, bgr, ref_bytes, ref_hash, verify_identity)
    buckets, yolo_ms = fut_yolo.result()
    hp_items, hp_ms = fut_hp.result()
    face_res = fut_face.result()

    persons = buckets["person"]
    raw_phones = buckets["cell phone"]
    laptops = buckets["laptop"]
    books = buckets["book"]
    remotes = buckets["remote"]
    monitors = buckets["tv"]
    keyboards = buckets["keyboard"]
    mice = buckets["mouse"]
    faces = face_res["faces"]

    # Ghost-face guard when YOLO sees no person and face is very small
    if len(persons) == 0 and faces:
        faces = [f for f in faces if (f["bbox"][2] - f["bbox"][0]) >= 52.0 and (f["bbox"][3] - f["bbox"][1]) >= 52.0]

    # Per-session static-region false-positive suppression (with held_by_person escape hatch!)
    person_boxes_norm = [p["bbox_norm"] for p in persons]
    suppressed_items: List[Dict[str, Any]] = []
    phones: List[Dict[str, Any]] = []
    headphones: List[Dict[str, Any]] = []

    obs_targets = [(d["class"], d["bbox_norm"]) for d in raw_phones + hp_items]
    keep_flags = _STATIC_FILTERS.filter(session_key, obs_targets, person_boxes_norm) if session_key else [True] * len(obs_targets)

    for idx, item in enumerate(raw_phones):
        if keep_flags[idx]:
            phones.append(item)
        else:
            item["suppressed"] = True
            suppressed_items.append(item)
    offset = len(raw_phones)
    for idx, item in enumerate(hp_items):
        if keep_flags[offset + idx]:
            headphones.append(item)
        else:
            item["suppressed"] = True
            suppressed_items.append(item)

    person_count = len(persons)
    face_count = len(faces)
    phone_count = len(phones)
    headphone_count = len(headphones)
    laptop_count = len(laptops)
    monitor_count = len(monitors)
    keyboard_count = len(keyboards)
    mouse_count = len(mice)
    book_count = len(books)
    remote_count = len(remotes)

    phone_conf = round(max([p["score"] for p in phones] or [0.0]), 3)
    headphone_conf = round(max([hp["score"] for hp in headphones] or [0.0]), 3)
    laptop_conf = round(max([lp["score"] for lp in laptops] or [0.0]), 3)
    book_detected = book_count > 0

    detections: List[Dict[str, Any]] = []
    suspicious_items: List[Dict[str, Any]] = []
    electronics_items: List[Dict[str, Any]] = []

    for p in persons:
        detections.append(p)
    for ph in phones:
        detections.append(ph)
        electronics_items.append({"label": "cell phone", "score": ph["score"], "bbox_norm": ph["bbox_norm"]})
    for hp in headphones:
        detections.append(hp)
        electronics_items.append({"label": "headphone", "score": hp["score"], "bbox_norm": hp["bbox_norm"]})
    for lp in laptops:
        detections.append(lp)
        electronics_items.append({"label": "laptop", "score": lp["score"], "bbox_norm": lp["bbox_norm"]})
    for tv in monitors:
        detections.append(tv)
        electronics_items.append({"label": "tv/monitor", "score": tv["score"], "bbox_norm": tv["bbox_norm"]})
    for kb in keyboards + mice:
        detections.append(kb)
    for bk in books + remotes:
        suspicious_items.append({"label": bk["class"], "score": bk["score"], "bbox_norm": bk["bbox_norm"]})
        detections.append({
            "bbox": bk["bbox"],
            "bbox_norm": bk["bbox_norm"],
            "class": "suspicious_object",
            "score": bk["score"],
            "data": {"item": bk["class"]},
        })
    for sup in suppressed_items:
        detections.append(sup)
    for f in faces:
        detections.append({
            "bbox": f["bbox"],
            "bbox_norm": f["bbox_norm"],
            "class": "face",
            "score": f["score"],
            "data": {"pose": f["pose"], "yaw": f["yaw"], "pitch": f["pitch"], "isMain": f["isMain"]},
        })

    head_pose = face_res["head_pose"]
    head_turned = head_pose != "center"
    phone_detected = phone_count > 0
    headphone_detected = headphone_count > 0
    multiple_people = person_count > 1 or face_count > 1
    multiple_laptops = laptop_count > 1
    missing_laptop = norm_mode == "mobile" and laptop_count == 0
    no_person = max(person_count, face_count) == 0
    face_covered = norm_mode == "laptop" and person_count >= 1 and face_count == 0
    suspicious_object = book_detected or multiple_laptops or remote_count > 0 or headphone_detected or monitor_count > 0

    if multiple_people:
        detections.append({"class": "multiple_people_detected", "score": 1.0})
    if no_person:
        detections.append({"class": "no_person", "score": 1.0})
    if face_covered:
        detections.append({"class": "face_covered", "score": 0.85})
    if face_res["identity_checked"] and not face_res["same_person"] and not face_res.get("identity_uncertain", False):
        detections.append({"class": "identity_mismatch", "score": round(face_res["same_person_confidence"], 3)})

    total_ms = round((time.perf_counter() - t_total) * 1000.0 + decode_ms, 2)
    with _STATS_LOCK:
        _STATS["requests"] += 1
        _STATS["total_ms_sum"] += total_ms

    return {
        "ok": YOLO_AVAILABLE or YUNET_AVAILABLE,
        "frame_w": w,
        "frame_h": h,
        "same_person": face_res["same_person"],
        "same_person_confidence": face_res["same_person_confidence"],
        "identity_checked": face_res["identity_checked"],
        "identity_uncertain": bool(face_res.get("identity_uncertain", False)),
        "identity_score": face_res["identity_score"],
        "identity_method": face_res["identity_method"],
        "identity_reason": face_res["identity_reason"],
        "person_count": person_count,
        "face_count": face_count,
        "laptop_count": laptop_count,
        "phone_count": phone_count,
        "headphone_count": headphone_count,
        "monitor_count": monitor_count,
        "keyboard_count": keyboard_count,
        "mouse_count": mouse_count,
        "book_count": book_count,
        "remote_count": remote_count,
        "suppressed_count": len(suppressed_items),
        "phone_confidence": phone_conf,
        "headphone_confidence": headphone_conf,
        "laptop_confidence": laptop_conf,
        "book_detected": book_detected,
        "suspicious_items": suspicious_items,
        "electronics_items": electronics_items,
        "detections": detections,
        "thresholds": dict(CANONICAL_THRESHOLDS),
        "violations": {
            "phone_detected": phone_detected,
            "headphone_detected": headphone_detected,
            "monitor_detected": monitor_count > 0,
            "multiple_people": multiple_people,
            "multiple_laptops": multiple_laptops,
            "missing_laptop": missing_laptop,
            "book_detected": book_detected,
            "no_person": no_person,
            "head_turned": head_turned,
            "head_pose": head_pose,
            "yaw": face_res["yaw"],
            "pitch": face_res["pitch"],
            "suspicious_object": suspicious_object,
            "face_covered": face_covered,
        },
        "model_version": ENGINE_VERSION,
        "engine_name": ENGINE_NAME,
        "latency_ms": total_ms,
        "stage_ms": {
            "decode_ms": round(decode_ms, 2),
            "yolo_ms": yolo_ms,
            "headphone_ms": hp_ms,
            "face_ms": face_res["face_ms"],
            "identity_ms": face_res["identity_ms"],
        },
    }


# ─── HTTP Endpoints ───────────────────────────────────────────────────
@app.get("/")
def root():
    return {
        "service": "QuantumGuard Proctoring Engine",
        "version": ENGINE_VERSION,
        "architecture": ENGINE_NAME,
        "endpoints": ["/health", "/analyze-frame", "/analyze-frame-bin", "/enroll-reference"],
    }


@app.get("/health")
def health_check():
    with _STATS_LOCK:
        reqs = _STATS["requests"]
        avg_ms = round(_STATS["total_ms_sum"] / reqs, 2) if reqs else 0.0
        warmup_ms = _STATS["warmup_ms"]
    return {
        "status": "healthy" if (YOLO_AVAILABLE and YUNET_AVAILABLE) else "degraded",
        "version": ENGINE_VERSION,
        "yolo_active": YOLO_AVAILABLE,
        "yolo_model": YOLO_MODEL_NAME,
        "headphone_specialist_active": HEADPHONE_MODEL_AVAILABLE,
        "mediapipe_active": YUNET_AVAILABLE,
        "yunet_active": YUNET_AVAILABLE,
        "sface_active": SFACE_AVAILABLE,
        "gemini_active": GEMINI_AVAILABLE,
        "ort_providers": yolo_session.get_providers() if yolo_session else [],
        "model_name": ENGINE_NAME,
        "thresholds": dict(CANONICAL_THRESHOLDS),
        "cached_refs": len(_REF_EMBED_CACHE),
        "warmup_ms": warmup_ms,
        "requests_served": reqs,
        "avg_inference_ms": avg_ms,
    }


@app.post("/enroll-reference")
def enroll_reference(req: EnrollReferenceRequest):
    if not (YUNET_AVAILABLE and SFACE_AVAILABLE):
        raise HTTPException(status_code=503, detail="Face models unavailable.")
    bgr, raw_bytes = _decode_base64(req.reference_image)
    ref_hash = (req.ref_hash or hashlib.sha256(raw_bytes).hexdigest()).strip()
    rows = _detect_faces_yunet(bgr)
    if not rows:
        return {"enrolled": False, "ref_hash": ref_hash, "reason": "No face detected in reference photo."}
    emb = _extract_sface_embedding(bgr, rows[0])
    if emb is None:
        return {"enrolled": False, "ref_hash": ref_hash, "reason": "Embedding extraction failed."}
    _cache_set_ref(ref_hash, emb)
    return {"enrolled": True, "ref_hash": ref_hash, "embedding_dim": int(emb.size)}


@app.post("/analyze-frame")
def analyze_frame_json(req: ProctoringFrameRequest):
    t0 = time.perf_counter()
    bgr, _ = _decode_base64(req.current_image)
    ref_bytes: Optional[bytes] = None
    if req.reference_image:
        _, ref_bytes = _decode_base64(req.reference_image)
    decode_ms = (time.perf_counter() - t0) * 1000.0
    want_id = bool(req.verify_identity) if req.verify_identity is not None else bool(ref_bytes or req.ref_hash)
    return _analyze_core(
        bgr=bgr,
        mode=req.mode or "laptop",
        verify_identity=want_id,
        ref_bytes=ref_bytes,
        ref_hash=req.ref_hash,
        session_key=req.session_key or "",
        decode_ms=decode_ms,
    )


@app.post("/analyze-frame-bin")
async def analyze_frame_binary(
    request: Request,
    mode: str = Query(default="laptop"),
    verify_identity: bool = Query(default=False),
    ref_hash: Optional[str] = Query(default=None),
    session_key: Optional[str] = Query(default=""),
):
    t0 = time.perf_counter()
    img_bytes = await request.body()
    bgr = _decode_bytes(img_bytes)
    decode_ms = (time.perf_counter() - t0) * 1000.0
    return _analyze_core(
        bgr=bgr,
        mode=mode,
        verify_identity=verify_identity,
        ref_bytes=None,
        ref_hash=ref_hash,
        session_key=session_key or "",
        decode_ms=decode_ms,
    )


if __name__ == "__main__":
    uvicorn.run(
        app,
        host="0.0.0.0",
        port=int(os.getenv("PORT", "7860")),
        http="auto",
        loop="auto",
        access_log=False,
    )
