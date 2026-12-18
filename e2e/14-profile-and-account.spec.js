const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const { accounts, apiLogin, horizontalOverflow, uiLogin } = require('./helpers');

const AI_STUB_URL = `http://127.0.0.1:${process.env.E2E_AI_PORT || 5199}`;

async function lastSmtpOtp() {
  const res = await fetch(`${AI_STUB_URL}/__last-otp`);
  return res.json();
}

test('Profile dropdown, Update Password, Email OTP Forgot Password, /account, Permissions, and Organiser menu work end-to-end', async ({ page, context }) => {
  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(String(err)));

  await context.grantPermissions(['geolocation', 'notifications']);
  await context.setGeolocation({ latitude: 22.7196, longitude: 75.8577 });

  const email = `profile-e2e-${Date.now()}@example.com`;
  const pass1 = 'RiyaPass#101';
  const pass2 = 'RiyaPass#202';
  const pass3 = 'RiyaPass#303';

  // 1. Register user via OTP & log in
  await page.goto('/register');
  await page.getByLabel('Full name').fill('Riya Kapoor');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(pass1);
  await page.getByRole('button', { name: 'Send verification OTP' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Verify your email' })).toBeVisible();
  const regMail = await lastSmtpOtp();
  await page.getByLabel('Verification OTP').fill(regMail.otp);
  await page.getByRole('button', { name: /Verify & create account/ }).click();
  await expect(page).toHaveURL(/\/login/);

  await uiLogin(page, email, pass1);
  await expect(page).toHaveURL(/\/me\/trips/);
  await expect(page.getByRole('heading', { level: 1, name: /My TraveX dashboard/i })).toBeVisible();

  // 2. Profile Icon / Dropdown shows Name, Role, Email, Verification badges, and password controls
  const trigger = page.getByTestId('profile-menu-trigger');
  await expect(trigger).toBeVisible();
  await trigger.click();

  const dropdown = page.getByTestId('profile-menu-dropdown');
  await expect(dropdown).toBeVisible();
  await expect(dropdown).toContainText('Riya Kapoor');
  await expect(dropdown).toContainText('Traveller');
  await expect(dropdown).toContainText(email);
  await expect(dropdown).toContainText('Verified');
  await expect(dropdown.getByTestId('profile-menu-update-password')).toBeVisible();
  await expect(dropdown.getByTestId('profile-menu-forgot-password')).toBeVisible();

  // 3. Update Password from Profile Dropdown modal
  await dropdown.getByTestId('profile-menu-update-password').click();
  const updateDialog = page.getByRole('dialog', { name: 'Update password' });
  await expect(updateDialog).toBeVisible();
  await updateDialog.getByLabel('Current password').fill(pass1);
  await updateDialog.getByLabel('New password').fill(pass2);
  await updateDialog.getByLabel('Confirm password').fill(pass2);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/auth/change-password') && r.request().method() === 'POST'),
    updateDialog.getByRole('button', { name: /Update password/ }).click(),
  ]);
  await expect(updateDialog).toHaveCount(0);

  // 4. Forgot Password (Email OTP) directly from Profile Dropdown while signed in (never sends old password)
  await trigger.click();
  await dropdown.getByTestId('profile-menu-forgot-password').click();
  const forgotDialog = page.getByRole('dialog', { name: 'Reset your password' });
  await expect(forgotDialog.getByLabel('Account email')).toHaveValue(email);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/auth/forgot-password/request-otp') && r.request().method() === 'POST'),
    forgotDialog.getByRole('button', { name: 'Send OTP' }).click(),
  ]);

  await expect(forgotDialog.getByLabel('Verification OTP')).toBeVisible();
  const resetMail = await lastSmtpOtp();
  expect(resetMail.otp).toMatch(/^\d{6}$/);
  expect(resetMail.raw).not.toContain(pass1);
  expect(resetMail.raw).not.toContain(pass2);

  await forgotDialog.getByLabel('Verification OTP').fill(resetMail.otp);
  await forgotDialog.getByRole('button', { name: 'Verify OTP' }).click();
  await expect(forgotDialog.getByLabel('New password')).toBeVisible();
  await forgotDialog.getByLabel('New password').fill(pass3);
  await forgotDialog.getByRole('button', { name: 'Update password' }).click();
  await expect(forgotDialog).toContainText(/Password updated/i);
  await forgotDialog.getByRole('button', { name: 'Done' }).click();
  await expect(forgotDialog).toHaveCount(0);

  // 5. Open unified /account page from Profile Dropdown & test Profile + Permissions UI
  await trigger.click();
  await dropdown.getByTestId('profile-menu-account-link').click();
  await expect(page).toHaveURL(/\/account$/);

  await page.getByLabel('Full name').fill('Riya Kapoor Sharma');
  await expect(page.getByLabel('Full name')).toHaveValue('Riya Kapoor Sharma');
  await page.getByLabel(/Username/).fill(`riya_${Date.now().toString().slice(-6)}`);
  await page.getByLabel('Phone number', { exact: true }).fill('+91 98765 44321');
  const [putRes] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/auth/me') && r.request().method() === 'PUT'),
    page.getByTestId('save-account-profile-btn').click(),
  ]);
  expect(putRes.status()).toBe(200);
  const putBody = await putRes.json();
  expect(putBody?.data?.name).toBe('Riya Kapoor Sharma');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Riya Kapoor Sharma');
  await expect(trigger).toContainText('Riya');

  // Verify Mobile OTP card, Login Activity list, & Service Permissions Grant Access UI render cleanly
  await expect(page.getByTestId('phone-verification-card')).toBeVisible();
  await expect(page.getByTestId('login-activity-list')).toBeVisible();
  await expect(page.getByTestId('login-activity-list')).toContainText(/Alert emailed/i);
  const permsCard = page.getByTestId('service-permissions-card');
  await expect(permsCard).toBeVisible();
  await expect(permsCard).toContainText(/Real SMTP Active/i);
  await expect(permsCard.getByTestId('sms-permission-panel')).toBeVisible();
  await expect(permsCard.getByTestId('sms-sid-input')).toHaveCount(0);
  await expect(permsCard.getByTestId('smtp-pass-input')).toHaveCount(0);
  await expect(permsCard).toContainText(/Browser Security|Location Access/i);

  expect(consoleErrors).toEqual([]);

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);

  // 6. Verify /login omits Email/Mobile OTP sign-in options & Grant Access UI renders when credentials are missing
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(trigger).toBeVisible();
  await trigger.click();
  await dropdown.getByTestId('profile-menu-logout').click();
  await page.goto('/register');
  await expect(page.getByTestId('reg-email-otp-input')).toHaveCount(0);
  await expect(page.getByTestId('reg-phone-otp-input')).toHaveCount(0);

  await page.goto('/login');
  await expect(page.getByTestId('login-method-email-otp')).toHaveCount(0);
  await expect(page.getByTestId('login-method-phone')).toHaveCount(0);
  await expect(page.getByLabel('Email, username, or phone')).toHaveValue('');
  await expect(page.getByLabel('Email, username, or phone')).toHaveAttribute('autocomplete', 'off');
  await expect(page.getByLabel('Password')).toHaveValue('');
  await expect(page.getByLabel('Password')).toHaveAttribute('autocomplete', 'new-password');
  await expect(page.locator('main')).not.toContainText(email);
  await expect(page.locator('main')).not.toContainText(/Continue as/i);

  // Log in as pass3 via Password login to prove Email OTP reset took effect cleanly
  await uiLogin(page, email, pass3);
  await expect(page).toHaveURL(/\/me\/trips/);

  // Verify unconfigured SMTP & SMS read strictly from backend/.env and expose zero credential input forms
  await page.route('**/api/auth/capabilities', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: {
          email: { configured: false, provider: 'unconfigured', needsPermission: true, canConfigure: false },
          sms: { configured: false, provider: 'disabled', needsPermission: true, canConfigure: false },
          google: { configured: false },
          otp: { length: 6, ttlMinutes: 3, resendCooldownSeconds: 60 },
        },
      }),
    });
  });
  await page.goto('/account');
  const unconfiguredPerms = page.getByTestId('service-permissions-card');
  await expect(unconfiguredPerms.getByTestId('smtp-permission-panel')).toContainText(/backend\/\.env/i);
  await expect(unconfiguredPerms.getByTestId('grant-smtp-access-open')).toHaveCount(0);
  await expect(unconfiguredPerms.getByTestId('smtp-pass-input')).toHaveCount(0);
  await expect(unconfiguredPerms.getByTestId('sms-permission-panel')).toContainText(/backend\/\.env/i);
  await expect(unconfiguredPerms.getByTestId('grant-sms-access-open')).toHaveCount(0);
  await expect(unconfiguredPerms.getByTestId('sms-sid-input')).toHaveCount(0);
  await page.unroute('**/api/auth/capabilities');

  // Admin can verify live SMTP connection & send test delivery email from /admin
  await apiLogin(page.request, accounts.admin);
  await page.goto('/admin');
  await expect(page.getByTestId('verify-smtp-connection-btn')).toBeVisible();
  await page.getByTestId('verify-smtp-connection-btn').click();
  await expect(page.getByTestId('smtp-permission-panel')).toContainText(/SMTP connection verified/i);
  await page.getByTestId('smtp-test-recipient-input').fill('admin-smtp-check@example.com');
  await page.getByTestId('send-smtp-test-btn').click();
  await expect(page.getByTestId('smtp-permission-panel')).toContainText(/Test email sent to admin-smtp-check@example\.com/i);

  // Organiser profile dropdown on /operator
  await apiLogin(page.request, accounts.operator);
  await page.goto('/operator');
  const opTrigger = page.getByTestId('profile-menu-trigger');
  await expect(opTrigger).toBeVisible();
  await opTrigger.click();
  await expect(page.getByTestId('profile-menu-dropdown')).toContainText('Organizer');

  expect(consoleErrors).toEqual([]);

  // Accessibility check (WCAG 2.1 A/AA) on /account
  await page.goto('/account');
  await expect(page.getByTestId('service-permissions-card')).toBeVisible();
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const blocking = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(blocking).toEqual([]);
});
