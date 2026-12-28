<div align="center">

  # QuantumGuard

  **AI Learning Companion & Dual-Camera Exam Proctoring Platform**

  *A unified academic workspace combining personalized AI coursework, smart study notes, speaking assessments, coding labs, and low-latency dual-camera examination proctoring.*

  [![React](https://img.shields.io/badge/React-19.2-2A72DE?style=flat-square&logo=react&logoColor=white)](https://react.dev/)
  [![TypeScript](https://img.shields.io/badge/TypeScript-5.8-224228?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
  [![Vite](https://img.shields.io/badge/Vite-6.2-AF751B?style=flat-square&logo=vite&logoColor=white)](https://vite.dev/)
  [![Django](https://img.shields.io/badge/Django-5.0-224228?style=flat-square&logo=django&logoColor=white)](https://www.djangoproject.com/)
  [![Vercel](https://img.shields.io/badge/Frontend-Vercel-1C1B1A?style=flat-square&logo=vercel&logoColor=white)](https://vercel.com/)
  [![Cloudflare](https://img.shields.io/badge/Tunnel-Cloudflare-F38020?style=flat-square&logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/)

</div>

---

## Overview

**QuantumGuard** is a dual-role academic platform engineered for **students** and **faculty**:

- **Students** study with AI-generated courses, YouTube-synced active-learning quizzes, an OCR-capable **AI Smart Notes Generator**, interactive **Coding Labs**, **AI Speaking Assessments**, and real-time analytics.
- **Faculty** run high-integrity assessments through a **Dual-Camera AI Proctoring Command Center** with encrypted student face verification, QR-paired mobile desk cameras, real-time violation escalation, pause/resume controls, evidence snapshots, and auditable session reports.

The interface follows a custom Warm Linen & Warm Obsidian design system (documented in [`DESIGN.md`](DESIGN.md)), pairing `Newsreader` editorial headings, `Inter` tabular UI metrics, and `JetBrains Mono` telemetry with light and dark theme toggles.

---

## Hybrid Production Architecture

QuantumGuard separates the fast global frontend from your private local backend, database, and computer-vision engine:

```mermaid
flowchart LR
    Laptop["Student / Faculty Browser<br/>(Vercel HTTPS SPA)"] -->|HTTPS REST + JWT| CF["Cloudflare Tunnel<br/>(TLS Edge Bridge)"]
    Phone["Mobile Second Camera<br/>(Vercel HTTPS QR Link)"] -->|HTTPS + Mobile Secret| CF
    CF -->|Low-Latency Tunnel| Django["Local Django 5 DRF API<br/>(127.0.0.1:8000)"]
    Django --> DB[("Local SQLite DB<br/>& Encrypted Media")]
    Django -->|HTTP Keep-Alive| ONNX["Dual-Head ONNX Engine v3.2.0<br/>(127.0.0.1:7860)"]
    Django --> Gemini["Google Gemini API<br/>(Backend-Only Key)"]
```

### Why This Architecture?
- **Global HTTPS & Zero Cert Warnings:** Serving the frontend on **Vercel** gives both laptops and phones trusted HTTPS (`camera`, `microphone`, and `fullscreen` permissions work over both Wi-Fi and 5G).
- **Local Data Sovereignty:** SQLite records, student face descriptors (Fernet-encrypted), uploaded documents, and violation snapshots remain strictly on the host workstation.
- **Zero Exposed Secrets:** `GEMINI_API_KEY`, `SECRET_KEY`, and `PROCTORING_ENCRYPTION_KEY` never leave `Exam Proactor/.env`.
- **Sub-Second Proctoring Inference:** The local dual-head ONNX engine (`YOLO11s` / `SentinelVision` + `YuNet` + `SFace`) runs directly on the host machine over loopback `127.0.0.1:7860` with zero cold starts.

---

## Key Features

### Student Learning Companion
- **AI Smart Notes Generator:** Upload PDF, DOCX, PPTX, TXT, or handwritten/printed images (OCR) or paste text; configure summary length (10%–60%); generate structured notes, key topics, exam Q&A, quick-revision checklists, translations, document-grounded chat, and PDF/DOCX exports.
- **AI Course Generator & YouTube Active Learning:** Build structured multi-module study paths with segmented video playback, synchronized quizzes, and module chat.
- **Interactive Coding Labs:** Write, execute, and validate code against visible and hidden test cases.
- **AI Speaking Assessments:** Record audio directly in the browser with automated evaluation, follow-up questions, and history tracking.
- **Student Dashboard & Analytics:** Live connectivity/device readiness checks, course progress, activity heatmap, and paginated assessment history.

### Faculty Proctoring & Examination Command Center
- **Dual-Camera QR Pairing:** One-time expiring pairing tokens link a student's phone camera (`/#/mobile-pair`) over trusted Vercel HTTPS (5G or Wi-Fi) or same-Wi-Fi LAN HTTPS (`:3443` in local dev) — enforcing **1 registered student, 1 laptop, 0 mobile phones**.
- **Real-Time AI Detection (`v3.2.0`):** Server-side ONNX detection for multiple people, mobile phones, headphones, secondary monitors, books, absence, gaze aversion, and identity mismatch, with live synchronized bounding-box overlays on both laptop and faculty views.
- **5-Strike Escalation & Proctor Review:** Automatic pause/block with frozen timer, saved answers, faculty live evidence lightbox, approve/resume controls, and audit logs.
- **Management Console:** Paginated views for Students, Exams, Reports, Communication Analytics, Disputes, and Retention Policies.

---

## Repository Structure

```text
QuantumGuard-AI-Learning-Companion/
├── App.tsx                      # Hash router & role-based route guards
├── DESIGN.md                    # Design system tokens, typography & surface rules
├── vercel.json                  # Vercel SPA rewrites, immutable caching & camera policies
├── vite.config.ts               # Vite 6 dev proxy & vendor chunk splitting
├── .env.example                 # Frontend environment blueprint (safe, no secrets)
├── components/
│   ├── ui/                      # Shared primitives (cards, charts, pagination, modals)
│   ├── Layout/                  # Responsive Student & Faculty shell
│   ├── Proctoring/              # AuthImage, CameraPreview & DetectionOverlayCanvas
│   ├── SmartNotes/              # Extraction preview, notes tabs & paginated history
│   └── Speaking/                # Audio recorder & speaking report views
├── hooks/                       # Pagination, translation & detection hooks
├── screens/                     # Student & Faculty application screens
├── services/                    # API client (VITE_API_BASE + resolveApiUrl), Auth & WebRTC
├── deployment/huggingface/      # Dual-head ONNX proctoring engine v3.2.0 (FastAPI)
├── tools/
│   └── start_hybrid_server.ps1  # One-command launcher: ONNX + Django + Cloudflare Tunnel
└── Exam Proactor/               # Django 5 + DRF backend & SQLite database host
    ├── exam_proctor_backend/
    │   ├── core/                # Settings (CORS/CSRF/Proxy HTTPS), URLs, WSGI/ASGI
    │   └── apps/                # users, exams, questions, submissions, proctoring, speaking, smart_notes
    ├── .env.example             # Backend environment blueprint
    └── requirements.txt         # Python dependencies
```

---

## Quick Start

### Prerequisites
- **Node.js** 18+ and **npm**
- **Python** 3.10+
- **cloudflared** (only needed for hybrid Vercel + local backend mode)

### 1. Local Development

**Start the Django backend:**
```powershell
cd "Exam Proactor"
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env   # add GEMINI_API_KEY and PROCTORING_ENCRYPTION_KEY
python manage.py migrate
python manage.py runserver 127.0.0.1:8000
```

**Start the ONNX proctoring engine (`v3.2.0`):**
```powershell
cd deployment\huggingface
python -m venv .venv_proctor
.venv_proctor\Scripts\Activate.ps1
pip install -r requirements.txt
# Place ONNX model files inside deployment/huggingface/models/
$env:MODELS_DIR = "$PWD\models"
$env:PORT = "7860"
python app.py
```

**Start the Vite frontend:**
```powershell
npm install
npm run dev
```
Open `http://localhost:3000`. Vite proxies `/api` and `/media` to `http://127.0.0.1:8000` automatically.

---

### 2. Hybrid Production Deployment (Vercel + Local Server)

1. **Start the local server stack & Cloudflare Tunnel:**
   ```powershell
   .\tools\start_hybrid_server.ps1
   ```
   Copy the generated `https://<subdomain>.trycloudflare.com` URL.

2. **Deploy the frontend to Vercel:**
   - Import this repository in Vercel (Framework Preset: **Vite**, Build Command: `npm run build`, Output Directory: `dist`).
   - Set environment variable:
     ```env
     VITE_API_BASE=https://<subdomain>.trycloudflare.com/api
     ```
   - Never add `GEMINI_API_KEY` or backend secrets to Vercel.

3. **Connect mobile cameras:**
   - Open an exam on the Vercel HTTPS URL and click **Generate Unique QR Code**.
   - Phones on either **Wi-Fi or 5G** open `https://<your-app>.vercel.app/#/mobile-pair?token=...` with trusted HTTPS camera access and stream straight through your Cloudflare Tunnel to the local server.

> **Tip:** Cloudflare Quick Tunnel URLs rotate whenever `cloudflared` restarts. Update `VITE_API_BASE` in Vercel and redeploy after restarting a Quick Tunnel, or switch to a **Cloudflare Named Tunnel** with a custom domain for a permanent backend URL.

---

## Security & Privacy

- **Secrets Excluded:** `.env`, `*.sqlite3`, `media/`, local TLS certs (`tools/certs/`), virtual environments, and ONNX weights are excluded via `.gitignore`.
- **Authenticated Media Delivery:** Evidence snapshots, face verification images, and speaking recordings are served through authenticated API endpoints fetched with JWT Bearer headers via `AuthImage`.
- **HTTPS Proxy & CORS Controls:** Django honors `X-Forwarded-Proto` behind Cloudflare Tunnel and restricts production CORS/CSRF origins to trusted `*.vercel.app` and `*.trycloudflare.com` domains.
- **Permission Boundaries:** `vercel.json` sets `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and explicit `Permissions-Policy: camera=(self), microphone=(self), fullscreen=(self)`.

---

## Verification

```powershell
npx tsc --noEmit
npm run build
```

Backend checks:
```powershell
cd "Exam Proactor"
.venv\Scripts\python.exe manage.py check
```

---

<div align="center">
  Built with QuantumGuard • Designed for real-world academic integrity & active learning.
</div>
