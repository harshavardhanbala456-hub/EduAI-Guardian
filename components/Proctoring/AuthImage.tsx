import React, { useEffect, useState } from 'react';
import { getAccessToken, resolveApiUrl } from '../../services/apiService';

const BLOB_CACHE = new Map<string, string>();

/** Evict cached authenticated image object URLs (e.g. after updating or deleting Face ID). */
export function clearAuthImageCache(urlFragment?: string): void {
  for (const [key, objUrl] of BLOB_CACHE.entries()) {
    if (!urlFragment || key.includes(urlFragment)) {
      try {
        URL.revokeObjectURL(objUrl);
      } catch {
        // ignore revoke errors
      }
      BLOB_CACHE.delete(key);
    }
  }
}

interface AuthImageProps {
  src?: string | null;
  alt: string;
  className?: string;
  fallback?: React.ReactNode;
  onClick?: () => void;
}

/**
 * Loads protected backend image endpoints (/api/proctoring/evidence/...,
 * /api/proctoring/face-snapshot/..., /api/proctoring/student-reference/...)
 * using the current JWT Bearer token, while rendering data:/http(s) URLs directly.
 * Results are cached in-memory so scrolling and polling do not re-fetch images.
 */
export const AuthImage: React.FC<AuthImageProps> = ({
  src,
  alt,
  className = '',
  fallback = null,
  onClick,
}) => {
  const isProtectedApiPath = (value: string) =>
    value.startsWith('/api/') || /\/api\/proctoring\//i.test(value);

  const [resolvedUrl, setResolvedUrl] = useState<string | null>(() => {
    if (!src) return null;
    if (src.startsWith('data:') || src.startsWith('blob:')) return src;
    if (!isProtectedApiPath(src)) return resolveApiUrl(src);
    return BLOB_CACHE.get(resolveApiUrl(src)) || null;
  });
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    if (!src) {
      setResolvedUrl(null);
      return;
    }
    if (src.startsWith('data:') || src.startsWith('blob:')) {
      setResolvedUrl(src);
      return;
    }
    const targetUrl = resolveApiUrl(src);
    if (!isProtectedApiPath(src)) {
      setResolvedUrl(targetUrl);
      return;
    }
    const cached = BLOB_CACHE.get(targetUrl);
    if (cached) {
      setResolvedUrl(cached);
      return;
    }

    let cancelled = false;
    const load = async () => {
      try {
        const token = getAccessToken();
        const res = await fetch(targetUrl, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        const objUrl = URL.createObjectURL(blob);
        BLOB_CACHE.set(targetUrl, objUrl);
        if (!cancelled) {
          setResolvedUrl(objUrl);
        }
      } catch {
        if (!cancelled) {
          setFailed(true);
          setResolvedUrl(null);
        }
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [src]);

  if (!src || failed || !resolvedUrl) {
    return <>{fallback}</>;
  }

  return (
    <img
      src={resolvedUrl}
      alt={alt}
      className={className}
      onClick={onClick}
      onError={() => setFailed(true)}
    />
  );
};
