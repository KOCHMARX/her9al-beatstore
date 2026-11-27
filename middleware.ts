import { NextRequest, NextResponse } from 'next/server';
import { parseDistributionFlag } from '@/lib/distribution-flag';

// One server-enforced chokepoint for every Distribution surface. The flag is
// OFF by default; a disabled deployment returns the same 404 for pages and APIs
// so the feature is neither routable nor discoverable through error differences.
export function middleware(request: NextRequest) {
  if (!parseDistributionFlag(process.env.DISTRIBUTION_ENABLED)) {
    return new NextResponse('Not Found', {
      status: 404,
      headers: { 'Cache-Control': 'no-store' },
    });
  }
  return NextResponse.next({ request });
}

export const config = {
  matcher: [
    '/distribution/:path*',
    '/admin/distribution/:path*',
    '/api/distribution/:path*',
    '/api/admin/distribution/:path*',
    '/api/admin/releases',
  ],
};
