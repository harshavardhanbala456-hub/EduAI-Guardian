/**
 * Shared resilient webcam opener for EduAI-Guardian.
 *
 * Handles:
 *  - Windows laptops with multiple cameras (skips IR / Virtual cameras by default)
 *  - OverconstrainedError / NotReadableError fallback to relaxed `{ video: true }`
 *  - React 19 StrictMode cancellation so late-resolving streams are released cleanly
 */

export interface OpenedCameraResult {
  stream: MediaStream;
  devices: MediaDeviceInfo[];
  activeDeviceId: string;
}

const AVOID_CAMERA_RE = /\b(ir|infrared|virtual|obs|snap|droidcam|manycam|splitcam)\b/i;
const PREFER_CAMERA_RE = /\b(integrated|webcam|hd camera|facetime|front|usb)\b/i;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function stopTracks(stream: MediaStream | null): void {
  if (!stream) return;
  stream.getTracks().forEach((t) => {
    try {
      t.stop();
    } catch {
      // ignore stop failures
    }
  });
}

function rankCameras(devices: MediaDeviceInfo[]): MediaDeviceInfo[] {
  return [...devices].sort((a, b) => {
    const score = (d: MediaDeviceInfo) => {
      const label = (d.label || '').trim();
      if (!label) return 0;
      if (AVOID_CAMERA_RE.test(label)) return -10;
      if (PREFER_CAMERA_RE.test(label)) return 10;
      return 1;
    };
    return score(b) - score(a);
  });
}

export async function listVideoCameras(): Promise<MediaDeviceInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    return rankCameras(all.filter((d) => d.kind === 'videoinput'));
  } catch {
    return [];
  }
}

export function formatCameraError(err: any): string {
  const name = err?.name || 'Error';
  const rawMsg = (err?.message || '').trim();

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Camera permission was blocked by the browser. Allow camera access in the address bar and retry.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No camera device was found. Check that your webcam is connected and enabled in Windows Settings.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return `Could not start the camera (${name}${rawMsg ? `: ${rawMsg}` : ''}). Close other tabs or apps using the webcam, or select a different camera below.`;
  }
  if (name === 'AbortError') {
    return 'Camera startup was interrupted. Please click Retry camera.';
  }
  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
    return 'Selected camera does not support the requested resolution. Try another camera below.';
  }
  return `Camera error (${name}${rawMsg ? `: ${rawMsg}` : ''}).`;
}

export async function openBestCameraStream(options: {
  preferredDeviceId?: string;
  isCancelled?: () => boolean;
} = {}): Promise<OpenedCameraResult> {
  const { preferredDeviceId, isCancelled } = options;

  if (!navigator.mediaDevices?.getUserMedia) {
    const err = new Error('Camera API requires HTTPS or localhost.');
    err.name = 'NotSupportedError';
    throw err;
  }

  const initialDevices = await listVideoCameras();
  const candidates: Array<{ label: string; constraints: MediaStreamConstraints }> = [];

  if (preferredDeviceId) {
    candidates.push(
      {
        label: 'preferred-hd',
        constraints: {
          video: {
            deviceId: { exact: preferredDeviceId },
            width: { ideal: 640 },
            height: { ideal: 480 },
          },
          audio: false,
        },
      },
      {
        label: 'preferred-basic',
        constraints: {
          video: { deviceId: { exact: preferredDeviceId } },
          audio: false,
        },
      }
    );
  } else {
    // Prefer a real non-IR, non-virtual webcam when multiple cameras are reported
    const preferredReal = initialDevices.find(
      (d) => d.deviceId && d.label && !AVOID_CAMERA_RE.test(d.label)
    );
    if (preferredReal) {
      candidates.push(
        {
          label: `real:${preferredReal.label}`,
          constraints: {
            video: {
              deviceId: { exact: preferredReal.deviceId },
              width: { ideal: 640 },
              height: { ideal: 480 },
            },
            audio: false,
          },
        },
        {
          label: `real-basic:${preferredReal.label}`,
          constraints: {
            video: { deviceId: { exact: preferredReal.deviceId } },
            audio: false,
          },
        }
      );
    }

    candidates.push(
      {
        label: 'user-hd',
        constraints: {
          video: {
            facingMode: 'user',
            width: { ideal: 640 },
            height: { ideal: 480 },
          },
          audio: false,
        },
      },
      {
        label: 'user-basic',
        constraints: {
          video: { facingMode: 'user' },
          audio: false,
        },
      },
      {
        label: 'any-video',
        constraints: {
          video: true,
          audio: false,
        },
      }
    );

    // Final fallback: explicitly try any remaining distinct camera devices
    for (const dev of initialDevices) {
      if (!dev.deviceId) continue;
      if (preferredReal && dev.deviceId === preferredReal.deviceId) continue;
      candidates.push({
        label: `fallback:${dev.label || dev.deviceId}`,
        constraints: {
          video: { deviceId: { exact: dev.deviceId } },
          audio: false,
        },
      });
    }
  }

  let lastError: any = null;
  for (let i = 0; i < candidates.length; i++) {
    if (isCancelled?.()) {
      const cancelErr = new Error('Cancelled');
      cancelErr.name = 'CancelledError';
      throw cancelErr;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia(candidates[i].constraints);
      if (isCancelled?.()) {
        stopTracks(stream);
        const cancelErr = new Error('Cancelled');
        cancelErr.name = 'CancelledError';
        throw cancelErr;
      }

      const refreshedDevices = await listVideoCameras();
      const activeTrack = stream.getVideoTracks()[0];
      const activeDeviceId = activeTrack?.getSettings?.()?.deviceId || preferredDeviceId || '';
      return { stream, devices: refreshedDevices, activeDeviceId };
    } catch (err: any) {
      lastError = err;
      // Permission denied cannot be fixed by trying another camera constraint
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
        throw err;
      }
      if (err?.name === 'NotReadableError' || err?.name === 'TrackStartError') {
        await delay(180);
      }
    }
  }

  throw lastError || new Error('Unable to open any camera device.');
}
