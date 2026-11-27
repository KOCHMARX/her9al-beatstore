import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/current-user';

export const runtime = 'nodejs';

export async function GET() {
  const user = await currentUser();
  return NextResponse.json(
    { user: user ? { id: user.id, email: user.email, display_name: user.display_name, avatar_url: user.avatar_url, role: user.role } : null },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
