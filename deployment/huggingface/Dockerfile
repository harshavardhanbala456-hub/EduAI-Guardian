FROM python:3.11-slim

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    OMP_NUM_THREADS=2 \
    OPENBLAS_NUM_THREADS=1 \
    ORT_THREADS=2 \
    MODELS_DIR=/app/models

# Minimal runtime deps for OpenCV headless + curl to fetch pinned ONNX weights
RUN apt-get update && apt-get install -y --no-install-recommends \
    libglib2.0-0 \
    libgomp1 \
    curl \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Fetch verified ONNX models (~50 MB total; zero PyTorch/MediaPipe bloat!)
RUN mkdir -p /app/models \
    && curl -fsSL -o /app/models/yolo11n.onnx \
       "https://huggingface.co/unileon-robotics/YOLO11-ONNX/resolve/main/dynamic/yolo11n.onnx" \
    && curl -fsSL -o /app/models/face_detection_yunet_2023mar.onnx \
       "https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx" \
    && curl -fsSL -o /app/models/face_recognition_sface_2021dec.onnx \
       "https://github.com/opencv/opencv_zoo/raw/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx" \
    && ls -lh /app/models

# Run as non-root user (Hugging Face Spaces requirement)
RUN useradd -m -u 1000 appuser && chown -R appuser:appuser /app
COPY --chown=appuser:appuser app.py .

USER appuser
EXPOSE 7860

CMD ["python", "app.py"]
