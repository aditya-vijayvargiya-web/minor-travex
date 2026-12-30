// Real Travel Datasets, Dynamic Explore, GeoNames Autocomplete, & Stravl Recommender E2E test.
const { test, expect } = require('@playwright/test');
const { horizontalOverflow } = require('./helpers');

test('Explore Trips filters dynamic India destinations, Personal Suggestions renders Stravl matches, and GeoNames autocomplete works for Pan-India towns', async ({ page }) => {
  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
      console.log('BROWSER CONSOLE ERROR:', msg.text());
    }
  });
  page.on('pageerror', (err) => {
    consoleErrors.push(String(err));
    console.log('BROWSER PAGE ERROR:', String(err));
  });

  // 1. Explore India dynamic Pan-India dataset explorer + starter pack keyword search + GeoNames autocomplete
  await page.goto('/india');
  const explorer = page.getByTestId('dynamic-india-explorer');
  await expect(explorer).toBeVisible({ timeout: 15000 });
  await explorer.getByLabel('Filter by destination type').selectOption('mountain');
  await explorer.getByLabel('Filter by budget').selectOption('budget');
  await expect(explorer).toContainText(/Manali|Spiti Valley|Pachmarhi|Darjeeling|Nainital|Ooty/i);

  // Starter-pack keyword search finds destinations not in original 4 stories
  await explorer.getByLabel('Filter by destination type').selectOption('all');
  await explorer.getByLabel('Filter by budget').selectOption('');
  await explorer.getByLabel('Filter destinations by keyword').fill('Madurai');
  await expect(explorer).toContainText(/Madurai/i, { timeout: 10000 });

  // GeoNames India autocomplete locates towns outside the original 4-city story list
  const geoInput = page.locator('input[role="combobox"]').first();
  await geoInput.fill('Pachmarhi');
  await expect(page.getByText(/Madhya Pradesh/).first()).toBeVisible({ timeout: 10000 });

  // 2. Personal Suggestions with Stravl empirical + starter travellerType & activity matching
  await page.goto('/personal-suggestions');
  await page.getByRole('button', { name: 'Mountains & Snow' }).click();
  await page.getByLabel('Budget Tier').selectOption('budget');
  await page.getByLabel('Season').selectOption('summer');
  await page.getByLabel('Popularity').selectOption('offbeat');
  await page.getByLabel('Traveller Type').selectOption('family');
  await page.getByRole('button', { name: /Find|Suggest/i }).click();

  const stravlSec = page.getByTestId('stravl-recommendations-section');
  await expect(stravlSec).toBeVisible({ timeout: 20000 });
  await expect(stravlSec).toContainText(/% match/i);
  await expect(stravlSec).toContainText(/Manali|Spiti Valley|Pachmarhi|Leh|Darjeeling|Dharamshala/i);
  await expect(stravlSec.getByTestId('recommended-activities').first()).toBeVisible();

  // 3. Planner route auto-loads ItineraryTemplate guidance + honest non-confirmed schedule notice
  await page.goto('/plan?from=Mumbai&to=Jaipur&days=3&travellers=2&ages=28,30&tab=itinerary');
  const tplNotice = page.getByTestId('itinerary-template-notice');
  await expect(tplNotice).toBeVisible({ timeout: 30000 });
  await expect(tplNotice).toContainText(/TPL001/i);
  await expect(tplNotice).toContainText(/not a confirmed schedule/i);

  // Mobile layout check (390px)
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);

  expect(consoleErrors).toEqual([]);
});
