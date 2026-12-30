// Dynamic Travel Planning Platform E2E verification across multiple user-defined routes.
const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const { accounts, uiLogin, horizontalOverflow } = require('./helpers');

test('Dynamic Planner handles multiple routes (Indore->Manali, Bhopal->Goa), edits itineraries, calculates budgets, and discovers dynamic places', async ({ page }) => {
  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(String(err)));

  // 1. Navigate to /plan via single unified "Plan Your Trip" Navbar item
  await page.goto('/');
  const mainNav = page.getByRole('navigation', { name: 'Main' });
  await expect(mainNav.getByRole('link', { name: 'Plan Your Trip' })).toBeVisible();
  await expect(mainNav.getByRole('link', { name: 'Trip Planner' })).toHaveCount(0);
  await expect(mainNav.getByRole('link', { name: /^Trips$/ })).toHaveCount(0);
  await mainNav.getByRole('link', { name: 'Plan Your Trip' }).click();
  await expect(page).toHaveURL(/\/plan$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Plan any route');

  // Switch between both independent options inside the same page
  await page.getByTestId('mode-switch-group-trips').click();
  await expect(page).toHaveURL(/\/plan\?.*mode=packages/);
  await expect(page.locator('article').first()).toBeVisible({ timeout: 15000 });
  await page.getByTestId('mode-switch-plan-own').click();
  await expect(page).toHaveURL(/\/plan(\?|$)/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Plan any route');

  // 2. Plan Indore -> Manali
  await page.getByRole('combobox', { name: 'Starting location' }).fill('Indore');
  await page.getByRole('combobox', { name: 'Destination', exact: true }).fill('Manali');
  await page.getByLabel('Number of Days').fill('4');
  await page.getByLabel('Travellers').fill('2');
  await page.getByLabel('Member 1 Age').fill('28');
  await page.getByLabel('Member 2 Age').fill('30');
  await page.getByLabel('Budget Cap (₹)').fill('30000');
  await page.getByRole('button', { name: /Plan & Compare/ }).click();

  await expect(page.getByRole('heading', { name: /Indore.*Manali/ })).toBeVisible({ timeout: 45000 });
  await expect(page.getByText('Cheapest Option')).toBeVisible();
  await expect(page.getByText('Fastest Option')).toBeVisible();
  await expect(page.getByText('Best Balanced Value')).toBeVisible();

  // Switch to Itinerary & Live Map tab, add custom activity, regenerate Day 2
  await page.getByRole('tab', { name: 'Itinerary & Live Map' }).click();
  await expect(page.getByRole('heading', { name: /4-Day Plan: Indore.*Manali/ })).toBeVisible();
  await page.getByPlaceholder('Add custom activity to Day 1…').fill('Mall Road Evening Coffee');
  await page.getByRole('button', { name: /^Add$/ }).first().click();
  await expect(page.getByText('Mall Road Evening Coffee')).toBeVisible();

  // Switch to Explore Destination tab and verify Manali guide
  await page.getByRole('tab', { name: 'Explore Destination' }).click();
  await expect(page.getByRole('heading', { name: 'Manali', exact: true }).first()).toBeVisible();

  // Switch to Add-ons & Budget Calculator tab and toggle an add-on
  await page.getByRole('tab', { name: 'Add-ons & Budget Calculator' }).click();
  await expect(page.getByRole('heading', { name: /Estimated Trip Cost/ })).toBeVisible();
  await page.getByRole('button', { name: /Add to budget/ }).first().click();
  await expect(page.getByRole('button', { name: /^Added$/ }).first()).toBeVisible();

  // 3. Switch route dynamically to Bhopal -> Goa and confirm output changes completely
  await page.getByRole('combobox', { name: 'Starting location' }).fill('Bhopal');
  await page.getByRole('combobox', { name: 'Destination', exact: true }).fill('Goa');
  await page.getByRole('button', { name: /Plan & Compare/ }).click();
  await expect(page.getByRole('heading', { name: /Bhopal.*Goa/ })).toBeVisible({ timeout: 45000 });
  await page.getByRole('tab', { name: 'Explore Destination' }).click();
  await expect(page.getByRole('heading', { name: 'Goa', exact: true }).first()).toBeVisible({ timeout: 25000 });

  // 4. Open dynamic /places/indore (unseeded city slug resolves dynamically rather than 404)
  await page.goto('/places/indore');
  await expect(page.getByRole('heading', { level: 1, name: 'Indore', exact: true })).toBeVisible({ timeout: 20000 });

  // 5. Log in and save a dynamic itinerary cleanly
  await page.goto('/login');
  await uiLogin(page, accounts.traveller);
  await page.goto('/plan?from=Mumbai&to=Jaipur&days=3&travellers=2&ages=28,30');
  await expect(page.getByRole('heading', { name: /Mumbai.*Jaipur/ })).toBeVisible({ timeout: 45000 });
  await page.getByRole('tab', { name: 'Itinerary & Live Map' }).click();
  await page.getByRole('button', { name: /Save itinerary/ }).click();
  await expect(page.getByRole('button', { name: /Update saved plan/ })).toBeVisible({ timeout: 10000 });

  // Confirm saved plan renders in /me/trips?tab=planned
  await page.goto('/me/trips?tab=planned');
  await expect(page.getByText(/Mumbai.*Jaipur/).first()).toBeVisible({ timeout: 10000 });

  expect(consoleErrors).toEqual([]);

  // 6. Accessibility (WCAG 2.1 A/AA) & 390px mobile responsiveness on /plan
  await page.goto('/plan');
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('button', { name: /API & Data Status/i })).toHaveCount(0);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const blockingA11y = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(blockingA11y).toEqual([]);

  await page.setViewportSize({ width: 390, height: 844 });
  const overflowPx = await horizontalOverflow(page);
  expect(overflowPx).toBeLessThanOrEqual(1);
});
