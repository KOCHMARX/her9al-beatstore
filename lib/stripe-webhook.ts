// G1.4 Stripe webhook core. Signature is verified before any database write; the
// event ID is claimed first in an insert-first ledger so a replay cannot produce a
// second order effect. The ledger/audit objects are unapplied additive drafts.
import crypto from 'crypto';
import { validStripeSignature } from './stripe-security.ts';
import { paidCheckoutAmount, paidCheckoutOrderId } from './webhook-events.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type StripeEventKind = 'checkout_paid' | 'charge_refunded' | 'checkout_expired' | 'ignored';
export type StripeWebhookResult = { status: number; body: any };

export function webhookEventId(event: unknown): string | null {
  const id = (event as any)?.id;
  return typeof id === 'string' && /^evt_[A-Za-z0-9_]{1,180}$/.test(id) ? id : null;
}

export function webhookPayloadHash(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function normalizedOrderId(value: unknown): string | null {
  return typeof value === 'string' && UUID_RE.test(value) ? value : null;
}

function referencedOrderId(event: unknown): string | null {
  const object = (event as any)?.data?.object;
  return normalizedOrderId(object?.metadata?.order_id)
    || normalizedOrderId(object?.client_reference_id)
    || normalizedOrderId(object?.payment_intent?.metadata?.order_id)
    || normalizedOrderId(object?.payment_intent_details?.metadata?.order_id);
}

export function classifyStripeEvent(event: unknown): {
  kind: StripeEventKind;
  orderId: string | null;
  amount: number | null;
  providerRef: string | null;
} {
  if (!event || typeof event !== 'object') {
    return { kind: 'ignored', orderId: null, amount: null, providerRef: null };
  }
  const type = (event as any).type;
  if (type === 'checkout.session.completed') {
    const orderId = paidCheckoutOrderId(event);
    if (!orderId) return { kind: 'ignored', orderId: null, amount: null, providerRef: null };
    const sessionId = (event as any)?.data?.object?.id;
    return {
      kind: 'checkout_paid',
      orderId,
      amount: paidCheckoutAmount(event),
      providerRef: typeof sessionId === 'string' ? sessionId : null,
    };
  }
  if (type === 'charge.refunded') {
    return { kind: 'charge_refunded', orderId: referencedOrderId(event), amount: null, providerRef: null };
  }
  if (type === 'checkout.session.expired') {
    return { kind: 'checkout_expired', orderId: referencedOrderId(event), amount: null, providerRef: null };
  }
  return { kind: 'ignored', orderId: null, amount: null, providerRef: null };
}

function isMissingSchema(error: any) {
  const code = String(error?.code ?? '');
  const message = String(error?.message ?? '');
  return code === 'PGRST205' || code === '42P01' || /schema cache|relation .* does not exist|does not exist/i.test(message);
}

function isDuplicate(error: any) {
  return String(error?.code ?? '') === '23505' || /duplicate key|unique constraint/i.test(String(error?.message ?? ''));
}

export async function applyEffect(db: any, classified: ReturnType<typeof classifyStripeEvent>, event: unknown): Promise<StripeWebhookResult & { orderId: string | null }> {
  if (classified.kind === 'ignored' || !classified.orderId) {
    return { status: 200, body: { received: true, no_effect: true }, orderId: null };
  }

  const { data: order, error: loadError } = await db.from('orders')
    .select('total_cents,status').eq('id', classified.orderId).maybeSingle();
  if (loadError) {
    console.error('HER9AL WEBHOOK ORDER LOOKUP ERROR', { code: loadError.code });
    return { status: 500, body: { error: 'fulfilment_failed' }, orderId: classified.orderId };
  }
  if (!order) return { status: 404, body: { error: 'order_not_found' }, orderId: classified.orderId };

  const total = Number((order as any).total_cents);
  const current = String((order as any).status);

  if (classified.kind === 'checkout_paid') {
    if (classified.amount !== null && classified.amount !== total) {
      console.error('HER9AL WEBHOOK AMOUNT MISMATCH', { code: 'amount_mismatch' });
      return { status: 400, body: { error: 'amount_mismatch' }, orderId: classified.orderId };
    }
    // Only a pending order can become paid; paid, cancelled and refunded states are final here.
    if (current !== 'pending') {
      return { status: 200, body: { received: true, no_change: true }, orderId: classified.orderId };
    }
    const sessionId = (event as any)?.data?.object?.id;
    // Conditional update + affected-row count: zero rows means a concurrent
    // request already changed state; treat as stale, never as success.
    const { data: updated, error } = await db.from('orders').update({
      status: 'paid',
      provider_ref: typeof sessionId === 'string' ? sessionId : null,
      paid_at: new Date().toISOString(),
    }).eq('id', classified.orderId).eq('status', 'pending').select('id').maybeSingle();
    if (error) {
      console.error('HER9AL WEBHOOK FULFILMENT ERROR', { code: error.code });
      return { status: 500, body: { error: 'fulfilment_failed' }, orderId: classified.orderId };
    }
    if (!updated) {
      console.error('HER9AL WEBHOOK STALE UPDATE', { code: 'stale_order', kind: 'checkout_paid' });
      return { status: 409, body: { error: 'stale_order', no_change: true }, orderId: classified.orderId };
    }
    return { status: 200, body: { received: true }, orderId: classified.orderId };
  }

  if (classified.kind === 'charge_refunded') {
    const refunded = (event as any)?.data?.object?.amount_refunded;
    if (typeof refunded === 'number' && Number.isInteger(refunded) && refunded > total) {
      console.error('HER9AL WEBHOOK REFUND AMOUNT MISMATCH', { code: 'amount_mismatch' });
      return { status: 400, body: { error: 'amount_mismatch' }, orderId: classified.orderId };
    }
    if (current !== 'paid') {
      return { status: 200, body: { received: true, no_change: true }, orderId: classified.orderId };
    }
    const { data: updated, error } = await db.from('orders').update({ status: 'refunded' })
      .eq('id', classified.orderId).eq('status', 'paid').select('id').maybeSingle();
    if (error) {
      console.error('HER9AL WEBHOOK REFUND ERROR', { code: error.code });
      return { status: 500, body: { error: 'refund_failed' }, orderId: classified.orderId };
    }
    if (!updated) {
      console.error('HER9AL WEBHOOK STALE UPDATE', { code: 'stale_order', kind: 'charge_refunded' });
      return { status: 409, body: { error: 'stale_order', no_change: true }, orderId: classified.orderId };
    }
    return { status: 200, body: { received: true }, orderId: classified.orderId };
  }

  // checkout.session.expired closes an unfulfilled order and creates no entitlement.
  if (current !== 'pending') {
    return { status: 200, body: { received: true, no_change: true }, orderId: classified.orderId };
  }
  const { data: updated, error } = await db.from('orders').update({ status: 'cancelled' })
    .eq('id', classified.orderId).eq('status', 'pending').select('id').maybeSingle();
  if (error) {
    console.error('HER9AL WEBHOOK EXPIRY ERROR', { code: error.code });
    return { status: 500, body: { error: 'expiry_failed' }, orderId: classified.orderId };
  }
  if (!updated) {
    console.error('HER9AL WEBHOOK STALE UPDATE', { code: 'stale_order', kind: 'checkout_expired' });
    return { status: 409, body: { error: 'stale_order', no_change: true }, orderId: classified.orderId };
  }
  return { status: 200, body: { received: true }, orderId: classified.orderId };
}

export async function handleStripeWebhook(input: {
  db: any;
  raw: string;
  signature: string;
  secret: string;
  nowSeconds?: number;
}): Promise<StripeWebhookResult> {
  if (!input.secret) return { status: 503, body: { error: 'not_configured' } };
  if (!validStripeSignature(input.raw, input.signature, input.secret, input.nowSeconds ?? Math.floor(Date.now() / 1000))) {
    return { status: 400, body: { error: 'bad_signature' } };
  }

  let event: unknown;
  try {
    event = JSON.parse(input.raw);
  } catch {
    return { status: 400, body: { error: 'invalid_event' } };
  }
  const eventId = webhookEventId(event);
  if (!eventId) return { status: 400, body: { error: 'event_id_missing' } };

  const payloadHash = webhookPayloadHash(input.raw);
  const eventType = typeof (event as any)?.type === 'string' ? String((event as any).type).slice(0, 120) : null;
  const { error: claimError } = await input.db.from('webhook_events').insert({
    event_id: eventId,
    provider: 'stripe',
    event_type: eventType,
    payload_sha256: payloadHash,
    status: 'processing',
    created_at: new Date().toISOString(),
  }).select('event_id').maybeSingle();

  if (claimError) {
    if (isMissingSchema(claimError)) {
      console.error('HER9AL WEBHOOK LEDGER SCHEMA ERROR', { code: claimError.code });
      return { status: 503, body: { error: 'ledger_unavailable' } };
    }
    if (!isDuplicate(claimError)) {
      console.error('HER9AL WEBHOOK LEDGER CLAIM ERROR', { code: claimError.code });
      return { status: 500, body: { error: 'ledger_unavailable' } };
    }
    const { data: existing, error: readError } = await input.db.from('webhook_events')
      .select('payload_sha256,status,result_status,result_body')
      .eq('event_id', eventId).maybeSingle();
    if (readError || !existing) {
      console.error('HER9AL WEBHOOK LEDGER READ ERROR', { code: readError?.code });
      return { status: 500, body: { error: 'ledger_unavailable' } };
    }
    if (existing.payload_sha256 !== payloadHash) {
      return { status: 409, body: { error: 'event_id_reuse' } };
    }
    if (existing.status === 'processed') {
      return {
        status: Number(existing.result_status) || 200,
        body: { ...(existing.result_body || {}), duplicate: true },
      };
    }
    // Another delivery owns this event and has not finished; accept without a second effect.
    return { status: 202, body: { received: true, duplicate: true } };
  }

  const classified = classifyStripeEvent(event);
  const effect = await applyEffect(input.db, classified, event);
  const { error: recordError } = await input.db.from('webhook_events').update({
    status: 'processed',
    result_status: effect.status,
    result_body: effect.body,
    order_id: effect.orderId,
    processed_at: new Date().toISOString(),
  }).eq('event_id', eventId).eq('status', 'processing');
  if (recordError) {
    console.error('HER9AL WEBHOOK LEDGER RECORD ERROR', { code: recordError.code });
    return { status: 500, body: { error: 'ledger_unavailable' } };
  }
  return { status: effect.status, body: effect.body };
}
