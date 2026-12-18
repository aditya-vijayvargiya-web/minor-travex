const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { io: ioClient } = require('socket.io-client');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-notif-test-'));
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = '';
process.env.EMBEDDED_DB_PATH = tmp;
process.env.JWT_SECRET = 'notif-test-secret-0123456789abcdef0123456789';
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');

const { connectDB, disconnectDB } = require('../src/config/db');
const { runFoundation } = require('../src/migrations/v0_1');
const app = require('../src/app');
const { attachRealtime, closeRealtime } = require('../src/realtime');
const { setEmailSender, flushPendingEmails, resetEmailDedupeState } = require('../src/services/email.service');
const { setSmsSender, resetSmsState } = require('../src/services/notifications/sms');
const { expireStaleBookings } = require('../src/services/bookings');
const { completeFinishedTrips } = require('../src/services/notifications/dispatcher');
const {
  User,
  Operator,
  TripPackage,
  TripDeparture,
  Booking,
  UserNotification,
  NotificationLog,
} = require('../src/models');

let server;
let base;

function makeClient() {
  const jar = new Map();
  let csrf = '';
  const updateCookies = (res) => {
    for (const raw of res.headers.getSetCookie?.() || []) {
      const pair = raw.split(';')[0];
      const eq = pair.indexOf('=');
      if (eq > 0) {
        const k = pair.slice(0, eq).trim();
        const v = pair.slice(eq + 1).trim();
        if (!v || /max-age=0/i.test(raw)) jar.delete(k);
        else jar.set(k, v);
      }
    }
    const hdr = res.headers.get('x-csrf-token');
    if (hdr) csrf = hdr;
  };
  const cookieHeader = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');

  async function call(method, url, body) {
    if (method !== 'GET' && !csrf) {
      const cr = await fetch(`${base}/api/auth/csrf`, { headers: cookieHeader() ? { cookie: cookieHeader() } : {} });
      updateCookies(cr);
    }
    const res = await fetch(`${base}${url}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(cookieHeader() ? { cookie: cookieHeader() } : {}),
        ...(method !== 'GET' && csrf ? { 'x-csrf-token': csrf } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    updateCookies(res);
    const json = await res.json().catch(() => null);
    return { status: res.status, body: json, data: json && json.data, cookieHeader };
  }

  return {
    get: (u) => call('GET', u),
    post: (u, b) => call('POST', u, b ?? {}),
    put: (u, b) => call('PUT', u, b ?? {}),
    cookieHeader,
  };
}

async function waitFor(fn, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, 25));
  }
  return fn();
}

before(async () => {
  await connectDB();
  await runFoundation();
  server = http.createServer(app);
  await attachRealtime(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    base = `http://127.0.0.1:${server.address().port}`;
    resolve();
  }));
});

afterEach(() => {
  setEmailSender(null);
  setSmsSender(null);
  resetEmailDedupeState();
  resetSmsState();
});

