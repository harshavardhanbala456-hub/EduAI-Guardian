<#
.SYNOPSIS
  Starts QuantumGuard in Hybrid Local-Server Mode:
    1. Dual-Head ONNX Proctoring Engine v3.2.0  (127.0.0.1:7860)
    2. Django 5 DRF + SQLite Backend            (127.0.0.1:8000)
    3. Cloudflare HTTPS Tunnel to Django        (https://*.trycloudflare.com)

.DESCRIPTION
  Keeps the SQLite database, media evidence, Gemini API keys, and ONNX vision
  models 100% on your local workstation while exposing a fast HTTPS API bridge
  for the Vercel-hosted frontend and mobile second-camera QR pairing.
#>
param(
  [string]$BackendPort = "8000",
  [string]$ProctorPort = "7860",
  [string]$NamedTunnel = "",
  [switch]$UseServeo,
  [switch]$UseLocalhostRun
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$BackendDir = Join-Path $RepoRoot "Exam Proactor"
$HfDir = Join-Path $RepoRoot "deployment\huggingface"
$Cloudflared = Join-Path $RepoRoot "tools\cloudflared.exe"

if (-not (Test-Path $Cloudflared)) {
  $cmd = Get-Command cloudflared -ErrorAction SilentlyContinue
  if ($cmd) { $Cloudflared = $cmd.Source }
  else { throw "cloudflared not found. Install it or place cloudflared.exe in tools/." }
}

function Test-PortOpen([int]$Port) {
  return Test-NetConnection -ComputerName 127.0.0.1 -Port $Port -InformationLevel Quiet -WarningAction SilentlyContinue
}

# 1) Local Dual-Head ONNX Engine v3.2.0
if (-not (Test-PortOpen ([int]$ProctorPort))) {
  $ProctorPy = Join-Path $HfDir ".venv_proctor\Scripts\python.exe"
  if (-not (Test-Path $ProctorPy)) { $ProctorPy = "python" }
  Write-Host "[1/3] Starting ONNX Proctoring Engine v3.2.0 on 127.0.0.1:$ProctorPort..." -ForegroundColor Cyan
  Start-Process -FilePath $ProctorPy -ArgumentList "app.py" -WorkingDirectory $HfDir -WindowStyle Minimized `
    -Environment @{ MODELS_DIR = (Join-Path $HfDir "models"); PORT = $ProctorPort; ORT_THREADS = "2" }
} else {
  Write-Host "[1/3] ONNX Proctoring Engine already listening on :$ProctorPort" -ForegroundColor Green
}

# 2) Django 5 DRF + SQLite Backend
if (-not (Test-PortOpen ([int]$BackendPort))) {
  $BackendPy = Join-Path $BackendDir ".venv\Scripts\python.exe"
  if (-not (Test-Path $BackendPy)) { $BackendPy = "python" }
  Write-Host "[2/3] Starting Django Backend on 127.0.0.1:$BackendPort..." -ForegroundColor Cyan
  Start-Process -FilePath $BackendPy -ArgumentList "manage.py runserver 127.0.0.1:$BackendPort --noreload" -WorkingDirectory $BackendDir -WindowStyle Minimized
} else {
  Write-Host "[2/3] Django Backend already listening on :$BackendPort" -ForegroundColor Green
}

# Wait briefly for Django health
Start-Sleep -Seconds 2
try {
  $health = Invoke-RestMethod -Uri "http://127.0.0.1:$BackendPort/api/" -TimeoutSec 5
  Write-Host "      Backend API healthy: $($health.status)" -ForegroundColor Green
} catch {
  Write-Warning "Backend API did not respond yet on :$BackendPort. Check logs."
}

# 3) HTTPS Tunnel -> Django Backend (Named Cloudflare > Serveo > localhost.run > Quick Cloudflare)
if ($NamedTunnel) {
  Write-Host "[3/3] Starting Cloudflare Named Tunnel '$NamedTunnel'..." -ForegroundColor Cyan
  & $Cloudflared tunnel run $NamedTunnel
} elseif ($UseServeo) {
  Write-Host "[3/3] Starting Serveo HTTPS SSH Tunnel for 127.0.0.1:$BackendPort..." -ForegroundColor Cyan
  Write-Host "      Copy the https://*.serveousercontent.com URL below and set Vercel env VITE_API_BASE=<URL>/api" -ForegroundColor Yellow
  ssh -T -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=30 -R "80:127.0.0.1:$BackendPort" serveo.net
} elseif ($UseLocalhostRun) {
  Write-Host "[3/3] Starting localhost.run HTTPS SSH Tunnel for 127.0.0.1:$BackendPort..." -ForegroundColor Cyan
  Write-Host "      Copy the https://*.lhr.life URL below and set Vercel env VITE_API_BASE=<URL>/api" -ForegroundColor Yellow
  ssh -T -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=30 -R "80:127.0.0.1:$BackendPort" nokey@localhost.run
} else {
  Write-Host "[3/3] Starting Cloudflare HTTPS Tunnel for http://127.0.0.1:$BackendPort..." -ForegroundColor Cyan
  Write-Host "      Copy the https://*.trycloudflare.com URL below and set Vercel env VITE_API_BASE=<URL>/api" -ForegroundColor Yellow
  Write-Host "      (If your ISP resets api.trycloudflare.com, re-run with -NamedTunnel <name> or -UseServeo)" -ForegroundColor DarkGray
  & $Cloudflared tunnel --url "http://127.0.0.1:$BackendPort" --no-autoupdate
}
