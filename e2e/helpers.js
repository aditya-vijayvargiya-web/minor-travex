// Shared helpers for TraveX end-to-end tests.
const DEMO_ORGANIZER_PASSWORD = process.env.DEMO_ORGANIZER_PASSWORD || 'Organizer@TraveX';
const DEMO_USER_PASSWORD = process.env.DEMO_USER_PASSWORD || 'User@Demo';
const E2E_ADMIN_PASSWORD = process.env.ADMIN_BOOTSTRAP_PASSWORD || 'TraveXAdmin#E2E2026!';

const accounts = {
  traveller: 'user@travex.demo',
  operator: 'organizer@travex.demo', // TraveX Demo Organizer
  admin: 'admin@travex.test', // E2E-only bootstrap admin from e2e/start-app.js
};

function defaultPasswordFor(email) {
  if (email === accounts.operator) return DEMO_ORGANIZER_PASSWORD;
  if (email === accounts.admin) return E2E_ADMIN_PASSWORD;
  return DEMO_USER_PASSWORD;
}

// The main pages the quality and accessibility sweeps visit. Shared so both specs
// stay in step: PUBLIC needs no sign-in, TRAVELLER needs the traveller account and
// ORGANISER needs the operator account (see apiLogin below).
const PUBLIC = ['/', '/about', '/india', '/cities', '/places/jaipur', '/trips', '/trips/rishikesh-adventure-weekend', '/decide', '/compare?trips=rishikesh-adventure-weekend,nainital-lakes-weekend', '/partners', '/login'];
const TRAVELLER = ['/me/trips'];
const ORGANISER = ['/operator', '/operator/packages', '/operator/bookings', '/operator/insights', '/operator/studio'];

async function csrfHeaders(request) {
  const res = await request.get('/api/auth/csrf');
  if (!res.ok()) return {};
  const body = await res.json().catch(() => null);
  const token = body?.data?.csrfToken || res.headers()['x-csrf-token'] || '';
  return token ? { 'x-csrf-token': token } : {};
}

// Signs in through the API; cookies are shared with the page's browser context.
async function apiLogin(request, email, password = defaultPasswordFor(email)) {
  const res = await request.post('/api/auth/login', {
    headers: await csrfHeaders(request),
    data: { email, password },
  });
  if (!res.ok()) throw new Error(`login failed for ${email}: ${res.status()}`);
  return (await res.json()).data;
}

// Waits for the sign-in response, so a navigation straight afterwards can't cancel the request.
async function uiLogin(page, email, password = defaultPasswordFor(email)) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/auth/login') && r.request().method() === 'POST'),
    page.locator('main form button[type=submit]').click(),
  ]);
}

// Page has no horizontal overflow (allows 1px rounding).
async function horizontalOverflow(page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

module.exports = {
  DEMO_ORGANIZER_PASSWORD,
  DEMO_USER_PASSWORD,
  E2E_ADMIN_PASSWORD,
  accounts,
  PUBLIC,
  TRAVELLER,
  ORGANISER,
  apiLogin,
  csrfHeaders,
  uiLogin,
  horizontalOverflow,
};
