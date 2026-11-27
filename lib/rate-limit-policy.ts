import crypto from 'crypto';

export type RateLimitInput = {
  action: string;
  limit: number;
  windowSeconds: number;
  ip: string;
  identifier?: string;
};

export type RateLimitBackend = {
  rpc: (
    name: 'consume_rate_limit',
    args: { p_key_hash: string; p_action: string; p_window_seconds: number; p_max_hits: number },
  ) => Promise<{ data: unknown; error?: { code?: string } | null }>;
};

export type RateLimitResult = {
  allowed: boolean;
  retryAfter: number;
  distributed: boolean;
  unavailable?: boolean;
};

const MAX_ATTEMPTS = 2;

export function trustedRequestIp(req: { headers: Headers }): string {
  // Only Vercel's platform-set forwarding header is trusted. Generic
  // X-Forwarded-For/X-Real-IP values are client-controllable and ignored.
  const forwarded = req.headers.get('x-vercel-forwarded-for') || '';
  const value = forwarded.split(',')[0]?.trim().slice(0, 64);
  return value || 'unknown';
}

export function rateLimitKeyHash(input: RateLimitInput): string {
  const action = input.action.replace(/[^a-z0-9_-]/gi, '').slice(0, 60);
  const ip = input.ip.trim().slice(0, 64);
  const identifier = (input.identifier || '').trim().toLowerCase().slice(0, 200);
  return crypto.createHash('sha256').update(`${action}|${ip}|${identifier}`).digest('hex');
}

// There is no process-local fallback. If the shared backend cannot answer, the
// request is denied so a serverless instance cannot become a bypass path.
export async function consumeRateLimit(input: RateLimitInput, backend: RateLimitBackend): Promise<RateLimitResult> {
  const action = input.action.replace(/[^a-z0-9_-]/gi, '').slice(0, 60) || 'action';
  const limit = Math.max(1, Math.min(10_000, Math.floor(input.limit)));
  const windowSeconds = Math.max(1, Math.min(86_400, Math.floor(input.windowSeconds)));
  const keyHash = rateLimitKeyHash(input);

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    try {
      const { data, error } = await backend.rpc('consume_rate_limit', {
        p_key_hash: keyHash,
        p_action: action,
        p_window_seconds: windowSeconds,
        p_max_hits: limit,
      });
      if (!error && typeof data === 'boolean') {
        return { allowed: data, retryAfter: windowSeconds, distributed: true };
      }
    } catch {
      // Bounded retry: the next loop iteration is the final attempt.
    }
  }

  return { allowed: false, retryAfter: windowSeconds, distributed: false, unavailable: true };
}
