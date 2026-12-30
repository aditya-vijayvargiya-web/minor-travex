// Multilingual & Localization E2E verification across English, Hindi, Marathi, Telugu, Malayalam, and Gujarati.
const { test, expect } = require('@playwright/test');
const { accounts, uiLogin, horizontalOverflow } = require('./helpers');

const LANGUAGES = [
  { code: 'hi', native: 'हिन्दी', bcp47: 'hi-IN', regex: /[\u0900-\u097F]/ },
  { code: 'mr', native: 'मराठी', bcp47: 'mr-IN', regex: /[\u0900-\u097F]/ },
  { code: 'te', native: 'తెలుగు', bcp47: 'te-IN', regex: /[\u0C00-\u0C7F]/ },
  { code: 'ml', native: 'മലയാളം', bcp47: 'ml-IN', regex: /[\u0D00-\u0D7F]/ },
  { code: 'gu', native: 'ગુજરાતી', bcp47: 'gu-IN', regex: /[\u0A80-\u0AFF]/ },
  { code: 'en', native: 'English', bcp47: 'en-IN', regex: /[A-Za-z]/ },
];

test('Language switcher updates UI immediately across all 6 languages, persists across reload/navigation & syncs to DB profile', async ({ page }) => {
  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(String(err)));

  await page.goto('/');
  const switcher = page.getByTestId('language-switcher');
  await expect(switcher).toBeVisible();

  // Check all 6 native names exist in the dropdown
  const optionsText = await switcher.locator('option').allTextContents();
  for (const lang of LANGUAGES) {
    expect(optionsText.some((t) => t.includes(lang.native))).toBeTruthy();
  }

  // Switch cleanly through all 5 Indian languages and back to English without reloading
  for (const lang of LANGUAGES) {
    await switcher.selectOption(lang.code);
    await expect(page.locator('html')).toHaveAttribute('lang', lang.bcp47);

    const h1Text = await page.getByRole('heading', { level: 1 }).textContent();
    expect(h1Text).toMatch(lang.regex);

    const stored = await page.evaluate(() => localStorage.getItem('travex_lang'));
    expect(stored).toBe(lang.code);

    // Check desktop layout overflow & absence of raw missing key artifacts
    await page.setViewportSize({ width: 1280, height: 800 });
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);
    const bodyText = await page.locator('body').innerText();
    expect(bodyText).not.toContain('undefined');
    expect(bodyText).not.toContain('NaN');
    const footerText = await page.locator('footer').innerText();
    expect(footerText).toMatch(lang.regex);
  }

  // Verify persistence across navigation and page reload in Marathi
  await switcher.selectOption('mr');
  await page.goto('/trips');
  await expect(page.locator('html')).toHaveAttribute('lang', 'mr-IN');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/[\u0900-\u097F]/);

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'mr-IN');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/[\u0900-\u097F]/);

  // Verify mobile layout (390px) cleanly renders Indic script without overflow
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/plan?from=Indore&to=Manali&days=3&travellers=2&ages=28,30');
  await expect(page.getByRole('heading', { name: /Indore.*Manali/ })).toBeVisible({ timeout: 45000 });
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);
  const plannerTextMr = await page.locator('main').innerText();
  expect(plannerTextMr).toMatch(/[\u0900-\u097F]/);
  expect(plannerTextMr).not.toContain('NaN');

  // Switch back to desktop & test Gujarati in planner tabs
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByTestId('language-switcher').selectOption('gu');
  await expect(page.locator('html')).toHaveAttribute('lang', 'gu-IN');
  await page.getByRole('tab').nth(3).click(); // Add-ons & Budget Calculator
  const guBudgetText = await page.locator('main').innerText();
  expect(guBudgetText).toMatch(/[\u0A80-\u0AFF]/);

  // Switch back to Telugu on login page to confirm auth form & validation localize cleanly without reload
  await page.goto('/login');
  await page.getByTestId('language-switcher').selectOption('te');
  await expect(page.locator('html')).toHaveAttribute('lang', 'te-IN');
  const loginHeadingTe = await page.getByRole('heading', { level: 1 }).textContent();
  expect(loginHeadingTe).toMatch(/[\u0C00-\u0C7F]/);

  // Sign in (switch to English briefly for helper email label match, then save Malayalam in /account Profile)
  await page.getByTestId('language-switcher').selectOption('en');
  await uiLogin(page, accounts.traveller);
  await page.goto('/account');
  const profileLangSelect = page.getByTestId('profile-language-select');
  await expect(profileLangSelect).toBeVisible({ timeout: 10000 });
  await profileLangSelect.selectOption('ml');
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/auth/me') && r.request().method() === 'PUT'),
    page.getByTestId('save-account-profile-btn').click(),
  ]);
  await expect(page.locator('html')).toHaveAttribute('lang', 'ml-IN');
  await page.goto('/me/trips');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/[\u0D00-\u0D7F]/);
  await page.goto('/explore');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ml-IN');
  const exploreTextMl = await page.locator('main').innerText();
  expect(exploreTextMl).toMatch(/[\u0D00-\u0D7F]/);

  // Restore user preference & browser state cleanly to English so subsequent specs pass cleanly
  await page.goto('/account');
  await page.getByTestId('profile-language-select').selectOption('en');
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/auth/me') && r.request().method() === 'PUT'),
    page.getByTestId('save-account-profile-btn').click(),
  ]);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-IN');

  expect(consoleErrors).toEqual([]);
});
