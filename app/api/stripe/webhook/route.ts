import { NextRequest, NextResponse } from 'next/server';
import { adminDb } from '@/lib/db';
import { validStripeSignature } from '@/lib/stripe-security';
import { handleStripeWebhook } from '@/lib/stripe-webhook';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: 'not_configured' }, { status: 503 });

  const raw = await req.text();
  const signature = req.headers.get('stripe-signature') || '';
  // Check the signature before touching the DB: an unauthenticated request must never
  // reach a privileged client, even when server configuration is missing.
  if (!validStripeSignature(raw, signature, secret)) {
    return NextResponse.json({ error: 'bad_signature' }, { status: 400 });
  }
  try {
    JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'invalid_event' }, { status: 400 });
  }

  const result = await handleStripeWebhook({
    db: adminDb(),
    raw,
    signature,
    secret,
  });
  return NextResponse.json(result.body, {
    status: result.status,
    headers: { 'Cache-Control': 'no-store' },
  });
}
