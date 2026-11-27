import { NextResponse } from 'next/server';
import { isDistributionEnabled } from '@/lib/distribution-flag';

export const runtime = 'nodejs';

// The only browser-visible copy of the server flag. It is a boolean, not a
// capability grant: middleware and every server route independently fail closed.
export async function GET() {
  return NextResponse.json(
    { distributionEnabled: isDistributionEnabled() },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