after(async () => {
  await closeRealtime().catch(() => {});
  if (server) {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
  await disconnectDB();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('Automated notifications cover login, booking, confirmation, trip updates, cancellation, completion, real-time push, verified contacts, and history without duplicates', async () => {
  const sentEmails = [];
  const sentSms = [];
  setEmailSender(async (msg) => {
    sentEmails.push(msg);
    return { ok: true, status: 'SENT', provider: 'smtp', messageId: `em-${sentEmails.length}` };
  });
  setSmsSender(async (msg) => {
    sentSms.push(msg);
    return { ok: true, status: 'SENT', provider: 'twilio', messageId: `sm-${sentSms.length}`, normalizedTo: msg.normalizedTo || msg.to };
  });

  // Create verified traveller + operator
  const travellerUser = await User.create({
    name: 'Aarav Kulkarni',
    email: 'aarav.k@realmail.org',
    phone: '+91 98100 11223',
    passwordHash: 'StrongPass#123',
    role: 'traveler',
    emailVerified: true,
    phoneVerified: true,
  });
  const unverifiedUser = await User.create({
    name: 'Neha Unverified',
    email: 'neha.unv@realmail.org',
    phone: '+91 98100 99887',
    passwordHash: 'StrongPass#123',
    role: 'traveler',
    emailVerified: false,
    phoneVerified: false,
  });
  const opUser = await User.create({
    name: 'Vikram Organiser',
    email: 'vikram.op@realmail.org',
    phone: '+91 98200 44556',
    passwordHash: 'StrongPass#123',
    role: 'operator',
    emailVerified: true,
    phoneVerified: true,
  });
  const op = await Operator.create({
    owner: opUser._id,
    businessName: 'Sahyadri Expeditions',
    slug: 'sahyadri-expeditions',
    status: 'approved',
    verifiedAt: new Date(),
    contactEmail: 'vikram.op@realmail.org',
    contactPhone: '+91 98200 44556',
  });
  const pkg = await TripPackage.create({
    operator: op._id,
    title: 'Ladakh Scenic Drive',
    slug: 'ladakh-scenic-drive',
    destination: 'Leh',
    region: 'Ladakh',
    startLocation: 'Delhi',
    pickupInfo: 'Majnu Ka Tilla Gate 2',
    durationDays: 6,
    durationNights: 5,
    basePrice: 18500,
    currency: 'INR',
    coverImage: 'https://upload.wikimedia.org/wikipedia/commons/thumb/1/12/Leh_Palace.jpg/800px-Leh_Palace.jpg',
    summary: 'Scenic road trip through Ladakh.',
    itinerary: [{ day: 1, title: 'Arrive Leh' }],
    inclusions: ['Stay', 'Transfers'],
    cancellationPolicy: 'Full refund 7 days prior',
    status: 'published',
    approvalStatus: 'approved',
  });
  const start = new Date(Date.now() + 10 * 86400000);
  const end = new Date(Date.now() + 15 * 86400000);
  const dep = await TripDeparture.create({
    package: pkg._id,
    operator: op._id,
    startDate: start,
    endDate: end,
    price: 18500,
    totalCapacity: 20,
    seatsAvailable: 20,
    pickupPoint: 'Majnu Ka Tilla Gate 2',
    reportingTime: '06:00 AM',
    driverName: 'Suresh Negi',
    driverPhone: '+91 94190 12345',
    vehicleModel: 'Tempo Traveller 12-Seater',
    vehicleNumber: 'DL01AB4321',
    status: 'open',
  });

  // 1. Login triggers email + SMS + notification history
  const travClient = makeClient();
  const loginRes = await travClient.post('/api/auth/login', {
    identifier: 'aarav.k@realmail.org',
    password: 'StrongPass#123',
  });
  assert.equal(loginRes.status, 200);
  await flushPendingEmails();
  assert.equal(sentEmails.filter((e) => e.to === 'aarav.k@realmail.org').length, 1);
  assert.equal(sentSms.filter((s) => s.to === '+91 98100 11223').length, 1);

  // Connect real-time Socket.IO client for verified traveller
  const realtimeEvents = [];
  const socket = ioClient(base, {
    path: '/socket.io',
    extraHeaders: { cookie: travClient.cookieHeader() },
    transports: ['websocket'],
    reconnection: false,
  });
  socket.on('notification:new', (evt) => realtimeEvents.push(evt));
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });

  const opClient = makeClient();
  assert.equal((await opClient.post('/api/auth/login', { identifier: 'vikram.op@realmail.org', password: 'StrongPass#123' })).status, 200);

  const unvClient = makeClient();
  assert.equal((await unvClient.post('/api/auth/login', { identifier: 'neha.unv@realmail.org', password: 'StrongPass#123' })).status, 200);
  await flushPendingEmails();

  // Reset counters after logins to cleanly verify booking/trip alerts
  const emailsAfterLogin = sentEmails.length;
  const smsAfterLogin = sentSms.length;

  // 2. Booking creation notifies verified user with all trip details (using authoritative verified user contact, NOT spoofed contact)
  const bookRes = await travClient.post('/api/bookings', {
    departureId: String(dep._id),
    seats: 2,
    contact: { name: 'Aarav', email: 'spoofed.unverified@realmail.org', phone: '+91 90000 00000' },
    travelers: [{ fullName: 'Aarav Kulkarni', age: 29 }, { fullName: 'Riya Kulkarni', age: 27 }],
  });
  assert.equal(bookRes.status, 201);
  const bookingId = bookRes.data._id;

  await waitFor(() => realtimeEvents.some((e) => e.notification?.eventType === 'booking_requested'));
  await flushPendingEmails();

  const reqEmails = sentEmails.slice(emailsAfterLogin);
  const reqSms = sentSms.slice(smsAfterLogin);
  assert.equal(reqEmails.length, 1);
  assert.equal(reqEmails[0].to, 'aarav.k@realmail.org', 'must use verified account email, not unverified booking form email');
  assert.match(reqEmails[0].text, /Ladakh Scenic Drive/);
  assert.match(reqEmails[0].text, /Suresh Negi/);
  assert.match(reqEmails[0].text, /DL01AB4321/);
  assert.equal(reqSms.length, 1);
  assert.equal(reqSms[0].to, '+91 98100 11223');

  // Unverified user booking skips external email & SMS but records in-app history
  const emailsBeforeUnv = sentEmails.length;
  const smsBeforeUnv = sentSms.length;
  const unvBook = await unvClient.post('/api/bookings', {
    departureId: String(dep._id),
    seats: 1,
    contact: { name: 'Neha', email: 'neha.unv@realmail.org', phone: '+91 98100 99887' },
    travelers: [{ fullName: 'Neha Unverified', age: 25 }],
  });
  assert.equal(unvBook.status, 201);
  await flushPendingEmails();
  assert.equal(sentEmails.length, emailsBeforeUnv, 'unverified email must not receive external booking email');
  assert.equal(sentSms.length, smsBeforeUnv, 'unverified phone must not receive external booking SMS');
  const unvNotif = await waitFor(() => UserNotification.findOne({ user: unverifiedUser._id, eventType: 'booking_requested' }).lean());
  assert.ok(unvNotif);
  assert.equal(unvNotif.channels.email.status, 'SKIPPED_UNVERIFIED');
  assert.equal(unvNotif.channels.sms.status, 'SKIPPED_UNVERIFIED');

  // 3. Organiser confirms booking -> sends booking_confirmed in real time
  const beforeConfirmEmails = sentEmails.length;
  const confRes = await opClient.post(`/api/operator/bookings/${bookingId}/confirm`, { note: 'Welcome aboard!' });
  assert.equal(confRes.status, 200);
  await waitFor(() => realtimeEvents.some((e) => e.notification?.eventType === 'booking_confirmed'));
  await flushPendingEmails();
  assert.equal(sentEmails.length - beforeConfirmEmails, 1);
  assert.match(sentEmails.at(-1).subject, /booking confirmed/i);

  // 4. Trip information changes (pickup, time, fare, driver, vehicle, status) -> notifies active booking holders immediately, no duplicate on identical re-save
  const beforeUpdEmails = sentEmails.length;
  const beforeUpdSms = sentSms.length;
  const updRes = await opClient.put(`/api/operator/departures/${dep._id}`, {
    pickupPoint: 'Kashmiri Gate ISBT Bay 4',
    reportingTime: '05:30 AM',
    price: 19900,
    driverName: 'Manoj Thakur',
    driverPhone: '+91 94190 99999',
    vehicleModel: 'Force Urbania 16-Seater',
    vehicleNumber: 'DL02XY9988',
    status: 'closed',
  });
  assert.equal(updRes.status, 200);
  await waitFor(() => realtimeEvents.some((e) => e.notification?.eventType === 'trip_updated'));
  await flushPendingEmails();

  assert.equal(sentEmails.length - beforeUpdEmails, 1);
  assert.equal(sentSms.length - beforeUpdSms, 1);
  assert.match(sentEmails.at(-1).text, /Kashmiri Gate ISBT Bay 4/);
  assert.match(sentEmails.at(-1).text, /Manoj Thakur/);
  assert.match(sentEmails.at(-1).text, /DL02XY9988/);

  // Re-submitting identical departure data triggers ZERO duplicate notifications
  const afterUpdEmails = sentEmails.length;
  const noOpUpd = await opClient.put(`/api/operator/departures/${dep._id}`, {
    pickupPoint: 'Kashmiri Gate ISBT Bay 4',
    reportingTime: '05:30 AM',
    price: 19900,
    driverName: 'Manoj Thakur',
    driverPhone: '+91 94190 99999',
    vehicleModel: 'Force Urbania 16-Seater',
    vehicleNumber: 'DL02XY9988',
    status: 'closed',
  });
  assert.equal(noOpUpd.status, 200);
  await flushPendingEmails();
  assert.equal(sentEmails.length, afterUpdEmails);

  // Package destination change also notifies active booking holders
  const beforePkgEmails = sentEmails.length;
  const pkgUpd = await opClient.put(`/api/operator/packages/${pkg._id}`, {
    destination: 'Leh & Nubra Valley',
  });
  assert.equal(pkgUpd.status, 200);
  await waitFor(() => realtimeEvents.filter((e) => e.notification?.eventType === 'trip_updated').length >= 2);
  await flushPendingEmails();
  assert.equal(sentEmails.length - beforePkgEmails, 1);
  assert.match(sentEmails.at(-1).text, /Leh & Nubra Valley/);

  // 5. Trip completion (manual + automatic sweep) sends trip_completed exactly once
  const beforeCompEmails = sentEmails.length;
  const compRes = await opClient.post(`/api/operator/departures/${dep._id}/complete`, {});
  assert.equal(compRes.status, 200);
  await waitFor(() => realtimeEvents.some((e) => e.notification?.eventType === 'trip_completed'));
  await flushPendingEmails();
  assert.equal(sentEmails.length - beforeCompEmails, 1);
  assert.match(sentEmails.at(-1).subject, /trip completed/i);

  // Simulate departure endDate in the past & run automatic sweep -> no duplicate notification!
  await TripDeparture.updateOne({ _id: dep._id }, { $set: { endDate: new Date(Date.now() - 3600000) } });
  const beforeSweepEmails = sentEmails.length;
  await completeFinishedTrips();
  await flushPendingEmails();
  assert.equal(sentEmails.length, beforeSweepEmails);

  // 6. Booking cancellation & expiry notify traveller accurately
  const dep2 = await TripDeparture.create({
    package: pkg._id,
    operator: op._id,
    startDate: new Date(Date.now() + 20 * 86400000),
    endDate: new Date(Date.now() + 24 * 86400000),
    price: 18500,
    totalCapacity: 10,
    seatsAvailable: 10,
    status: 'open',
  });
  const book2 = await travClient.post('/api/bookings', {
    departureId: String(dep2._id),
    seats: 1,
    contact: { name: 'Aarav', email: 'aarav.k@realmail.org', phone: '+91 98100 11223' },
    travelers: [{ fullName: 'Aarav Kulkarni', age: 29 }],
  });
  assert.equal(book2.status, 201);
  await flushPendingEmails();
  const beforeCancelEmails = sentEmails.length;
  const cancelRes = await travClient.post(`/api/bookings/${book2.data._id}/cancel`, { reason: 'Schedule changed' });
  assert.equal(cancelRes.status, 200);
  await waitFor(() => realtimeEvents.some((e) => e.notification?.eventType === 'booking_cancelled'));
  await flushPendingEmails();
  assert.equal(sentEmails.length - beforeCancelEmails, 1);
  assert.match(sentEmails.at(-1).subject, /booking cancelled/i);

  // Stale booking expiry triggers booking_expired
  const book3 = await travClient.post('/api/bookings', {
    departureId: String(dep2._id),
    seats: 1,
    contact: { name: 'Aarav', email: 'aarav.k@realmail.org', phone: '+91 98100 11223' },
    travelers: [{ fullName: 'Aarav Kulkarni', age: 29 }],
  });
  assert.equal(book3.status, 201);
  await flushPendingEmails();
  await Booking.updateOne({ _id: book3.data._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  const beforeExpEmails = sentEmails.length;
  const expCount = await expireStaleBookings({ bookingId: book3.data._id });
  assert.equal(expCount, 1);
  await waitFor(() => realtimeEvents.some((e) => e.notification?.eventType === 'booking_expired'));
  await flushPendingEmails();
  assert.equal(sentEmails.length - beforeExpEmails, 1);
  assert.match(sentEmails.at(-1).subject, /hold expired/i);

  // 7. Notification history API returns full chronological per-user alerts + unread count + mark-read
  const histRes = await travClient.get('/api/notifications?limit=20');
  assert.equal(histRes.status, 200);
  assert.ok(histRes.data.items.length >= 7);
  assert.ok(histRes.data.unreadCount >= 7);
  assert.equal(histRes.data.contacts.emailVerified, true);
  assert.equal(histRes.data.contacts.phoneVerified, true);

  const firstId = histRes.data.items[0]._id;
  const markOneRes = await travClient.post(`/api/notifications/${firstId}/read`, {});
  assert.equal(markOneRes.status, 200);
  assert.equal(markOneRes.data.unreadCount, histRes.data.unreadCount - 1);

  const markAllRes = await travClient.post('/api/notifications/read-all', {});
  assert.equal(markAllRes.status, 200);
  assert.equal(markAllRes.data.unreadCount, 0);

  // NotificationLog recorded both email and sms deliveries for Aarav
  const logCount = await NotificationLog.countDocuments({ user: travellerUser._id });
  assert.ok(logCount >= 14);

  socket.disconnect();
});
