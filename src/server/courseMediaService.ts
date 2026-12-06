import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getSessionSecret } from './security.ts';

let mediaRootDir = path.resolve(process.cwd(), '.data', 'media');

export function configureMediaRoot(customDir: string) {
  mediaRootDir = path.resolve(customDir);
}

const ALLOWED_IMAGE_MIMES = new Map<string, string>([
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
]);

const ALLOWED_VIDEO_MIMES = new Map<string, string>([
  ['video/mp4', '.mp4'],
  ['video/webm', '.webm'],
  ['video/quicktime', '.mov'],
]);

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_VIDEO_BYTES = 45 * 1024 * 1024; // 45 MB

export function validateAndSanitizeMediaUpload(params: {
  kind: 'thumbnail' | 'video';
  mimeType: string;
  originalName: string;
  buffer: Buffer;
}): { ok: true; ext: string } | { ok: false; error: string } {
  const mime = params.mimeType.toLowerCase().trim();
  const baseName = path.basename(params.originalName || 'upload');
  const rawExt = path.extname(baseName).toLowerCase();

  if (params.kind === 'thumbnail') {
    const ext = ALLOWED_IMAGE_MIMES.get(mime);
    if (!ext) {
      return { ok: false, error: 'Thumbnail must be JPEG, PNG, or WebP.' };
    }
    if (rawExt && !['.jpg', '.jpeg', '.png', '.webp'].includes(rawExt)) {
      return { ok: false, error: 'Unsupported thumbnail file extension.' };
    }
    if (params.buffer.byteLength === 0 || params.buffer.byteLength > MAX_IMAGE_BYTES) {
      return { ok: false, error: 'Thumbnail size must be between 1 byte and 5 MB.' };
    }
    return { ok: true, ext };
  }

  const ext = ALLOWED_VIDEO_MIMES.get(mime);
  if (!ext) {
    return { ok: false, error: 'Course video must be MP4, WebM, or QuickTime (.mov).' };
  }
  if (rawExt && !['.mp4', '.webm', '.mov'].includes(rawExt)) {
    return { ok: false, error: 'Unsupported video file extension.' };
  }
  if (params.buffer.byteLength === 0 || params.buffer.byteLength > MAX_VIDEO_BYTES) {
    return { ok: false, error: 'Video size must be between 1 byte and 45 MB.' };
  }
  return { ok: true, ext };
}

export async function savePrivateMediaBuffer(params: {
  courseId: string;
  assetId: string;
  ext: string;
  buffer: Buffer;
}): Promise<string> {
  const safeCourse = params.courseId.replace(/[^a-zA-Z0-9_-]/g, '');
  const safeAsset = params.assetId.replace(/[^a-zA-Z0-9_-]/g, '');
  const storageKey = `${safeCourse}/${safeAsset}${params.ext}`;
  const fullPath = path.resolve(mediaRootDir, storageKey);
  if (!fullPath.startsWith(mediaRootDir + path.sep)) {
    throw new Error('Invalid storage path.');
  }
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, params.buffer);
  return storageKey;
}

export function resolveSafeMediaPath(storageKey: string): string | null {
  const fullPath = path.resolve(mediaRootDir, storageKey);
  if (!fullPath.startsWith(mediaRootDir + path.sep)) {
    return null;
  }
  return fullPath;
}

export function signMediaPlaybackUrl(params: {
  assetId: string;
  userId: string;
  ttlSeconds?: number;
}): { url: string; expiresAt: number } {
  const ttl = params.ttlSeconds ?? 300;
  const expiresAt = Math.floor(Date.now() / 1000) + ttl;
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(`media:${params.assetId}:${params.userId}:${expiresAt}`)
    .digest('hex');
  return {
    url: `/api/courses/media/${encodeURIComponent(params.assetId)}?uid=${encodeURIComponent(params.userId)}&exp=${expiresAt}&sig=${sig}`,
    expiresAt,
  };
}

export function verifyMediaPlaybackSignature(params: {
  assetId: string;
  userId: string;
  exp: number;
  sig: string;
}): boolean {
  if (!Number.isFinite(params.exp) || params.exp < Math.floor(Date.now() / 1000)) {
    return false;
  }
  const expected = crypto
    .createHmac('sha256', getSessionSecret())
    .update(`media:${params.assetId}:${params.userId}:${params.exp}`)
    .digest('hex');
  const a = Buffer.from(params.sig || '');
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
