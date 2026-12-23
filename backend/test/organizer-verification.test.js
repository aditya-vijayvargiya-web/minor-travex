const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-org-verify-test-'));
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = '';
process.env.EMBEDDED_DB_PATH = tmp;
process.env.JWT_SECRET = 'test-org-verification-jwt-secret-32chars!';
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');
process.env.LOG_REQUESTS = 'false';
process.env.RATE_LIMIT = 'off';
process.env.OTP_REQUESTS_PER_15_MIN = '100';
for (const k of ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'AI_PROVIDER', 'BREVO_API_KEY']) {
  delete process.env[k];
}

const { connectDB, disconnectDB } = require('../src/config/db');
const { runFoundation } = require('../src/migrations/v0_1');
const { AuditLog, OrganizerVerificationRequest, User } = require('../src/models');
const { resetEmailDedupeState, setEmailSender } = require('../src/services/brevo');
const app = require('../src/app');

let server;
let base;
const sentEmails = [];

// Valid 1x1 PNG buffer for image upload verification tests
const SAMPLE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);
const SAMPLE_PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n', 'ascii');

function makeClient() {
  const cookies = new Map();
  let csrf = '';

  const request = async (method, url, body, { multipart = false, raw = false } = {}) => {
    const headers = {};
    const cookieStr = [...cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    if (cookieStr) headers.cookie = cookieStr;
    if (method !== 'GET' && csrf) headers['x-csrf-token'] = csrf;

    let payload;
    if (body !== undefined) {
      if (multipart) {
        payload = body;
      } else {
        headers['content-type'] = 'application/json';
        payload = JSON.stringify(body);
      }
    }

    const res = await fetch(`${base}${url}`, { method, headers, body: payload });
    for (const rawCookie of res.headers.getSetCookie?.() || []) {
      const [pair] = rawCookie.split(';');
      const idx = pair.indexOf('=');
      if (idx > 0) cookies.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
    }
    const nextCsrf = res.headers.get('x-csrf-token');
    if (nextCsrf) csrf = nextCsrf;

    if (raw) {
      const buf = Buffer.from(await res.arrayBuffer());
      return { status: res.status, headers: res.headers, buffer: buf };
    }
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, headers: res.headers, body: json, data: json && json.data, text };
  };

  return {
    get: (u, opts) => request('GET', u, undefined, opts),
    post: (u, b, opts) => request('POST', u, b ?? {}, opts),
    put: (u, b, opts) => request('PUT', u, b ?? {}, opts),
    del: (u) => request('DELETE', u),
    login: (identifier, password) => request('POST', '/api/auth/login', { identifier, password }),
    cookies,
  };
}

function extractApprovalToken(activationUrl) {
  const parsed = new URL(activationUrl);
  return parsed.searchParams.get('approvalToken');
}

before(async () => {
  await connectDB();
  await runFoundation();
  setEmailSender(async (msg) => {
    sentEmails.push(msg);
    return { ok: true, status: 'SENT', provider: 'brevo', messageId: `mock-id-${sentEmails.length}` };
  });
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      base = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});

afterEach(() => {
  sentEmails.length = 0;
  resetEmailDedupeState();
});

