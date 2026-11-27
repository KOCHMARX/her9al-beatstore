// Server-only Distribution feature flag. There is deliberately no NEXT_PUBLIC_
// counterpart: browser code receives the resolved value from /api/public-config.
// Absent or malformed values are OFF so a fresh deployment stays Beatstore-only.
export const DISTRIBUTION_FLAG_ENV = 'DISTRIBUTION_ENABLED' as const;

export function parseDistributionFlag(value: unknown): boolean {
  return typeof value === 'string' && value.trim().toLowerCase() === 'true';
}

export function isDistributionEnabled(): boolean {
  return parseDistributionFlag(process.env[DISTRIBUTION_FLAG_ENV]);
}
