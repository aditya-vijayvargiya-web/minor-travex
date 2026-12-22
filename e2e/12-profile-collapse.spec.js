// End-to-end check that profile & password forms collapse after saving/updating and can be reopened across all dashboards.
const { test, expect } = require('@playwright/test');
const { accounts, apiLogin, csrfHeaders, DEMO_ORGANIZER_PASSWORD, E2E_ADMIN_PASSWORD } = require('./helpers');

const AI_STUB_URL = `http://127.0.0.1:${process.env.E2E_AI_PORT || 5199}`;

async function lastCapturedOtp() {
  const res = await fetch(`${AI_STUB_URL}/__last-otp`);
  return res.json();
}

test('Traveller profile & AccountSecurityCard collapse after save/update and reopen across dashboards', async ({ page }) => {
  // 1. Register a fresh traveller via OTP so demo credentials stay isolated
  const email = `e2e-collapse-${Date.now()}@example.com`;
  const pass1 = 'CollapsePass#1';
  const pass2 = 'CollapsePass#2';

  await page.goto('/register');
  await page.getByLabel('Full name').fill('Aarav Mehta');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(pass1);
  await page.getByRole('button', { name: 'Send verification OTP' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Verify your email' })).toBeVisible();
  const mail = await lastCapturedOtp();
  await page.getByLabel('Verification OTP').fill(mail.otp);
  await page.getByRole('button', { name: /Verify & create account/ }).click();
  await expect(page).toHaveURL(/\/login/);

  await apiLogin(page.request, email, pass1);
  await page.goto('/me/trips');

  // My TraveX dashboard removed Profile/Language preferences and Update password sidebar; tabs extend full width on one line
  await expect(page.getByTestId('profile-language-select')).toHaveCount(0);
  await expect(page.getByRole('tab', { name: /Profile & language preferences/i })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: /Profile & language preferences/i })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: /Account security/i })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Update password' })).toHaveCount(0);

  const tabsBar = page.getByTestId('my-trips-tabs');
  await expect(tabsBar).toBeVisible();
  const tabsList = tabsBar.locator('[role="tab"]');
  await expect(tabsList).toHaveCount(5);
  const [barBox, parentBox, firstTabBox, lastTabBox] = await Promise.all([
    tabsBar.boundingBox(),
    tabsBar.locator('xpath=..').boundingBox(),
    tabsList.first().boundingBox(),
    tabsList.last().boundingBox(),
  ]);
  expect(Math.abs(barBox.width - parentBox.width)).toBeLessThanOrEqual(2);
  expect(Math.abs(firstTabBox.y - lastTabBox.y)).toBeLessThanOrEqual(2);
  expect(firstTabBox.height).toBeGreaterThanOrEqual(34);
  expect(firstTabBox.height).toBeLessThanOrEqual(38);

  // Traveller Profile & AccountSecurityCard on /account: save profile & collapse/reopen password form
  await page.goto('/account');
  await expect(page.getByTestId('profile-language-select')).toBeVisible();
  await page.getByLabel('Default departure city').fill('Jaipur');
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/auth/me') && r.request().method() === 'PUT'),
    page.getByTestId('save-account-profile-btn').click(),
  ]);

  // Traveller AccountSecurityCard: update password -> collapses -> reopen -> sign out stays visible
  await page.getByLabel('Current password').fill(pass1);
  await page.getByLabel('New password', { exact: false }).first().fill(pass2);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/auth/change-password') && r.request().method() === 'POST'),
    page.getByRole('button', { name: 'Update password', exact: true }).click(),
  ]);
  await expect(page.getByRole('button', { name: 'Update password', exact: true })).toHaveCount(0);
  await expect(page.getByTestId('reopen-password-form')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign out of all devices' })).toBeVisible();

  await page.getByTestId('reopen-password-form').click();
  await expect(page.getByRole('button', { name: 'Update password', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('button', { name: 'Update password', exact: true })).toHaveCount(0);

  // 2. Organiser profile (/operator/profile): Business profile + AccountSecurityCard
  await apiLogin(page.request, accounts.operator);
  await page.goto('/operator/profile');
  await expect(page.getByLabel('Business name')).toBeVisible();
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/operator/profile') && r.request().method() === 'PUT'),
    page.getByRole('button', { name: 'Save profile' }).click(),
  ]);
  await expect(page.getByLabel('Business name')).toHaveCount(0);
  await expect(page.getByTestId('edit-operator-profile-button')).toBeVisible();

  await page.getByTestId('edit-operator-profile-button').click();
  await expect(page.getByLabel('Business name')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByLabel('Business name')).toHaveCount(0);

  const orgPass2 = 'OrgDemoNew#2026';
  await page.getByLabel('Current password').fill(DEMO_ORGANIZER_PASSWORD);
  await page.getByLabel('New password').fill(orgPass2);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/auth/change-password') && r.request().method() === 'POST'),
    page.getByRole('button', { name: 'Update password' }).click(),
  ]);
  await expect(page.getByRole('button', { name: 'Update password' })).toHaveCount(0);
  await expect(page.getByTestId('reopen-password-form')).toBeVisible();

  // Reopen and restore demo organiser password
  await page.getByTestId('reopen-password-form').click();
  await page.getByLabel('Current password').fill(orgPass2);
  await page.getByLabel('New password').fill(DEMO_ORGANIZER_PASSWORD);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/auth/change-password') && r.request().method() === 'POST'),
    page.getByRole('button', { name: 'Update password' }).click(),
  ]);
  await expect(page.getByTestId('reopen-password-form')).toBeVisible();

  // 3. Admin overview (/admin): AccountSecurityCard
  await apiLogin(page.request, accounts.admin);
  await page.goto('/admin');
  const adminPass2 = 'TraveXAdminNew#2026!';
  await page.getByLabel('Current password').fill(E2E_ADMIN_PASSWORD);
  await page.getByLabel('New password').fill(adminPass2);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/auth/change-password') && r.request().method() === 'POST'),
    page.getByRole('button', { name: 'Update password' }).click(),
  ]);
  await expect(page.getByRole('button', { name: 'Update password' })).toHaveCount(0);
  await expect(page.getByTestId('reopen-password-form')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign out of all devices' })).toBeVisible();

  // Reopen and restore admin password cleanly
  await page.getByTestId('reopen-password-form').click();
  await page.getByLabel('Current password').fill(adminPass2);
  await page.getByLabel('New password').fill(E2E_ADMIN_PASSWORD);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/auth/change-password') && r.request().method() === 'POST'),
    page.getByRole('button', { name: 'Update password' }).click(),
  ]);
  await expect(page.getByTestId('reopen-password-form')).toBeVisible();
  await expect(csrfHeaders(page.request)).resolves.toBeTruthy();
});
