param(
    [string]$SpaceName = "quantumguard-proctor-v3",
    [string]$Namespace = "Harshavardhanbala"
)

$ErrorActionPreference = "Stop"
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$rootDir = Resolve-Path "$scriptDir\..\.."
$hfExe = Join-Path $rootDir "Exam Proactor\.venv\Scripts\hf.exe"
$envFile = Join-Path $rootDir "Exam Proactor\.env"

if (-not (Test-Path $hfExe)) {
    throw "hf CLI not found at $hfExe"
}

Write-Host "Checking Hugging Face login..."
& $hfExe auth whoami
if ($LASTEXITCODE -ne 0) {
    throw "Please log in first: & '$hfExe' auth login"
}

$repoId = "$Namespace/$SpaceName"
Write-Host "Creating Docker Space: $repoId ..."
& $hfExe repos create $SpaceName --type space --sdk docker --namespace $Namespace
if ($LASTEXITCODE -ne 0) {
    Write-Warning "Space create returned non-zero (may already exist or require Hugging Face PRO plan for Docker Spaces)."
}

Write-Host "Uploading QuantumGuard Proctor v3.0.0 files to $repoId ..."
& $hfExe upload $repoId $scriptDir . --repo-type space --exclude "*.ps1" --commit-message "Deploy QuantumGuard Proctor v3.0.0 (YOLO11n ONNX + YuNet + SFace)"
if ($LASTEXITCODE -ne 0) {
    throw "Upload failed."
}

$spaceSlug = "$($Namespace.ToLower())-$($SpaceName.ToLower())" -replace '[^a-z0-9-]', '-'
$endpointUrl = "https://$spaceSlug.hf.space"
Write-Host "Updating PROCTORING_CLOUD_API_URL in Exam Proactor\.env -> $endpointUrl"

$envText = Get-Content $envFile -Raw
if ($envText -match 'PROCTORING_CLOUD_API_URL=.*') {
    $envText = $envText -replace 'PROCTORING_CLOUD_API_URL=.*', "PROCTORING_CLOUD_API_URL=$endpointUrl"
} else {
    $envText = $envText.TrimEnd() + "`r`nPROCTORING_CLOUD_API_URL=$endpointUrl`r`n"
}
Set-Content -Path $envFile -Value $envText -NoNewline

Write-Host "Done! Space build logs: https://huggingface.co/spaces/$repoId"
Write-Host "Endpoint URL: $endpointUrl/health"
