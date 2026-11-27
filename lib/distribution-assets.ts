import { createHash } from 'node:crypto';
import { ART_TYPES, AUDIO_TYPES, LIMITS, canonicalUploadType } from './distribution.ts';
import { imageDimensions } from './storage-object.ts';
import { hasImageSignature } from './upload-policy.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256 = /^[a-f0-9]{64}$/;

type ByteCheck =
  | { ok: true; contentType: string; sha256: string; byteSize: number; ext: string }
  | { ok: false; status: number; message: string };

type RegisterResult =
  | { ok: true; path: string; bucket: string; contentType: string; sha256: string; byteSize: number; publicUrl: string | null }
  | { ok: false; status: number; message: string };

type ActionResult =
  | { ok: true; status?: number; message?: string }
  | { ok: false; status: number; message: string };

function bytesOf(input: unknown): Uint8Array | null {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  return null;
}

function startsWith(bytes: Uint8Array, prefix: readonly number[]) {
  return prefix.every((value, index) => bytes[index] === value);
}

function hashOf(bytes: Uint8Array) {
  return createHash('sha256').update(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)).digest('hex');
}

function extForMime(contentType: string) {
  if (contentType === 'image/png') return 'png';
  if (contentType === 'image/jpeg') return 'jpg';
  if (contentType === 'audio/mpeg') return 'mp3';
  if (contentType === 'audio/flac' || contentType === 'audio/x-flac') return 'flac';
  if (contentType === 'audio/wav' || contentType === 'audio/x-wav' || contentType === 'audio/wave') return 'wav';
  return '';
}

