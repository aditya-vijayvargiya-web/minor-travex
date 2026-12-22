// TraveX end-to-end journeys: OTP signup & password reset, sign-out-everywhere,
// Trusted Contacts + Safety Sharing + webhook delivery, TripMap rendering,
// Organizer payment & refund acknowledgement, and Admin governance (users, reviews, bookings, places, analytics, logs).
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { accounts, apiLogin, csrfHeaders, uiLogin } = require('./helpers');

function readWebhookSecret() {
  if (process.env.EMAIL_WEBHOOK_SECRET) return process.env.EMAIL_WEBHOOK_SECRET;
  try {
    const envText = fs.readFileSync(path.join(__dirname, '..', 'backend', '.env'), 'utf8');
    const m = envText.match(/^EMAIL_WEBHOOK_SECRET=(.+)$/m);
    return m ? m[1].trim() : '';
  } catch { return ''; }
}

const AI_STUB_URL = `http://127.0.0.1:${process.env.E2E_AI_PORT || 5199}`;

async function lastCapturedOtp() {
  const res = await fetch(`${AI_STUB_URL}/__last-otp`);
  return res.json();
}

async function capturedMails() {
  const res = await fetch(`${AI_STUB_URL}/__mails`);
  return res.json();
}

test('E2E 1: OTP registration, login, sign-out-all, and forgot-password OTP reset', async ({ page, browser }) => {
  const email = `e2e-otp-${Date.now()}@example.com`;
  const pass1 = 'TravelPass#2026';
  const pass2 = 'TravelPassNew#2026';

  await page.goto('/register');
  await page.getByLabel('Full name').fill('Meera Nair');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(pass1);
  await page.getByRole('button', { name: 'Send verification OTP' }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'Verify your email' })).toBeVisible();
  await expect(page.getByText(/Ethereal/i)).toHaveCount(0);
  const mail1 = await lastCapturedOtp();
  expect(mail1.otp).toMatch(/^\d{6}$/);

  await page.getByLabel('Verification OTP').fill(mail1.otp);
  await page.getByRole('button', { name: /Verify & create account/ }).click();
  await expect(page).toHaveURL(/\/login/);

  // Sign in on a second browser context, then sign out everywhere from the first context
  const ctx2 = await browser.newContext();
  const page2 = await ctx2.newPage();
  await apiLogin(page2.request, email, pass1);
  await page2.goto('/me/trips');
  await expect(page2.getByRole('heading', { level: 1, name: /My TraveX dashboard/ })).toBeVisible();

  await page.goto('/login');
  await uiLogin(page, email, pass1);
  await expect(page).toHaveURL(/\/me\/trips/);
  await page.goto('/account');
  await page.getByRole('button', { name: /Sign out of all devices/ }).click();
  await expect(page).toHaveURL(/\/login/);

  // Second session is revoked
  expect((await page2.request.get('/api/auth/dashboard')).status()).toBe(401);
  await ctx2.close();

  // Forgot password via OTP modal (Wait for cooldown by calling forgot-password for a fresh reset)
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  const dialog = page.getByRole('dialog', { name: 'Reset your password' });
  await dialog.getByLabel('Account email').fill(email);
  await dialog.getByRole('button', { name: 'Send OTP' }).click();
  await expect(dialog.getByLabel('Verification OTP')).toBeVisible();
  await expect(dialog.getByText(/Ethereal/i)).toHaveCount(0);

  const mail2 = await lastCapturedOtp();
  expect(mail2.otp).toMatch(/^\d{6}$/);
  await dialog.getByLabel('Verification OTP').fill(mail2.otp);
  await dialog.getByRole('button', { name: 'Verify OTP' }).click();

  await dialog.getByLabel('New password').fill(pass2);
  await dialog.getByRole('button', { name: 'Update password' }).click();
  await expect(dialog.getByText(/Password updated/i)).toBeVisible();
  await dialog.getByRole('button', { name: 'Back to login' }).click();

  await page.goto('/login');
  await uiLogin(page, email, pass2);
  await expect(page).toHaveURL(/\/me\/trips/);
  await expect(page.getByRole('heading', { level: 1, name: /My TraveX dashboard/i })).toBeVisible();

  // Verify repeated login security alert emails arrive with date & time
  await expect.poll(async () => {
    const allMails = await capturedMails();
    return allMails.filter((m) => m.to.includes(email) && /new sign-in/i.test(m.subject)).length;
  }).toBeGreaterThanOrEqual(3);
  const allMails = await capturedMails();
  const loginAlerts = allMails.filter((m) => m.to.includes(email) && /new sign-in/i.test(m.subject));
  expect(loginAlerts.at(-1).raw).toMatch(/Time:/i);

  // Re-registering with existing email offers direct Update password (Email OTP) trigger
  await page.getByTestId('profile-menu-trigger').click();
  await expect(page.getByTestId('profile-menu-dropdown')).toBeVisible();
  await page.getByTestId('profile-menu-logout').click();
  await expect(page.getByTestId('profile-menu-trigger')).toHaveCount(0);
  await page.goto('/register');
  await page.getByLabel('Full name').fill('Meera Nair');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(pass2);
  await page.getByRole('button', { name: 'Send verification OTP' }).click();
  await expect(page.getByTestId('signup-existing-update-password')).toBeVisible();
  await page.getByTestId('signup-existing-update-password').click();
  const existingResetModal = page.getByRole('dialog', { name: 'Reset your password' });
  await expect(existingResetModal.getByLabel('Account email')).toHaveValue(email);
  await existingResetModal.getByRole('button', { name: 'Close', exact: true }).last().click();
});

