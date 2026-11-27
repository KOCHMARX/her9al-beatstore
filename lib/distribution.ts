export const PLATFORMS = [
  'Spotify','Apple Music','YouTube Music','Amazon Music','Deezer','TikTok','Instagram / Facebook','Tidal','SoundCloud','Anghami',
] as const;

export const RELEASE_TYPES = ['single','ep','album'] as const;
export const LANGUAGES = ['English','Arabic','French','Spanish','Portuguese','German','Italian','Turkish','Other'] as const;

export const STATUS_LABEL: Record<string, string> = {
  draft: 'Draft',
  submitted: 'Submitted',
  in_review: 'Under review',
  changes_requested: 'Changes requested',
  approved: 'Approved internally',
  delivered: 'Delivery package prepared',
  live: 'Live (confirmed)',
  rejected: 'Rejected (HER9AL)',
};
export const STATUSES = Object.keys(STATUS_LABEL);
// A rejected release is terminal; retry starts a new release at Draft.
export const EDITABLE_STATUSES = ['draft', 'changes_requested'] as const;
export const ADMIN_REVIEW_STATUSES = ['in_review', 'changes_requested', 'approved', 'rejected'] as const;
export const DELIVERY_STATUSES = ['delivered', 'live'] as const;

export const LIMITS = { audio: 300 * 1024 * 1024, art: 10 * 1024 * 1024, tracks: 20 };
export const AUDIO_TYPES = ['audio/wav','audio/x-wav','audio/wave','audio/flac','audio/x-flac','audio/mpeg'];
export const ART_TYPES = ['image/jpeg','image/png'];

export type Track = { title: string; audio_path: string; explicit?: boolean; isrc?: string };

export const clean = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max);
export const cleanUrl = (v: unknown) => {
  const s = clean(v, 300);
  if (!s) return '';
  try { const u = new URL(s); return ['http:', 'https:'].includes(u.protocol) ? u.toString() : ''; } catch { return ''; }
};

export function canonicalUploadType(kind: 'audio' | 'art', _value: unknown, fileName: unknown) {
  // File extension decides the canonical storage MIME; browser MIME alone is never trusted.
  const extension = clean(fileName, 200).toLowerCase().split('.').pop();
  if (kind === 'art') return extension === 'png' ? 'image/png' : ['jpg', 'jpeg'].includes(extension || '') ? 'image/jpeg' : '';
  if (extension === 'mp3') return 'audio/mpeg';
  if (extension === 'flac') return 'audio/flac';
  if (extension === 'wav' || extension === 'wave') return 'audio/wav';
  return '';
}

// ISRC (ISO 3901 / IFPI): exactly 12 characters with no derived control
// character. Structural validation is deliberately separate from allocation
// verification. A locally curated prefix list is not authoritative and must
// never reject a structurally valid identifier. Allocation evidence is supplied
// only by a trusted server-side integration; it is never derived from a prefix
// and never auto-assigned.
export type IsrcAllocationState = 'UNVERIFIED' | 'VERIFIED' | 'INVALID';

export type IsrcAllocationEvidence = {
  isrc: string;
  state: Extract<IsrcAllocationState, 'VERIFIED' | 'INVALID'>;
  authority: string;
  source: string;
  checkedAt: string;
};

export type IsrcClassification = {
  ok: boolean;
  isrc: string;
  allocation: IsrcAllocationState | null;
  reason?: 'INVALID_FORMAT' | 'CONFIRMED_INVALID_ALLOCATION';
};

export function normalizeIsrc(value: unknown) {
  return clean(value, 24).toUpperCase().replace(/[\s-]/g, '');
}

export function isValidIsrcFormat(value: unknown) {
  return /^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$/.test(normalizeIsrc(value));
}

// Structural alias retained for call sites; it does not assert allocation.
export function isValidIsrc(value: unknown) {
  return isValidIsrcFormat(value);
}

function isIsoTimestamp(value: unknown) {
  const text = clean(value, 40);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(text)) return false;
  return !Number.isNaN(Date.parse(text));
}

function isAuthoritativeIsrcEvidence(value: unknown, expectedIsrc: string): value is IsrcAllocationEvidence {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<IsrcAllocationEvidence>;
  return (
    typeof candidate.isrc === 'string'
    && normalizeIsrc(candidate.isrc) === expectedIsrc
    && (candidate.state === 'VERIFIED' || candidate.state === 'INVALID')
    && typeof candidate.authority === 'string' && clean(candidate.authority, 80).length > 0
    && typeof candidate.source === 'string' && clean(candidate.source, 300).length > 0
    && typeof candidate.checkedAt === 'string' && isIsoTimestamp(candidate.checkedAt)
  );
}

function authoritativeIsrcEvidence(value: unknown, isrc: string) {
  const candidates = Array.isArray(value) ? value : [value];
  return candidates.filter((candidate): candidate is IsrcAllocationEvidence => isAuthoritativeIsrcEvidence(candidate, isrc));
}

export function classifyIsrc(value: unknown, evidence?: unknown): IsrcClassification {
  const isrc = normalizeIsrc(value);
  if (!isValidIsrcFormat(isrc)) {
    return { ok: false, isrc, allocation: null, reason: 'INVALID_FORMAT' };
  }
  const matches = authoritativeIsrcEvidence(evidence, isrc);
  if (matches.some(item => item.state === 'INVALID')) {
    return { ok: false, isrc, allocation: 'INVALID', reason: 'CONFIRMED_INVALID_ALLOCATION' };
  }
  if (matches.some(item => item.state === 'VERIFIED')) {
    return { ok: true, isrc, allocation: 'VERIFIED' };
  }
  return { ok: true, isrc, allocation: 'UNVERIFIED' };
}

export function validateReleaseIsrcs(
  tracks: readonly { isrc?: unknown }[],
  required: boolean,
  evidence?: unknown,
) {
  const values = tracks.map(track => normalizeIsrc(track.isrc));
  if (required && values.some(value => !isValidIsrcFormat(value))) return 'Every track needs a valid ISRC.';
  for (const value of values) {
    if (!value) continue;
    const classification = classifyIsrc(value, evidence);
    if (!classification.ok && classification.reason === 'CONFIRMED_INVALID_ALLOCATION') {
      return 'One or more ISRCs have confirmed invalid allocations.';
    }
  }
  const provided = values.filter(Boolean);
  if (new Set(provided).size !== provided.length) return 'Each track needs a unique ISRC.';
  return null;
}

export function isValidReleaseDate(value: unknown, now = new Date()) {
  const date = clean(value, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const selected = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(selected.getTime()) || selected.toISOString().slice(0, 10) !== date) return false;
  const minimum = new Date(now);
  minimum.setUTCHours(0, 0, 0, 0);
  minimum.setUTCDate(minimum.getUTCDate() + 7);
  return selected >= minimum;
}
