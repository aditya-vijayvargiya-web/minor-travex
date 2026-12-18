const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { io: ioClient } = require('socket.io-client');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-rt-'));
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = '';
process.env.EMBEDDED_DB_PATH = tmp;
process.env.JWT_SECRET = 'rt-test-secret-0123456789abcdef012';
process.env.LOG_REQUESTS = 'false';

const { connectDB, disconnectDB } = require('../src/config/db');
const { User, Operator, TripPackage, TripDeparture, Booking, GroupMessage } = require('../src/models');
const { attachRealtime, closeRealtime, getRealtimeInfo } = require('../src/realtime');
const { redactSensitiveText } = require('../src/services/groupMessages');
const app = require('../src/app');

let server;
let base;
let depId;
let otherDepId;
let bookingId;

function makeRestClient() {
  const jar = new Map();
  let csrf = '';
  const update = (res) => {
    for (const c of (res.headers.getSetCookie?.() || [])) {
      const nv = c.split(';')[0];
      const eq = nv.indexOf('=');
      if (eq > 0) jar.set(nv.slice(0, eq).trim(), nv.slice(eq + 1).trim());
    }
    const h = res.headers.get('x-csrf-token');
    if (h) csrf = h;
  };
  const cookieHeader = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  async function req(method, p, body) {
    if (method !== 'GET' && !csrf) {
      update(await fetch(`${base}/api/auth/csrf`, { headers: { cookie: cookieHeader() } }));
    }
    const res = await fetch(`${base}${p}`, {
      method,
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        origin: 'http://localhost:5173',
        ...(cookieHeader() ? { cookie: cookieHeader() } : {}),
        ...(csrf ? { 'x-csrf-token': csrf } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    update(res);
    const data = await res.json().catch(() => ({}));
    return { status: res.status, cookieHeader: cookieHeader(), ...data };
  }
  return {
    cookieHeader,
    get: (p) => req('GET', p),
    post: (p, b) => req('POST', p, b),
  };
}

function connectSocket(cookieHeader) {
  return new Promise((resolve, reject) => {
    const s = ioClient(base, {
      path: '/socket.io',
      extraHeaders: cookieHeader ? { cookie: cookieHeader } : {},
      transports: ['websocket'],
      reconnection: false,
    });
    s.once('connect', () => resolve(s));
    s.once('connect_error', (err) => { s.disconnect(); reject(err); });
  });
}

let orgClient;
let adminClient;
let travClient;
let outsiderClient;
let pendingClient;

before(async () => {
  await connectDB();
  await User.create({ name: 'RT Admin', email: 'rtadmin@example.com', passwordHash: 'StrongPass#123', role: 'admin', emailVerified: true });
  const orgUser = await User.create({ name: 'RT Organiser', email: 'rtorg@example.com', passwordHash: 'StrongPass#123', role: 'operator', emailVerified: true });
  const travUser = await User.create({ name: 'Priya Sharma', email: 'rttrav@example.com', passwordHash: 'StrongPass#123', role: 'traveler', emailVerified: true });
  await User.create({ name: 'Pending User', email: 'rtpend@example.com', passwordHash: 'StrongPass#123', role: 'traveler', emailVerified: true });
  await User.create({ name: 'Outsider User', email: 'rtout@example.com', passwordHash: 'StrongPass#123', role: 'traveler', emailVerified: true });

  const op = await Operator.create({ owner: orgUser._id, businessName: 'Alpine Trek', slug: 'alpine-trek', status: 'approved', verifiedAt: new Date() });
  const pkg = await TripPackage.create({
    operator: op._id,
    title: 'Realtime Kedarkantha',
    slug: 'realtime-kedarkantha',
    destination: 'Sankri',
    region: 'Himalayas',
    startLocation: 'Dehradun',
    categories: ['trek'],
    durationDays: 5,
    basePrice: 8000,
    status: 'published',
    approvalStatus: 'approved',
  });
  const now = Date.now();
  const dep = await TripDeparture.create({
    package: pkg._id,
    operator: op._id,
    startDate: new Date(now + 10 * 86400000),
    endDate: new Date(now + 15 * 86400000),
    price: 8000,
    totalCapacity: 10,
    seatsAvailable: 9,
    confirmedSeats: 1,
    status: 'open',
  });
  const otherDep = await TripDeparture.create({
    package: pkg._id,
    operator: op._id,
    startDate: new Date(now + 30 * 86400000),
    endDate: new Date(now + 35 * 86400000),
    price: 8000,
    totalCapacity: 10,
    seatsAvailable: 10,
    status: 'open',
  });
  depId = String(dep._id);
  otherDepId = String(otherDep._id);

  const bk = await Booking.create({
    reference: 'TVX-RT01',
    user: travUser._id,
    operator: op._id,
    package: pkg._id,
    departure: dep._id,
    seats: 1,
    pricePerSeat: 8000,
    totalAmount: 8000,
    currency: 'INR',
    status: 'confirmed',
    travelers: [{ fullName: 'Priya Sharma', age: 25, gender: 'female' }],
    contact: { name: 'Priya Sharma', email: 'rttrav@example.com', phone: '+91 98765 43210' },
  });
  bookingId = String(bk._id);

  server = http.createServer(app);
  await attachRealtime(server);
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      base = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });

  orgClient = makeRestClient(); await orgClient.post('/api/auth/login', { email: 'rtorg@example.com', password: 'StrongPass#123' });
  adminClient = makeRestClient(); await adminClient.post('/api/auth/login', { email: 'rtadmin@example.com', password: 'StrongPass#123' });
  travClient = makeRestClient(); await travClient.post('/api/auth/login', { email: 'rttrav@example.com', password: 'StrongPass#123' });
  pendingClient = makeRestClient(); await pendingClient.post('/api/auth/login', { email: 'rtpend@example.com', password: 'StrongPass#123' });
  outsiderClient = makeRestClient(); await outsiderClient.post('/api/auth/login', { email: 'rtout@example.com', password: 'StrongPass#123' });
  await pendingClient.post('/api/bookings', {
    departureId: depId,
    seats: 1,
    travelers: [{ fullName: 'Pending', age: 24 }],
    contact: { name: 'Pending', email: 'rtpend@example.com', phone: '+91 98765 43210' },
  });
});

after(async () => {
  await closeRealtime();
  if (server) {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
  await disconnectDB();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('Socket.IO enforces authentication and strict departure room authorization; safe local adapter fallback works', async () => {
  assert.equal(getRealtimeInfo().active, true);
  assert.equal(getRealtimeInfo().adapterMode, 'memory');

  // Unauthenticated handshake rejected
  await assert.rejects(connectSocket(''), /Authentication required/);
  await assert.rejects(connectSocket('token=invalid.jwt.token'), /Authentication required/);

  // Outsider & pending users can connect to Socket.IO (authenticated), but CANNOT join departure room
  const outSock = await connectSocket(outsiderClient.cookieHeader());
  const pendSock = await connectSocket(pendingClient.cookieHeader());
  try {
    const outJoin = await new Promise((r) => outSock.emit('group:join', { departureId: depId }, r));
    assert.equal(outJoin.ok, false);
    assert.equal(outJoin.status, 403);

    const pendJoin = await new Promise((r) => pendSock.emit('group:join', { departureId: depId }, r));
    assert.equal(pendJoin.ok, false);
    assert.equal(pendJoin.code, 'GROUP_NOT_CONFIRMED');

    const crossSend = await new Promise((r) => outSock.emit('group:send', { departureId: depId, body: 'Intruder' }, r));
    assert.equal(crossSend.ok, false);
    assert.equal(crossSend.status, 403);
  } finally {
    outSock.disconnect();
    pendSock.disconnect();
  }
});

test('Real-time delivery, typing indicators, sensitive redaction/blocking, deduplication, moderation, SSE, and revocation work end-to-end', async () => {
  assert.equal(redactSensitiveText('Call 98765 43210 or pay test@okaxis'), 'Call [redacted phone] or pay [redacted UPI]');

  const sOrg = await connectSocket(orgClient.cookieHeader());
  const sTrav = await connectSocket(travClient.cookieHeader());
  try {
    const j1 = await new Promise((r) => sOrg.emit('group:join', { departureId: depId }, r));
    const j2 = await new Promise((r) => sTrav.emit('group:join', { departureId: depId }, r));
    assert.equal(j1.ok, true);
    assert.equal(j2.ok, true);

    // Other departure stays isolated
    const wrongJoin = await new Promise((r) => sTrav.emit('group:join', { departureId: otherDepId }, r));
    assert.equal(wrongJoin.ok, false);

    // Typing indicator reaches the other room member
    const typingPromise = new Promise((resolve) => sOrg.once('group:typing', resolve));
    sTrav.emit('group:typing', { departureId: depId, typing: true });
    const typingEv = await typingPromise;
    assert.equal(typingEv.typing, true);
    assert.equal(typingEv.name, 'Priya S.');

    // Sensitive phone/UPI message is refused
    const badPhone = await new Promise((r) => sTrav.emit('group:send', { departureId: depId, body: 'Call 98765 43210' }, r));
    assert.equal(badPhone.ok, false);
    assert.match(badPhone.message, /can't be shared/);

    // Real-time delivery from traveller -> organiser
    const incomingOnOrg = new Promise((resolve) => sOrg.once('group:message', resolve));
    const clientMsgId = 'rt-idem-msg-001';
    const sendAck = await new Promise((r) => sTrav.emit('group:send', { departureId: depId, body: 'Packed crampons and thermals!', clientMessageId: clientMsgId }, r));
    assert.equal(sendAck.ok, true);
    assert.equal(sendAck.duplicate, false);

    const pushed = await incomingOnOrg;
    assert.equal(pushed.body, 'Packed crampons and thermals!');
    assert.equal(pushed.mine, false, 'Recipient must see mine=false without exposing other UIDs');

    // Duplicate retry with same clientMessageId does not duplicate DB document
    const dupAck = await new Promise((r) => sTrav.emit('group:send', { departureId: depId, body: 'Packed crampons and thermals!', clientMessageId: clientMsgId }, r));
    assert.equal(dupAck.ok, true);
    assert.equal(dupAck.duplicate, true);
    assert.equal(await GroupMessage.countDocuments({ departure: depId, clientMessageId: clientMsgId }), 1);

    // Duplicate identical spam without clientMessageId within 10s blocked
    const spamAck = await new Promise((r) => sTrav.emit('group:send', { departureId: depId, body: 'Packed crampons and thermals!' }, r));
    assert.equal(spamAck.ok, false);
    assert.match(spamAck.message, /wait a moment/i);

    // Reconnection offline catch-up: traveller disconnects while organiser posts REST/socket message, then rejoins with `since`
    const syncMarker = pushed.createdAt;
    sTrav.disconnect();
    const missedAck = await new Promise((r) => sOrg.emit('group:send', { departureId: depId, body: 'Basecamp briefing at 6 AM', kind: 'announcement' }, r));
    assert.equal(missedAck.ok, true);

    const sTravReconnected = await connectSocket(travClient.cookieHeader());
    try {
      const rejoin = await new Promise((r) => sTravReconnected.emit('group:join', { departureId: depId, since: syncMarker }, r));
      assert.equal(rejoin.ok, true);
      assert.ok(rejoin.missed.some((m) => m.body === 'Basecamp briefing at 6 AM' && m.kind === 'announcement'));

      // Live moderation broadcast when Admin hides a message
      const modPromise = new Promise((resolve) => sTravReconnected.once('group:message_moderated', resolve));
      const hideRes = await adminClient.post(`/api/admin/messages/${sendAck.message._id}/hide`, { reason: 'Moderation check' });
      assert.equal(hideRes.status, 200);
      const modEv = await modPromise;
      assert.equal(String(modEv.messageId), String(sendAck.message._id));
      assert.equal(modEv.hidden, true);

      // One-way SSE endpoint verifies membership and streams event
      const abortCtrl = new AbortController();
      const sseRes = await fetch(`${base}/api/groups/${depId}/events`, {
        headers: { cookie: travClient.cookieHeader() },
        signal: abortCtrl.signal,
      });
      assert.equal(sseRes.status, 200);
      assert.match(sseRes.headers.get('content-type'), /text\/event-stream/);
      abortCtrl.abort();

      // Cancelling confirmed booking revokes Socket.IO membership immediately
      const revokePromise = new Promise((resolve) => sTravReconnected.once('group:revoked', resolve));
      const cancelRes = await travClient.post(`/api/bookings/${bookingId}/cancel`, { reason: 'Unable to travel' });
      assert.equal(cancelRes.status, 200);
      const revEv = await revokePromise;
      assert.equal(revEv.departureId, depId);
    } finally {
      sTravReconnected.disconnect();
    }
  } finally {
    sOrg.disconnect();
    sTrav.disconnect();
  }
});
