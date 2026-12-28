/**
 * Device Registration & Token Management Service.
 * Uses a backend-issued 256-bit random token stored on the physical device
 * (hashed with SHA-256 on the server). Metadata below is informational only
 * and is never used alone to identify a laptop.
 */

const DEVICE_TOKEN_KEY = 'qg_exam_device_token_v1';
const DEVICE_META_KEY = 'qg_exam_device_meta_v1';

export interface LocalDeviceMetadata {
  device_name: string;
  platform: string;
  browser_family: string;
  screen_signature: string;
}

export function getStoredDeviceToken(): string | null {
  try {
    return localStorage.getItem(DEVICE_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function storeDeviceToken(token: string, deviceInfo?: any): void {
  try {
    localStorage.setItem(DEVICE_TOKEN_KEY, token);
    if (deviceInfo) {
      localStorage.setItem(DEVICE_META_KEY, JSON.stringify(deviceInfo));
    }
  } catch {
    // Storage disabled/full
  }
}

export function clearStoredDeviceToken(): void {
  try {
    localStorage.removeItem(DEVICE_TOKEN_KEY);
    localStorage.removeItem(DEVICE_META_KEY);
  } catch {
    // ignore
  }
}

export function getDeviceMetadata(customName?: string): LocalDeviceMetadata {
  const ua = navigator.userAgent || '';
  let platform = 'Desktop OS';
  if (/Windows/i.test(ua)) platform = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) platform = 'macOS';
  else if (/CrOS/i.test(ua)) platform = 'ChromeOS';
  else if (/Linux/i.test(ua)) platform = 'Linux';
  else if (/Android/i.test(ua)) platform = 'Android';
  else if (/iPhone|iPad/i.test(ua)) platform = 'iOS';

  let browser_family = 'Browser';
  if (/Edg\//i.test(ua)) browser_family = 'Edge';
  else if (/Chrome\//i.test(ua)) browser_family = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser_family = 'Firefox';
  else if (/Safari\//i.test(ua)) browser_family = 'Safari';

  const screen_signature = `${window.screen.width}x${window.screen.height}@${window.devicePixelRatio || 1}x`;
  return {
    device_name: customName?.trim() || `${platform} Laptop (${browser_family})`,
    platform,
    browser_family,
    screen_signature,
  };
}

export function isLikelyMobileDevice(): boolean {
  const ua = navigator.userAgent || '';
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);
}