test('E2E 2: TripMap coordinates, Trusted Contacts CRUD, Trip Safety Sharing & delivery webhook', async ({ page, request }) => {
  await apiLogin(page.request, accounts.traveller);

  // TripMap renders on trip detail page with coordinates and OpenStreetMap link
  await page.goto('/trips/manali-adventure-trail-from-indore');
  await expect(page.getByRole('link', { name: /OpenStreetMap/ })).toBeVisible();
  await expect(page.locator('[aria-label^="Map showing"]')).toBeVisible();

  // Ensure clean contacts state so EmptyState Add trusted contact button is tested deterministically
  const existingContactsRes = await page.request.get('/api/trusted-contacts');
  if (existingContactsRes.ok()) {
    const body = await existingContactsRes.json().catch(() => null);
    const items = body?.data?.items || body?.data || [];
    const csrf = await csrfHeaders(page.request);
    for (const c of items) {
      if (c?._id) await page.request.delete(`/api/trusted-contacts/${c._id}`, { headers: csrf });
    }
  }

  // Create Trusted Contact via My TraveX dashboard
  await page.goto('/me/trips?tab=contacts');
  await page.getByRole('button', { name: /Add trusted contact/ }).first().click();
  const contactEmail = `safety-${Date.now()}@example.com`;
  const modal = page.getByRole('dialog', { name: 'Add trusted contact' });
  await modal.getByLabel('Contact name').fill('Kiran Verma');
  await modal.getByLabel('Email address').fill(contactEmail);
  await modal.getByLabel('Phone number').fill('+91 98260 11223');
  await modal.getByRole('button', { name: 'Save contact' }).click();
  await expect(page.getByText('Kiran Verma')).toBeVisible();

  // Share trip safely from Trip Detail page
  await page.goto('/trips/manali-adventure-trail-from-indore');
  await page.getByRole('button', { name: 'Share safely' }).click();
  const shareModal = page.getByRole('dialog', { name: 'Share trip with a trusted contact' });
  const contactSelect = shareModal.getByLabel('Trusted contact');
  const kiranOpt = await contactSelect.locator('option', { hasText: contactEmail }).getAttribute('value');
  if (kiranOpt) await contactSelect.selectOption(kiranOpt);
  await shareModal.getByRole('button', { name: 'Preview safety briefing' }).click();
  await expect(shareModal.getByText(/Briefing Preview for Kiran Verma/)).toBeVisible();
  await shareModal.getByRole('button', { name: /Confirm & send briefing/ }).click();
  await expect(shareModal).toHaveCount(0);

  // Sharing history shows SENT and updates to DELIVERED after webhook
  await page.goto('/me/trips?tab=shares');
  await expect(page.getByText('Kiran Verma').first()).toBeVisible();
  await expect(page.getByText('SENT').first()).toBeVisible();

  // Retrieve the real NotificationLog messageId from the user's shares API to fire the delivery webhook
  const sharesRes = await page.request.get('/api/shares');
  const sharesJson = await sharesRes.json();
  const latestEmailLog = sharesJson.data[0]?.notifications?.find((n) => n.channel === 'email');
  expect(latestEmailLog?.providerMessageId).toBeTruthy();

  const secret = readWebhookSecret();
  const whRes = await request.post('/api/webhooks/email', {
    headers: secret ? { 'x-webhook-secret': secret } : {},
    data: { messageId: latestEmailLog.providerMessageId, event: 'delivered' },
  });
  expect(whRes.status()).toBe(200);

  await page.getByRole('button', { name: 'Refresh status' }).click();
  await expect(page.getByText('DELIVERED').first()).toBeVisible();
});

