const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-rzp-'));
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = '';
process.env.EMBEDDED_DB_PATH = tmp;
process.env.EMBEDDED_REPLSET = 'true';
process.env.JWT_SECRET = 'rzp-test-secret-0123456789abcdef01';
process.env.RAZORPAY_KEY_ID = 'rzp_test_local00001';
process.env.RAZORPAY_KEY_SECRET = 'rzp_test_secret_987654321';
process.env.RAZORPAY_WEBHOOK_SECRET = 'rzp_wh_secret_123456789';

const { connectDB, disconnectDB } = require('../src/config/db');
const { User, Operator, TripPackage, TripDeparture, Booking, PaymentOrder, PaymentRecord, RefundRecord } = require('../src/models');
const { setRazorpayClient, razorpayStatus } = require('../src/services/payments/razorpay');
const app = require('../src/app');

let server;
let base;
let orderSeq = 0;

function signCheckout(orderId, paymentId, secret) {
  return crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
}

function signWebhook(rawBody, secret) {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

function makeClient() {
  const jar = new Map();
  let csrf = '';
  const updateCookies = (res) => {
    for (const c of (res.headers.getSetCookie?.() || [])) {
      const nv = c.split(';')[0];
      const eq = nv.indexOf('=');
      if (eq > 0) jar.set(nv.slice(0, eq).trim(), nv.slice(eq + 1).trim());
    }
    const h = res.headers.get('x-csrf-token');
    if (h) csrf = h;
  };
  const cookieHeader = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  async function req(method, p, body, extraHeaders = {}) {
    if (method !== 'GET' && !csrf) {
      updateCookies(await fetch(`${base}/api/auth/csrf`, { headers: { cookie: cookieHeader() } }));
    }
    const res = await fetch(`${base}${p}`, {
      method,
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        origin: 'http://localhost:5173',
        ...(cookieHeader() ? { cookie: cookieHeader() } : {}),
        ...(csrf ? { 'x-csrf-token': csrf } : {}),
        ...extraHeaders,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    updateCookies(res);
    const data = await res.json().catch(() => ({}));
    return { status: res.status, ...data };
  }
  return { get: (p) => req('GET', p), post: (p, b, h) => req('POST', p, b, h) };
}

let booking1Id;
let booking2Id;
const mockPayments = new Map();

before(async () => {
  setRazorpayClient({
    orders: {
      async create(opts) {
        orderSeq += 1;
        return { id: `order_mock_${orderSeq}`, amount: opts.amount, currency: opts.currency, receipt: opts.receipt, status: 'created' };
      },
    },
    payments: {
      async fetch(id) {
        return mockPayments.get(id) || { id, status: 'captured', method: 'upi', amount: 1200000 };
      },
      async refund(paymentId, opts, headers) {
        return {
          id: `rfnd_mock_${paymentId}`,
          payment_id: paymentId,
          amount: opts.amount,
          status: 'processed',
          idem: headers?.['X-Refund-Idempotency'] || '',
        };
      },
    },
  });

  await connectDB();
  const orgUser = await User.create({ name: 'Rzp Organiser', email: 'rzporg@example.com', passwordHash: 'StrongPass#123', role: 'operator', emailVerified: true });
  const travUser = await User.create({ name: 'Rzp Traveller', email: 'rzptrav@example.com', passwordHash: 'StrongPass#123', role: 'traveler', emailVerified: true });
  const op = await Operator.create({ owner: orgUser._id, businessName: 'Gateway Travels', slug: 'gateway-travels', status: 'approved', verifiedAt: new Date() });
  const pkg = await TripPackage.create({
    operator: op._id,
    title: 'Razorpay Spiti',
    slug: 'razorpay-spiti',
    destination: 'Spiti',
    region: 'Himalayas',
    startLocation: 'Delhi',
    categories: ['mountains'],
    durationDays: 6,
    basePrice: 12000,
    status: 'published',
    approvalStatus: 'approved',
  });
  const now = Date.now();
  const dep = await TripDeparture.create({
    package: pkg._id,
    operator: op._id,
    startDate: new Date(now + 12 * 86400000),
    endDate: new Date(now + 18 * 86400000),
    price: 12000,
    totalCapacity: 10,
    seatsAvailable: 8,
    confirmedSeats: 2,
    status: 'open',
  });

  const b1 = await Booking.create({
    reference: 'TVX-RZP1',
    user: travUser._id,
    operator: op._id,
    package: pkg._id,
    departure: dep._id,
    seats: 1,
    pricePerSeat: 12000,
    totalAmount: 12000,
    currency: 'INR',
    status: 'confirmed',
    travelers: [{ fullName: 'Rzp Traveller', age: 28, gender: 'other' }],
    contact: { name: 'Rzp Traveller', email: 'rzptrav@example.com', phone: '+91 98765 43210' },
  });
  const b2 = await Booking.create({
    reference: 'TVX-RZP2',
    user: travUser._id,
    operator: op._id,
    package: pkg._id,
    departure: dep._id,
    seats: 1,
    pricePerSeat: 12000,
    totalAmount: 12000,
    currency: 'INR',
    status: 'confirmed',
    travelers: [{ fullName: 'Rzp Second', age: 29, gender: 'other' }],
    contact: { name: 'Rzp Traveller', email: 'rzptrav@example.com', phone: '+91 98765 43210' },
  });
  booking1Id = String(b1._id);
  booking2Id = String(b2._id);

  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      base = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});

after(async () => {
  setRazorpayClient(null);
  if (server) {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
  await disconnectDB();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('Payment config exposes non-secret status only and blocks unflagged live keys', async () => {
  const blocked = razorpayStatus({ RAZORPAY_KEY_ID: 'rzp_live_abc', RAZORPAY_KEY_SECRET: 'sec' });
  assert.equal(blocked.configured, false);
  assert.equal(blocked.liveBlocked, true);

  const trav = makeClient();
  await trav.post('/api/auth/login', { email: 'rzptrav@example.com', password: 'StrongPass#123' });
  const cfg = await trav.get('/api/bookings/payment-config');
  assert.equal(cfg.status, 200);
  assert.equal(cfg.data.mode, 'sandbox');
  assert.equal(cfg.data.keyId, 'rzp_test_local00001');
  assert.equal(cfg.data.routeMarketplaceActive, false);
  assert.equal(JSON.stringify(cfg).includes('rzp_test_secret_987654321'), false);
  assert.equal(JSON.stringify(cfg).includes('rzp_wh_secret'), false);
});

test('Checkout order, HMAC verification, invalid signature block, failure/cancel handling, and refund lifecycle', async () => {
  const trav = makeClient();
  await trav.post('/api/auth/login', { email: 'rzptrav@example.com', password: 'StrongPass#123' });

  // Order creation derives amount server-side and honors idempotency
  const o1 = await trav.post(`/api/bookings/${booking1Id}/razorpay/order`, {}, { 'x-idempotency-key': 'rzp-ord-1' });
  assert.equal(o1.status, 201);
  assert.equal(o1.data.order.amountPaise, 1200000);
  const o1Dup = await trav.post(`/api/bookings/${booking1Id}/razorpay/order`, {}, { 'x-idempotency-key': 'rzp-ord-1' });
  assert.equal(o1Dup.status, 200);
  assert.equal(o1Dup.data.duplicate, true);

  const orderId = o1.data.order.razorpayOrderId;
  const paymentId = 'pay_mock_ok_1';
  mockPayments.set(paymentId, { id: paymentId, order_id: orderId, status: 'captured', method: 'upi', amount: 1200000 });

  // Invalid signature must fail without crediting booking
  const badVerify = await trav.post(`/api/bookings/${booking1Id}/razorpay/verify`, {
    razorpay_order_id: orderId,
    razorpay_payment_id: paymentId,
    razorpay_signature: 'invalid_hmac_signature',
  });
  assert.equal(badVerify.status, 400);
  assert.equal((await Booking.findById(booking1Id).lean()).amountPaid, 0);

  // Cancel attempt state preserves 0 paid and lets retry work
  const cancelledOrder = await trav.post(`/api/bookings/${booking1Id}/razorpay/status`, {
    razorpay_order_id: orderId,
    status: 'cancelled',
    errorDescription: 'Modal closed by traveller',
  });
  assert.equal(cancelledOrder.status, 200);
  assert.equal(cancelledOrder.data.status, 'cancelled');

  // Valid HMAC signature commits PaymentRecord + Booking.amountPaid transactionally
  const sig = signCheckout(orderId, paymentId, process.env.RAZORPAY_KEY_SECRET);
  const okVerify = await trav.post(`/api/bookings/${booking1Id}/razorpay/verify`, {
    razorpay_order_id: orderId,
    razorpay_payment_id: paymentId,
    razorpay_signature: sig,
  });
  assert.equal(okVerify.status, 200);
  assert.equal(okVerify.data.duplicate, false);
  assert.equal((await Booking.findById(booking1Id).lean()).amountPaid, 12000);

  // Repeat callback verify is strictly idempotent
  const verifyAgain = await trav.post(`/api/bookings/${booking1Id}/razorpay/verify`, {
    razorpay_order_id: orderId,
    razorpay_payment_id: paymentId,
    razorpay_signature: sig,
  });
  assert.equal(verifyAgain.status, 200);
  assert.equal(verifyAgain.data.duplicate, true);
  assert.equal(await PaymentRecord.countDocuments({ booking: booking1Id }), 1);

  // Cancel booking -> auto creates razorpay RefundRecord -> organiser initiates gateway refund
  const cancelBk = await trav.post(`/api/bookings/${booking1Id}/cancel`, { reason: 'Change of plans' });
  assert.equal(cancelBk.status, 200);
  assert.ok(cancelBk.data.refund);
  assert.equal(cancelBk.data.refund.gateway, 'razorpay');

  const org = makeClient();
  await org.post('/api/auth/login', { email: 'rzporg@example.com', password: 'StrongPass#123' });
  const rfndRes = await org.post(`/api/operator/bookings/${booking1Id}/refunds/${cancelBk.data.refund._id}/razorpay`, { note: 'Full cancellation refund' });
  assert.equal(rfndRes.status, 200);
  assert.equal(rfndRes.data.status, 'processed');
  assert.equal(rfndRes.data.razorpayRefundId, `rfnd_mock_${paymentId}`);
  const rfndDoc = await RefundRecord.findById(cancelBk.data.refund._id).lean();
  assert.equal(rfndDoc.status, 'processed');
});

test('Raw-body Razorpay webhook validates HMAC signature, handles payment.failed, payment.captured, and duplicate idempotency', async () => {
  const trav = makeClient();
  await trav.post('/api/auth/login', { email: 'rzptrav@example.com', password: 'StrongPass#123' });
  const o2 = await trav.post(`/api/bookings/${booking2Id}/razorpay/order`, {}, { 'x-idempotency-key': 'rzp-ord-2' });
  assert.equal(o2.status, 201);
  const orderId = o2.data.order.razorpayOrderId;

  // Invalid webhook signature returns 401
  const failPayload = JSON.stringify({
    event: 'payment.failed',
    payload: { payment: { entity: { id: 'pay_fail_1', order_id: orderId, amount: 1200000, status: 'failed', error_code: 'BAD_CARD', error_description: 'Card declined' } } },
  });
  const badSigRes = await fetch(`${base}/api/webhooks/razorpay`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-razorpay-signature': 'bad_sig', 'x-razorpay-event-id': 'evt_fail_1' },
    body: failPayload,
  });
  assert.equal(badSigRes.status, 401);

  // Valid payment.failed webhook marks order failed without touching amountPaid
  const validFailRes = await fetch(`${base}/api/webhooks/razorpay`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-razorpay-signature': signWebhook(failPayload, process.env.RAZORPAY_WEBHOOK_SECRET),
      'x-razorpay-event-id': 'evt_fail_1',
    },
    body: failPayload,
  });
  assert.equal(validFailRes.status, 200);
  assert.equal((await PaymentOrder.findOne({ razorpayOrderId: orderId }).lean()).status, 'failed');
  assert.equal((await Booking.findById(booking2Id).lean()).amountPaid, 0);

  // Asynchronous payment.captured webhook credits booking idempotently even if browser closed
  const capPayload = JSON.stringify({
    event: 'payment.captured',
    payload: { payment: { entity: { id: 'pay_wh_cap_2', order_id: orderId, amount: 1200000, method: 'card', status: 'captured' } } },
  });
  const capSig = signWebhook(capPayload, process.env.RAZORPAY_WEBHOOK_SECRET);
  const w1 = await fetch(`${base}/api/webhooks/razorpay`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-razorpay-signature': capSig, 'x-razorpay-event-id': 'evt_cap_2' },
    body: capPayload,
  }).then((r) => r.json());
  assert.equal(w1.success, true);
  assert.equal(w1.data.duplicate, false);
  assert.equal((await Booking.findById(booking2Id).lean()).amountPaid, 12000);

  // Duplicate webhook replay does NOT double credit
  const w2 = await fetch(`${base}/api/webhooks/razorpay`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-razorpay-signature': capSig, 'x-razorpay-event-id': 'evt_cap_2' },
    body: capPayload,
  }).then((r) => r.json());
  assert.equal(w2.success, true);
  assert.equal(w2.data.duplicate, true);
  assert.equal(await PaymentRecord.countDocuments({ booking: booking2Id }), 1);
  assert.equal((await Booking.findById(booking2Id).lean()).amountPaid, 12000);
});