after(async () => {
  setEmailSender(null);
  await new Promise((resolve) => server.close(resolve));
  await disconnectDB();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('organizer registration blocks direct API bypasses before admin approval', async () => {
  const c = makeClient();

  const regRes = await c.post('/api/auth/register', {
    name: 'Unapproved Organizer',
    email: 'bypass-direct@realmail.org',
    password: 'StrongPass#123',
    role: 'operator',
  });
  assert.equal(regRes.status, 403);
  assert.equal(regRes.body?.code || regRes.body?.details?.code, 'ORGANIZER_VERIFICATION_REQUIRED');

  const otpRes = await c.post('/api/auth/register/request-otp', {
    name: 'Unapproved Organizer',
    email: 'bypass-otp@realmail.org',
    password: 'StrongPass#123',
    role: 'operator',
  });
  assert.equal(otpRes.status, 403);
  assert.equal(otpRes.body?.code || otpRes.body?.details?.code, 'ORGANIZER_VERIFICATION_REQUIRED');

  assert.equal(await User.findOne({ email: 'bypass-direct@realmail.org' }), null);
  assert.equal(await User.findOne({ email: 'bypass-otp@realmail.org' }), null);

  // Regular traveler signup must remain functional.
  const travRes = await c.post('/api/auth/register', {
    name: 'Traveler Preserved',
    email: 'traveler-preserved@realmail.org',
    password: 'StrongPass#123',
    role: 'traveler',
  });
  assert.equal(travRes.status, 201);
  assert.equal(travRes.data?.role, 'traveler');
});

test('pending and rejected organizer users are blocked from login and organizer APIs even with a valid JWT', async () => {
  const pendingUser = await User.create({
    name: 'Pending Org User',
    email: 'pending-user@realmail.org',
    passwordHash: 'StrongPass#123',
    role: 'operator',
    organizerApprovalStatus: 'pending',
    emailVerified: true,
  });
  const rejectedUser = await User.create({
    name: 'Rejected Org User',
    email: 'rejected-user@realmail.org',
    passwordHash: 'StrongPass#123',
    role: 'operator',
    organizerApprovalStatus: 'rejected',
    organizerRejectionReason: 'Incomplete license ID',
    emailVerified: true,
  });

  const c = makeClient();
  const pendingLogin = await c.login('pending-user@realmail.org', 'StrongPass#123');
  assert.equal(pendingLogin.status, 403);
  assert.equal(pendingLogin.body?.code, 'ORGANIZER_NOT_APPROVED');

  const rejectedLogin = await c.login('rejected-user@realmail.org', 'StrongPass#123');
  assert.equal(rejectedLogin.status, 403);
  assert.equal(rejectedLogin.body?.code, 'ORGANIZER_NOT_APPROVED');
  assert.match(rejectedLogin.body?.message || '', /Incomplete license ID/);

  for (const userDoc of [pendingUser, rejectedUser]) {
    const token = jwt.sign(
      { id: String(userDoc._id), sub: String(userDoc._id), tv: userDoc.tokenVersion || 0 },
      process.env.JWT_SECRET,
      { expiresIn: '1h' },
    );
    const profRes = await fetch(`${base}/api/operator/profile`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(profRes.status, 403);

    const pkgRes = await fetch(`${base}/api/operator/packages`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(pkgRes.status, 403);
  }
});

test('full end-to-end organizer verification lifecycle: request upload, RBAC, rejection + resubmission, approval token, completion, single-use & revocation', async () => {
  await User.create({
    name: 'Verification Admin',
    email: 'verify-admin@travex.demo',
    passwordHash: 'AdminPass#1234',
    role: 'admin',
    emailVerified: true,
  });
  await User.create({
    name: 'Regular Traveler',
    email: 'verify-traveler@realmail.org',
    passwordHash: 'TravelerPass#123',
    role: 'traveler',
    emailVerified: true,
  });
  await User.create({
    name: 'Existing Operator',
    email: 'existing-approved-org@realmail.org',
    passwordHash: 'OperatorPass#123',
    role: 'operator',
    organizerApprovalStatus: 'approved',
    emailVerified: true,
  });

  const applicantEmail = 'sahyadri.lead@realmail.org';

  // 1. Submit verification request with PDF + PNG supporting documents.
  const fd = new FormData();
  fd.append('fullName', 'Rohan Deshmukh');
  fd.append('email', applicantEmail);
  fd.append('phone', '+91 98220 11223');
  fd.append('organizationName', 'Sahyadri Ridge Expeditions');
  fd.append('organizerRole', 'community');
  fd.append('idProofType', 'club_letter');
  fd.append('idProofNumber', 'CLUB-PUN-2026-88');
  fd.append('documentUrl', 'https://example.org/sahyadri-charter');
  fd.append('notes', 'Weekly Sahyadri heritage and monsoon treks.');
  fd.append('documents', new Blob([SAMPLE_PDF], { type: 'application/pdf' }), 'club-charter.pdf');
  fd.append('documents', new Blob([SAMPLE_PNG], { type: 'image/png' }), 'leader-id.png');

  const guest = makeClient();
  const submitRes = await guest.post('/api/auth/organizer-verification/request', fd, { multipart: true });
  assert.equal(submitRes.status, 201, JSON.stringify(submitRes.body));
  assert.equal(submitRes.data?.status, 'pending');
  assert.equal(submitRes.data?.statusLabel, 'Pending Approval');
  assert.equal(submitRes.data?.documentsCount, 2);

  // No account created before admin approval.
  assert.equal(await User.findOne({ email: applicantEmail }), null);
  assert.ok(sentEmails.some((m) => m.to === applicantEmail && /pending/i.test(m.subject + m.text)));

  const firstReqId = submitRes.data.requestId;
  const firstDoc = await OrganizerVerificationRequest.findById(firstReqId).lean();
  assert.equal(firstDoc.supportingDocuments.length, 2);

  // Sensitive organizer proofs must never be publicly readable via /uploads/:name.
  const publicDocRes = await guest.get(`/uploads/${firstDoc.supportingDocuments[0].storageKey}`, { raw: true });
  assert.equal(publicDocRes.status, 404);

  // Duplicate active request and already-registered email submissions must fail with 409.
  const dupRes = await guest.post('/api/auth/organizer-verification/request', {
    fullName: 'Rohan Deshmukh',
    email: applicantEmail,
    phone: '+91 98220 11223',
    organizationName: 'Sahyadri Ridge Expeditions',
    organizerRole: 'community',
  });
  assert.equal(dupRes.status, 409);
  assert.equal(dupRes.body?.code || dupRes.body?.details?.code, 'DUPLICATE_REQUEST');

  const existingEmailReq = await guest.post('/api/auth/organizer-verification/request', {
    fullName: 'Duplicate User',
    email: 'verify-traveler@realmail.org',
    phone: '+91 98220 44556',
    organizationName: 'Dup Club',
    organizerRole: 'independent',
  });
  assert.equal(existingEmailReq.status, 409);
  assert.equal(existingEmailReq.body?.code || existingEmailReq.body?.details?.code, 'EMAIL_EXISTS');

  // Public status check reports Pending Approval.
  const statusRes1 = await guest.get(`/api/auth/organizer-verification/status?email=${encodeURIComponent(applicantEmail)}`);
  assert.equal(statusRes1.status, 200);
  assert.equal(statusRes1.data?.status, 'pending');
  assert.equal(statusRes1.data?.statusLabel, 'Pending Approval');
  assert.equal(statusRes1.data?.canCompleteAccount, false);

  // Non-admins blocked from admin verification routes.
  assert.equal((await makeClient().get('/api/admin/organizer-requests')).status, 401);

  const travelerClient = makeClient();
  assert.equal((await travelerClient.login('verify-traveler@realmail.org', 'TravelerPass#123')).status, 200);
  assert.equal((await travelerClient.get('/api/admin/organizer-requests')).status, 403);

  const operatorClient = makeClient();
  assert.equal((await operatorClient.login('existing-approved-org@realmail.org', 'OperatorPass#123')).status, 200);
  assert.equal((await operatorClient.get('/api/admin/organizer-requests')).status, 403);

  // Admin reviews list, stats, detail, and streams uploaded PDF & PNG documents.
  const adminClient = makeClient();
  assert.equal((await adminClient.login('verify-admin@travex.demo', 'AdminPass#1234')).status, 200);

  const statsRes = await adminClient.get('/api/admin/stats');
  assert.equal(statsRes.status, 200);
  assert.ok(statsRes.data?.orgRequestsPending >= 1);

  const pendingList = await adminClient.get('/api/admin/organizer-requests?status=pending');
  assert.equal(pendingList.status, 200);
  assert.ok(pendingList.data?.items?.some((r) => String(r._id) === firstReqId));

  const pdfStream = await adminClient.get(`/api/admin/organizer-requests/${firstReqId}/documents/0`, { raw: true });
  assert.equal(pdfStream.status, 200);
  assert.match(pdfStream.headers.get('content-type') || '', /application\/pdf/);

  const imgStream = await adminClient.get(`/api/admin/organizer-requests/${firstReqId}/documents/1`, { raw: true });
  assert.equal(imgStream.status, 200);
  assert.match(imgStream.headers.get('content-type') || '', /^image\//);

  // Admin rejection requires >=3 char reason, sends email with reason, and logs audit trail.
  const badReject = await adminClient.post(`/api/admin/organizer-requests/${firstReqId}/reject`, { reason: 'no' });
  assert.equal(badReject.status, 400);

  sentEmails.length = 0;
  const rejectReason = 'Club authorization letter missing official registrar stamp.';
  const rejectRes = await adminClient.post(`/api/admin/organizer-requests/${firstReqId}/reject`, { reason: rejectReason });
  assert.equal(rejectRes.status, 200);
  assert.equal(rejectRes.data?.request?.status, 'rejected');
  assert.equal(rejectRes.data?.request?.rejectionReason, rejectReason);
  assert.ok(sentEmails.some((m) => m.to === applicantEmail && m.text.includes(rejectReason)));

  const statusRejected = await guest.get(`/api/auth/organizer-verification/status?email=${encodeURIComponent(applicantEmail)}`);
  assert.equal(statusRejected.data?.status, 'rejected');
  assert.equal(statusRejected.data?.rejectionReason, rejectReason);

  // Rejected applicant cannot register directly without new approval.
  const bypassRejectedReg = await guest.post('/api/auth/register', {
    name: 'Rohan Deshmukh',
    email: applicantEmail,
    password: 'StrongPass#123',
    role: 'operator',
  });
  assert.equal(bypassRejectedReg.status, 403);

  // 2. Rejected applicant submits a new verification request cleanly (old rejected record retained for audit).
  const resubmitRes = await guest.post('/api/auth/organizer-verification/request', {
    fullName: 'Rohan Deshmukh',
    email: applicantEmail,
    phone: '+91 98220 11223',
    organizationName: 'Sahyadri Ridge Expeditions',
    organizerRole: 'community',
    idProofType: 'club_letter',
    idProofNumber: 'CLUB-PUN-2026-88-STAMPED',
    notes: 'Re-uploaded stamped club charter letter.',
  });
  assert.equal(resubmitRes.status, 201);
  const secondReqId = resubmitRes.data.requestId;
  assert.notEqual(secondReqId, firstReqId);
  assert.equal(await OrganizerVerificationRequest.countDocuments({ email: applicantEmail }), 2);

  // 3. Admin approves the resubmitted request -> generates hashed expiring token & sends approval email.
  sentEmails.length = 0;
  const approveRes = await adminClient.post(`/api/admin/organizer-requests/${secondReqId}/approve`, {
    note: 'Verified stamped club registration.',
  });
  assert.equal(approveRes.status, 200, JSON.stringify(approveRes.body));
  assert.equal(approveRes.data?.request?.status, 'approved');
  assert.ok(approveRes.data?.activationUrl);

  const approvalToken = extractApprovalToken(approveRes.data.activationUrl);
  assert.ok(approvalToken && approvalToken.length >= 24);
  assert.ok(sentEmails.some((m) => m.to === applicantEmail && m.text.includes(approvalToken)));

  const approvedDoc = await OrganizerVerificationRequest.findById(secondReqId).select('+approvalTokenHash').lean();
  assert.ok(approvedDoc.approvalTokenHash);
  assert.notEqual(approvedDoc.approvalTokenHash, approvalToken);

  // Wrong token or mismatched email validation must fail.
  assert.equal((await guest.post('/api/auth/organizer-verification/validate-token', {
    token: 'invalid-token-value-000',
    email: applicantEmail,
  })).status, 403);
  assert.equal((await guest.post('/api/auth/organizer-verification/validate-token', {
    token: approvalToken,
    email: 'other-user@realmail.org',
  })).status, 403);

  // Valid token check passes.
  const valRes = await guest.post('/api/auth/organizer-verification/validate-token', {
    token: approvalToken,
    email: applicantEmail,
  });
  assert.equal(valRes.status, 200);
  assert.equal(valRes.data?.valid, true);
  assert.equal(valRes.data?.email, applicantEmail);

  // 4. Complete account creation using approved email + expiring token.
  const completeClient = makeClient();
  const completeRes = await completeClient.post('/api/auth/organizer-verification/complete', {
    token: approvalToken,
    email: applicantEmail,
    name: 'Rohan Deshmukh',
    username: 'sahyadri_rohan',
    phone: '+91 98220 11223',
    password: 'StrongOrgPass#2026',
  });
  assert.equal(completeRes.status, 201, JSON.stringify(completeRes.body));
  assert.equal(completeRes.data?.user?.role, 'operator');
  assert.equal(completeRes.data?.user?.organizerApprovalStatus, 'approved');
  assert.equal(completeRes.data?.user?.emailVerified, true);

  // Approved organizer can access organizer dashboard APIs immediately.
  const opProf = await completeClient.get('/api/operator/profile');
  assert.equal(opProf.status, 200);

  // Token is single-use: replaying it must fail cleanly.
  const replayRes = await guest.post('/api/auth/organizer-verification/complete', {
    token: approvalToken,
    email: applicantEmail,
    password: 'AnotherStrongPass#123',
  });
  assert.ok([403, 409].includes(replayRes.status));

  // Admin rejecting an already-created organizer immediately revokes sessions & blocks operator APIs + login.
  const revokeRes = await adminClient.post(`/api/admin/organizer-requests/${secondReqId}/reject`, {
    reason: 'Post-approval compliance violation detected during review.',
  });
  assert.equal(revokeRes.status, 200);

  const revokedProfileAccess = await completeClient.get('/api/operator/profile');
  assert.equal(revokedProfileAccess.status, 401);

  const revokedLogin = await makeClient().login(applicantEmail, 'StrongOrgPass#2026');
  assert.equal(revokedLogin.status, 403);
  assert.equal(revokedLogin.body?.code, 'ORGANIZER_NOT_APPROVED');

  // Verify audit logs persisted across submit, approve, reject, and complete.
  const audits = await AuditLog.find({ targetId: approvedDoc._id }).lean();
  assert.ok(audits.length >= 2);
});

test('expired approval token cannot complete account creation', async () => {
  await OrganizerVerificationRequest.create({
    fullName: 'Expired Applicant',
    email: 'expired-org@realmail.org',
    phone: '+91 98111 00099',
    organizationName: 'Timed Out Treks',
    organizerRole: 'independent',
    status: 'approved',
    submittedAt: new Date(Date.now() - 10 * 3600 * 1000),
    approvedAt: new Date(Date.now() - 10 * 3600 * 1000),
    reviewedAt: new Date(Date.now() - 10 * 3600 * 1000),
    approvalTokenHash: '0'.repeat(64),
    approvalTokenExpiresAt: new Date(Date.now() - 60 * 1000),
  });

  const c = makeClient();
  const statusRes = await c.get('/api/auth/organizer-verification/status?email=expired-org%40realmail.org');
  assert.equal(statusRes.status, 200);
  assert.equal(statusRes.data?.tokenExpired, true);
  assert.equal(statusRes.data?.canCompleteAccount, false);

  const validateRes = await c.post('/api/auth/organizer-verification/validate-token', {
    token: 'any-raw-token',
    email: 'expired-org@realmail.org',
  });
  assert.equal(validateRes.status, 403);
});