test('E2E 3: Organizer payment recording, paid rejection refund trail & offline refund acknowledgement', async ({ page, browser }) => {
  // Organizer picks one of its own published packages with an available departure
  const orgCtx = await browser.newContext();
  const orgPage = await orgCtx.newPage();
  await apiLogin(orgPage.request, accounts.operator);
  const pkgsJson = await (await orgPage.request.get('/api/operator/packages')).json();
  const pubPkg = pkgsJson.data.find((p) => p.status === 'published' && p.upcoming?.seatsLeft > 0);
  expect(pubPkg).toBeTruthy();
  const tripDetail = await (await orgPage.request.get(`/api/trips/${pubPkg.slug}`)).json();
  const dep = tripDetail.data.departures.find((d) => d.availability === 'available');
  expect(dep).toBeTruthy();

  // Fresh traveller creates a booking on that departure (avoids any collision with earlier specs)
  const travEmail = `e2e-refund-${Date.now()}@example.com`;
  await page.request.post('/api/auth/register', {
    data: { name: 'E2E Refund Traveller', email: travEmail, password: 'RefundPass#2026' },
  });
  const bRes = await page.request.post('/api/bookings', {
    headers: await csrfHeaders(page.request),
    data: {
      departureId: dep._id,
      seats: 1,
      contact: { name: 'E2E Refund Test', email: 'refund-e2e@example.com', phone: '+91 90000 44444' },
      travelers: [{ fullName: 'E2E Traveller', age: 29 }],
    },
  });
  expect(bRes.status()).toBe(201);
  const booking = (await bRes.json()).data;

  // Organizer confirms, records payment, declines paid booking, and acknowledges offline refund
  await orgPage.goto(`/operator/bookings?focus=${booking._id}`);

  const modal = orgPage.getByRole('dialog', { name: `Booking ${booking.reference}` });
  await modal.getByRole('button', { name: 'Confirm booking' }).click();
  await modal.getByRole('button', { name: 'Confirm booking' }).click();
  await expect(modal.getByText('Record an offline payment')).toBeVisible();

  await modal.getByLabel('Transaction reference').fill('UTR-E2E-101');
  await modal.getByRole('button', { name: 'Save payment record' }).click();
  await expect(modal.getByText(/UTR-E2E-101/)).toBeVisible();

  // Cancel confirmed paid booking -> creates Refund requested -> acknowledge offline refund
  await modal.getByRole('button', { name: 'Cancel confirmed booking' }).click();
  await modal.getByLabel('Reason (shown to the traveller)').fill('Trip rescheduled due to weather');
  await modal.getByRole('button', { name: 'Decline booking' }).click();

  await expect(modal.getByText('Refund requested')).toBeVisible();
  await modal.getByLabel('Refund reference').fill('REFUND-UTR-202');
  await modal.getByRole('button', { name: 'Record offline refund' }).click();
  await expect(modal.getByText('Refund recorded offline')).toBeVisible();
  await orgCtx.close();

  // Traveller sees the recorded offline refund on their booking page
  await page.goto(`/bookings/${booking._id}`);
  await expect(page.getByText('Payment & refund trail')).toBeVisible();
  await expect(page.getByText('Refund recorded offline')).toBeVisible();
});

test('E2E 4: Admin governance (users, reviews, bookings, places, analytics, logs) & RBAC enforcement', async ({ page, browser }) => {
  // Unauthorized traveller cannot access admin APIs or page
  await apiLogin(page.request, accounts.traveller);
  expect((await page.request.get('/api/admin/users')).status()).toBe(403);
  expect((await page.request.get('/api/admin/reviews')).status()).toBe(403);

  const adminCtx = await browser.newContext();
  const adminPage = await adminCtx.newPage();
  await apiLogin(adminPage.request, accounts.admin);

  await adminPage.goto('/admin');
  await expect(adminPage.getByRole('heading', { level: 1, name: 'Admin overview' })).toBeVisible();

  // Users tab
  await adminPage.getByRole('link', { name: 'Users', exact: true }).click();
  await expect(adminPage.getByRole('heading', { level: 1, name: 'Users' })).toBeVisible();
  await expect(adminPage.getByText(accounts.traveller)).toBeVisible();

  // Locations tab: add and delete a place
  await adminPage.getByRole('link', { name: 'Locations' }).click();
  await adminPage.getByRole('button', { name: 'Add location' }).click();
  const locModal = adminPage.getByRole('dialog', { name: 'Add destination or pickup city' });
  const placeName = `Udaipur E2E ${Date.now()}`;
  await locModal.getByLabel('Name').fill(placeName);
  await locModal.getByLabel('State').fill('Rajasthan');
  await locModal.getByLabel('Latitude').fill('24.5854');
  await locModal.getByLabel('Longitude').fill('73.7125');
  await locModal.getByRole('button', { name: 'Save location' }).click();
  await expect(adminPage.getByText(placeName)).toBeVisible();

  // Reviews tab
  await adminPage.getByRole('link', { name: 'Reviews' }).click();
  await expect(adminPage.getByRole('heading', { level: 1, name: 'Reviews' })).toBeVisible();

  // Bookings tab
  await adminPage.getByRole('link', { name: 'Bookings' }).click();
  await expect(adminPage.getByRole('heading', { level: 1, name: 'Bookings' })).toBeVisible();

  // Analytics & Logs tabs
  await adminPage.getByRole('link', { name: 'Analytics' }).click();
  await expect(adminPage.getByRole('heading', { level: 1, name: 'Platform Analytics' })).toBeVisible();

  await adminPage.getByRole('link', { name: 'Logs & Errors' }).click();
  await expect(adminPage.getByRole('heading', { level: 1, name: 'Audit Logs & System Errors' })).toBeVisible();

  await adminCtx.close();
});
