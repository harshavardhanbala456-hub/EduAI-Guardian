---
title: QuantumGuard Proctor v3
emoji: ⚡
colorFrom: lime
colorTo: indigo
sdk: docker
app_port: 7860
pinned: false
---

# QuantumGuard Cloud Proctoring Engine v3.0.0

Ultra-low-latency CPU-optimized exam proctoring API running entirely on **ONNX Runtime + OpenCV DNN** (zero PyTorch / TensorFlow / MediaPipe runtime bloat).

## Architecture
- **Object Detection:** `YOLO11n` dynamic ONNX (`320×320` laptop / `416×416` mobile), letterbox preprocessing + vectorized NumPy decoding + class-wise greedy NMS (`person`, `cell phone`, `laptop`, `book`, `remote`).
- **Face Detection & 5-Point Landmarks:** OpenCV `FaceDetectorYN` (`face_detection_yunet_2023mar.onnx`).
- **Head Pose Estimation:** Hybrid landmark ratio + `cv2.solvePnP` (`center | left | right | up | down`, `yaw`, `pitch`).
- **Biometric Identity Lock:** OpenCV `FaceRecognizerSF` (`face_recognition_sface_2021dec.onnx`, 128-dim cosine similarity, LRU SHA-256 RAM cache).
- **Parallel Execution:** Concurrent `YOLO11n` + `YuNet/SFace` across both HF Basic vCPUs.

## Endpoints
- `GET /health` — runtime diagnostics, loaded models, average inference latency.
- `POST /analyze-frame` — Base64 JSON endpoint (backward-compatible).
- `POST /analyze-frame-bin?mode=laptop|mobile&verify_identity=false&ref_hash=...` — zero-copy raw JPEG upload endpoint.
- `POST /enroll-reference` — extracts & caches a student's 128-dim SFace embedding in memory (no raw photos persisted).

## Connect From QuantumGuard Backend
```env
PROCTORING_CLOUD_API_URL=https://harshavardhanbala-quantumguard-proctor-v3.hf.space
```
