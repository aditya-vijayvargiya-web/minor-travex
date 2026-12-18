const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const jwt = require('jsonwebtoken');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'travex-admin-rbac-'));
process.env.MONGODB_URI = '';
process.env.EMBEDDED_DB_PATH = tmp;
process.env.JWT_SECRET = 'test-secret-for-admin-rbac-32chars!!';
process.env.LOG_REQUESTS = 'false';
process.env.RATE_LIMIT = 'off';

const { connectDB, disconnectDB } = require('../src/config/db');
const app = require('../src/app');
const { User, Operator } = require('../src/models');

let server;
let baseUrl;

function signAccessToken(user) {
  return jwt.sign({ id: String(user._id), sub: String(user._id), tv: user.tokenVersion || 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });
}

async function reqJson(routePath, { method = 'GET', token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${routePath}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

test.before(async () => {
  await connectDB();
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      baseUrl = `http://127.0.0.1:${port}/api`;
      resolve();
    });
  });
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await disconnectDB();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('ADMIN has full user & provider management while USER and PROVIDER are blocked by RBAC', async () => {
  const admin = await User.create({
    name: 'Admin User',
    email: 'admin-rbac@travex.demo',
    passwordHash: 'Admin@TraveX123',
    role: 'admin',
  });
  const traveler = await User.create({
    name: 'Traveler One',
    email: 'traveler-rbac@travex.demo',
    passwordHash: 'Traveler@123',
    role: 'traveler',
  });
  const opUser = await User.create({
    name: 'Provider Owner',
    email: 'provider-rbac@travex.demo',
    passwordHash: 'Provider@123',
    role: 'operator',
  });
  const operator = await Operator.create({
    owner: opUser._id,
    businessName: 'Himalayan Trails Co',
    slug: 'himalayan-trails-co-rbac',
    organiserType: 'company',
    description: 'Guided mountain expeditions across Himachal and Uttarakhand with certified leads.',
    contactEmail: 'ops@himalayantrails.demo',
    contactPhone: '9876543210',
    location: 'Manali, Himachal Pradesh',
    status: 'pending',
  });

  const adminToken = signAccessToken(admin);
  const travelerToken = signAccessToken(traveler);
  const opToken = signAccessToken(opUser);

  // 1. RBAC blocks non-admin roles
  for (const tok of [travelerToken, opToken]) {
    const r1 = await reqJson(`/admin/users/${traveler._id}`, { token: tok });
    assert.equal(r1.status, 403);
    const r2 = await reqJson(`/admin/users/${traveler._id}`, { method: 'PUT', token: tok, body: { name: 'Hacked' } });
    assert.equal(r2.status, 403);
    const r3 = await reqJson(`/admin/operators/${operator._id}`, { token: tok });
    assert.equal(r3.status, 403);
    const r4 = await reqJson(`/admin/operators/${operator._id}/activate`, { method: 'POST', token: tok });
    assert.equal(r4.status, 403);
  }

  // 2. Admin can view user profile & dashboard
  const uDetail = await reqJson(`/admin/users/${traveler._id}`, { token: adminToken });
  assert.equal(uDetail.status, 200);
  assert.equal(uDetail.data.data.user.email, 'traveler-rbac@travex.demo');
  assert.ok('bookingsTotal' in uDetail.data.data.dashboard);

  // 3. Admin can edit user & toggle status
  const uEdit = await reqJson(`/admin/users/${traveler._id}`, {
    method: 'PUT',
    token: adminToken,
    body: { name: 'Traveler Updated', status: 'suspended', suspendedReason: 'Audit check' },
  });
  assert.equal(uEdit.status, 200);
  assert.equal(uEdit.data.data.name, 'Traveler Updated');
  assert.equal(uEdit.data.data.status, 'suspended');

  const uActivate = await reqJson(`/admin/users/${traveler._id}/activate`, { method: 'POST', token: adminToken });
  assert.equal(uActivate.status, 200);
  assert.equal(uActivate.data.data.status, 'active');

  // 4. Admin cannot suspend or demote self
  const selfDemote = await reqJson(`/admin/users/${admin._id}`, {
    method: 'PUT',
    token: adminToken,
    body: { role: 'traveler' },
  });
  assert.equal(selfDemote.status, 400);

  // 5. Admin can view provider profile & dashboard
  const opDetail = await reqJson(`/admin/operators/${operator._id}`, { token: adminToken });
  assert.equal(opDetail.status, 200);
  assert.equal(opDetail.data.data.operator.businessName, 'Himalayan Trails Co');
  assert.ok('packagesTotal' in opDetail.data.data.dashboard);

  // 6. Admin can edit, activate, and deactivate provider
  const opEdit = await reqJson(`/admin/operators/${operator._id}`, {
    method: 'PUT',
    token: adminToken,
    body: { businessName: 'Himalayan Trails Pro', location: 'Shimla, Himachal Pradesh' },
  });
  assert.equal(opEdit.status, 200);
  assert.equal(opEdit.data.data.businessName, 'Himalayan Trails Pro');

  const opAct = await reqJson(`/admin/operators/${operator._id}/activate`, { method: 'POST', token: adminToken });
  assert.equal(opAct.status, 200);
  assert.equal(opAct.data.data.status, 'approved');

  const opDeact = await reqJson(`/admin/operators/${operator._id}/deactivate`, {
    method: 'POST',
    token: adminToken,
    body: { note: 'Compliance review' },
  });
  assert.equal(opDeact.status, 200);
  assert.equal(opDeact.data.data.status, 'rejected');
});
