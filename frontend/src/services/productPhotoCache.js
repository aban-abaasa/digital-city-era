import { compressImageFile } from '../utils/imageCompression';
import { supabase } from './supabase';

// Product, service, supplier-catalog, and offline product photos all share a
// public bucket. Content-addressed paths mean the same compressed image is one
// Storage object even when several products use it.
const DEFAULT_BUCKET = 'product-photos';
const STORAGE_KEY_PREFIX = 'dce:product-photo-url:';
const memoryUrls = new Map();
const uploadsInFlight = new Map();

const extensionOf = (file) => {
  const name = String(file?.name || '').toLowerCase();
  const ext = name.split('.').pop();
  return /^[a-z0-9]{1,8}$/.test(ext || '') ? ext : 'jpg';
};

const hex = (bytes) => [...new Uint8Array(bytes)]
  .map((byte) => byte.toString(16).padStart(2, '0'))
  .join('');

const fallbackFingerprint = (bytes) => {
  let hash = 2166136261;
  for (const byte of new Uint8Array(bytes)) {
    hash ^= byte;
    hash = Math.imul(hash, 16777619);
  }
  return `fnv-${(hash >>> 0).toString(16)}`;
};

const fingerprint = async (file) => {
  const bytes = await file.arrayBuffer();
  if (globalThis.crypto?.subtle) {
    try {
      return hex(await globalThis.crypto.subtle.digest('SHA-256', bytes));
    } catch { /* fall back below */ }
  }
  return fallbackFingerprint(bytes);
};

const cacheKey = (bucket, digest, ext) => `${bucket}:${digest}.${ext}`;

const readStoredUrl = (key) => {
  try { return localStorage.getItem(`${STORAGE_KEY_PREFIX}${key}`); } catch { return null; }
};

const storeUrl = (key, url) => {
  try { localStorage.setItem(`${STORAGE_KEY_PREFIX}${key}`, url); } catch { /* best effort */ }
};

/**
 * Compresses and uploads a photo once per content hash. Repeated calls with
 * the same file share the in-flight upload and later calls reuse the stable
 * public URL without another Storage write.
 */
export const uploadDeduplicatedProductPhoto = async ({
  file,
  bucket = DEFAULT_BUCKET,
  maxDimension = 1280,
  quality = 0.8,
} = {}) => {
  if (!file) return null;

  const compressed = await compressImageFile(file, maxDimension, quality);
  const ext = extensionOf(compressed);
  const digest = await fingerprint(compressed);
  const key = cacheKey(bucket, digest, ext);
  const cached = memoryUrls.get(key) || readStoredUrl(key);
  if (cached) {
    memoryUrls.set(key, cached);
    return cached;
  }
  if (uploadsInFlight.has(key)) return uploadsInFlight.get(key);

  const upload = (async () => {
    const path = `dedup/${digest}.${ext}`;
    const { error } = await supabase.storage.from(bucket).upload(path, compressed, {
      upsert: true,
      cacheControl: '31536000',
      contentType: compressed.type || `image/${ext}`,
    });
    if (error) throw error;
    const url = supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;
    memoryUrls.set(key, url);
    storeUrl(key, url);
    return url;
  })().finally(() => uploadsInFlight.delete(key));

  uploadsInFlight.set(key, upload);
  return upload;
};

export const clearProductPhotoUrlCache = () => {
  memoryUrls.clear();
  try {
    Object.keys(localStorage)
      .filter((key) => key.startsWith(STORAGE_KEY_PREFIX))
      .forEach((key) => localStorage.removeItem(key));
  } catch { /* best effort */ }
};

export default uploadDeduplicatedProductPhoto;