function hasAudioSignature(contentType: string, bytes: Uint8Array) {
  if (contentType === 'audio/flac' || contentType === 'audio/x-flac') {
    return startsWith(bytes, [0x66, 0x4c, 0x61, 0x43]); // fLaC
  }
  if (contentType === 'audio/mpeg') {
    return startsWith(bytes, [0x49, 0x44, 0x33]) // ID3
      || (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
  }
  const wave = contentType === 'audio/wav' || contentType === 'audio/x-wav' || contentType === 'audio/wave';
  return wave && bytes.length >= 12 && startsWith(bytes, [0x52, 0x49, 0x46, 0x46])
    && String.fromCharCode(...bytes.subarray(8, 12)) === 'WAVE';
}

function squareImageBytes(contentType: string, bytes: Uint8Array, minimumPixels: number) {
  if (!hasImageSignature(contentType, bytes)) return false;
  const dimensions = imageDimensions(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  return !!dimensions && dimensions.width === dimensions.height
    && dimensions.width >= minimumPixels && dimensions.width <= 10_000;
}

export function verifyDistributionAssetBytes(
  kind: 'audio' | 'art',
  fileName: unknown,
  input: unknown,
): ByteCheck {
  const bytes = bytesOf(input);
  if (!bytes) return { ok: false, status: 400, message: 'No file bytes were provided.' };

  // Browser-supplied MIME and size are never trusted; only the filename extension
  // selects the canonical type and the received bytes decide validity.
  const contentType = canonicalUploadType(kind, '', fileName);
  const maxBytes = kind === 'art' ? LIMITS.art : LIMITS.audio;
  const expectedType = kind === 'art' ? /^image\// : /^audio\//;
  if (!contentType || !expectedType.test(contentType) || !extForMime(contentType)) {
    return {
      ok: false,
      status: 400,
      message: kind === 'art' ? 'Cover must be a JPG or PNG file.' : 'Audio must be a WAV, FLAC or MP3 file.',
    };
  }
  if (bytes.byteLength === 0 || bytes.byteLength > maxBytes) {
    return { ok: false, status: 400, message: `File must be between 1 byte and ${Math.round(maxBytes / 1048576)} MB.` };
  }
  const contentMatches = kind === 'art'
    ? squareImageBytes(contentType, bytes, 1400)
    : hasAudioSignature(contentType, bytes);
  if (!contentMatches) {
    return {
      ok: false,
      status: 400,
      message: kind === 'art'
        ? 'Cover bytes must be a square JPG or PNG of at least 1400×1400 pixels.'
        : 'Audio bytes do not match the file extension.',
    };
  }

  return {
    ok: true,
    contentType,
    sha256: hashOf(bytes),
    byteSize: bytes.byteLength,
    ext: extForMime(contentType),
  };
}

export function verifyArtistImageBytes(fileName: unknown, input: unknown): ByteCheck {
  const bytes = bytesOf(input);
  if (!bytes) return { ok: false, status: 400, message: 'No image bytes were provided.' };
  const contentType = canonicalUploadType('art', '', fileName);
  if (!contentType || !extForMime(contentType)) {
    return { ok: false, status: 400, message: 'Use a PNG or JPG/JPEG image.' };
  }
  if (bytes.byteLength === 0 || bytes.byteLength > 10 * 1024 * 1024) {
    return { ok: false, status: 400, message: 'Image must be between 1 byte and 10 MB.' };
  }
  if (!squareImageBytes(contentType, bytes, 1400)) {
    return { ok: false, status: 400, message: 'Artist image bytes must be a square JPG or PNG of at least 1400×1400 pixels.' };
  }
  return { ok: true, contentType, sha256: hashOf(bytes), byteSize: bytes.byteLength, ext: extForMime(contentType) };
}

export function verifiedAssetPath(ownerId: string, kind: 'audio' | 'art', sha256: string, ext: string) {
  return `${ownerId}/${kind}-${sha256}.${ext}`;
}

function registryMatches(row: any, expected: { path: string; byteSize: number; contentType: string; kind: string }) {
  return !!row
    && row.storage_path === expected.path
    && Number(row.byte_size) === expected.byteSize
    && row.canonical_mime === expected.contentType
    && row.kind === expected.kind
    && SHA256.test(String(row.sha256 || ''));
}

async function removeObject(db: any, bucket: string, path: string) {
  try { await db.storage.from(bucket).remove([path]); } catch { /* best-effort cleanup of rejected bytes */ }
}

export async function registerVerifiedAsset(
  db: any,
  input: { ownerId: unknown; kind: 'audio' | 'art'; fileName: unknown; bytes: unknown },
): Promise<RegisterResult> {
  const ownerId = String(input.ownerId ?? '');
  if (!UUID.test(ownerId)) return { ok: false, status: 400, message: 'Invalid upload owner.' };

  const checked = verifyDistributionAssetBytes(input.kind, input.fileName, input.bytes);
  if (!checked.ok) return { ok: false, status: checked.status, message: checked.message };

  const path = verifiedAssetPath(ownerId, input.kind, checked.sha256, checked.ext);
  const bucket = input.kind === 'art' ? 'release-art' : 'release-audio';

  let existingByHash: any = null;
  try {
    const found = await db.from('dist_assets').select('*')
      .eq('owner_id', ownerId).eq('sha256', checked.sha256).maybeSingle();
    if (found.error) return { ok: false, status: 503, message: 'The asset registry is not available on this project.' };
    existingByHash = found.data;
  } catch {
    return { ok: false, status: 503, message: 'The asset registry is not available on this project.' };
  }
  if (existingByHash) {
    if (!registryMatches(existingByHash, {
      path, byteSize: checked.byteSize, contentType: checked.contentType, kind: input.kind,
    })) {
      return { ok: false, status: 409, message: 'These bytes conflict with an existing verified asset.' };
    }
    let publicUrl: string | null = null;
    if (input.kind === 'art') {
      try { publicUrl = db.storage.from(bucket).getPublicUrl(path).data.publicUrl; } catch { publicUrl = null; }
    }
    return {
      ok: true, path, bucket, contentType: checked.contentType, sha256: checked.sha256,
      byteSize: checked.byteSize, publicUrl,
    };
  }

  try {
    const uploaded = await db.storage.from(bucket).upload(path, input.bytes, { contentType: checked.contentType, upsert: true });
    if (uploaded.error) {
      await removeObject(db, bucket, path);
      return { ok: false, status: 500, message: `Could not store the ${input.kind} file.` };
    }
  } catch {
    return { ok: false, status: 500, message: `Could not store the ${input.kind} file.` };
  }

  const row = {
    owner_id: ownerId,
    created_by: ownerId,
    storage_path: path,
    sha256: checked.sha256,
    byte_size: checked.byteSize,
    canonical_mime: checked.contentType,
    kind: input.kind,
    verified_at: new Date().toISOString(),
  };
  let insertError: any = null;
  try {
    insertError = (await db.from('dist_assets').insert(row)).error;
  } catch {
    insertError = { code: '503' };
  }
  if (insertError) {
    const code = String(insertError.code || '');
    if (code === '23505') {
      let existing: any = null;
      try {
        existing = (await db.from('dist_assets').select('*').eq('storage_path', path).maybeSingle()).data;
      } catch { /* handled as a conflict below */ }
      if (registryMatches(existing, {
        path, byteSize: checked.byteSize, contentType: checked.contentType, kind: input.kind,
      })) {
        return {
          ok: true, path, bucket, contentType: checked.contentType, sha256: checked.sha256,
          byteSize: checked.byteSize, publicUrl: input.kind === 'art'
            ? db.storage.from(bucket).getPublicUrl(path).data.publicUrl : null,
        };
      }
      await removeObject(db, bucket, path);
      return { ok: false, status: 409, message: 'These bytes conflict with an existing verified asset.' };
    }
    await removeObject(db, bucket, path);
    return { ok: false, status: 503, message: 'The asset registry is not available on this project.' };
  }

  let publicUrl: string | null = null;
  if (input.kind === 'art') {
    try { publicUrl = db.storage.from(bucket).getPublicUrl(path).data.publicUrl; } catch { publicUrl = null; }
  }
  return {
    ok: true, path, bucket, contentType: checked.contentType, sha256: checked.sha256,
    byteSize: checked.byteSize, publicUrl,
  };
}

export async function verifyRegisteredAssets(db: any, ownerId: unknown, paths: unknown): Promise<boolean> {
  const owner = String(ownerId ?? '');
  if (!UUID.test(owner) || !Array.isArray(paths)) return false;
  const unique = [...new Set(paths.filter((path): path is string => typeof path === 'string' && path.length > 0))];
  if (!unique.length) return true;
  if (unique.some(path => !path.startsWith(`${owner}/`) || path.includes('..') || path.slice(owner.length + 1).includes('/'))) {
    return false;
  }

  let rows: any[] = [];
  try {
    const result = await db.from('dist_assets').select('*').eq('owner_id', owner).in('storage_path', unique);
    if (result.error) return false;
    rows = Array.isArray(result.data) ? result.data : [];
  } catch {
    return false;
  }

  for (const path of unique) {
    const matches = rows.filter(row => row.storage_path === path);
    if (matches.length !== 1) return false;
    const row = matches[0];
    const kind = row.kind === 'audio' ? 'audio' : row.kind === 'art' ? 'art' : null;
    if (!kind) return false;
    const allowed = kind === 'audio' ? AUDIO_TYPES : ART_TYPES;
    const mime = String(row.canonical_mime || '');
    const ext = extForMime(mime);
    if (!allowed.includes(mime) || !ext || !SHA256.test(String(row.sha256 || ''))) return false;
    if (!Number.isFinite(Number(row.byte_size)) || Number(row.byte_size) <= 0) return false;
    if (verifiedAssetPath(owner, kind, String(row.sha256), ext) !== path) return false;
  }
  return true;
}

export async function failClosedRegistryProbe(db: any): Promise<ActionResult> {
  try {
    const result = await db.from('dist_assets').select('id').limit(1);
    return result.error
      ? { ok: false, status: 503, message: 'The asset registry is not available on this project.' }
      : { ok: true };
  } catch {
    return { ok: false, status: 503, message: 'The asset registry is not available on this project.' };
  }
}
