const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const { accounts, apiLogin, horizontalOverflow } = require('./helpers');

function installInlineVoiceMock() {
  class MockSpeechRecognition {
    constructor() {
      this.lang = 'en-IN';
      this.onresult = null;
      this.onend = null;
    }
    start() { window.__activeInlineRec = this; }
    abort() { this.onend?.(); }
    stop() { this.abort(); }
  }
  window.SpeechRecognition = MockSpeechRecognition;
  window.webkitSpeechRecognition = MockSpeechRecognition;
  window.__fireInlineTranscript = (text) => {
    const rec = window.__activeInlineRec;
    if (!rec) throw new Error('No active inline SpeechRecognition');
    rec.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: text } }] });
    rec.onend?.();
  };
}

test('Explore Group Trips <-> Plan My Own Trip preserves criteria, AI modifies roadmap via text & voice, and Checklist works end-to-end', async ({ page }) => {
  await page.addInitScript(installInlineVoiceMock);
  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(String(err)));

  // Verify Explore Ready-Made Trips uses single natural page scroll for results while keeping sticky filter sidebar scrollable when taller than viewport
  await page.goto('/plan?mode=packages');
  await expect(page.locator('article').first()).toBeVisible({ timeout: 15000 });
  await page.setViewportSize({ width: 1280, height: 720 });
  const filterPanelBox = await page.getByTestId('trips-filters-panel').boundingBox();
  const filterScrollEl = page.getByTestId('trips-filters-scroll');
  const mainPanelEl = page.getByTestId('trips-main-panel');
  const mainPanelBox = await mainPanelEl.boundingBox();
  await expect(filterScrollEl).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  expect(await filterScrollEl.evaluate((el) => el.scrollHeight > el.clientHeight + 1)).toBe(true);
  expect(await mainPanelEl.evaluate((el) => getComputedStyle(el).overflowY)).toBe('visible');
  expect(filterPanelBox).toBeTruthy();
  expect(mainPanelBox).toBeTruthy();
  await page.mouse.move(filterPanelBox.x + 80, filterPanelBox.y + 140);
  await page.mouse.wheel(0, 280);
  await expect.poll(() => filterScrollEl.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  const savedFilterScroll = await filterScrollEl.evaluate((el) => el.scrollTop);
  await page.mouse.move(mainPanelBox.x + 180, mainPanelBox.y + 180);
  await page.mouse.wheel(0, 320);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  expect(await filterScrollEl.evaluate((el) => el.scrollTop)).toBe(savedFilterScroll);

  // 1. Start at Explore Group Trips (/trips) with real filter criteria
  await page.goto('/trips?city=Indore&q=Manali&maxPrice=25000&maxDays=5&travellers=2&ages=28,30');
  await expect(page.getByTestId('travel-mode-switcher')).toBeVisible();
  await expect(page.getByTestId('mode-switch-group-trips')).toBeVisible();
  await expect(page.getByTestId('mode-switch-plan-own')).toBeVisible();

  const firstCard = page.locator('article').first();
  await expect(firstCard).toBeVisible();
  await expect(firstCard.locator('[data-testid^="share-trip-card-"]')).toBeVisible();

  // 2. Switch to Plan My Own Trip — verify selected criteria are preserved cleanly
  await page.getByTestId('mode-switch-plan-own').click();
  await expect(page).toHaveURL(/\/plan/);
  await expect(page.getByRole('combobox', { name: 'Starting location' })).toHaveValue(/Indore/i);
  await expect(page.getByRole('combobox', { name: 'Destination', exact: true })).toHaveValue(/Manali/i);
  await expect(page.getByLabel('Number of Days')).toHaveValue('5');
  await expect(page.getByLabel('Budget Cap (₹)')).toHaveValue('25000');

  // Set Accommodation preference & verify Personalized Roadmap highlights appear and react live to stay changes
  await page.getByLabel('Accommodation').selectOption('hostel');
  await expect(page.getByTestId('roadmap-ai-copilot')).toBeVisible({ timeout: 45000 });
  await expect(page.getByTestId('roadmap-highlights-strip')).toBeVisible();
  await expect(page.getByTestId('roadmap-highlights-strip')).toContainText(/Estimated Trip Total/i);
  await expect(page.getByTestId('roadmap-highlights-strip')).toContainText(/Recommended Stays/i);
  await expect(page.getByTestId('roadmap-highlights-strip')).toContainText(/Local Food & Eats/i);
  const hostelSummary = await page.getByTestId('roadmap-highlights-strip').innerText();
  const hostelMinHint = await page.getByTestId('dynamic-budget-hint').innerText();
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/planner/package-pricing') && r.request().method() === 'POST'),
    page.getByLabel('Accommodation').selectOption('resort'),
  ]);
  await expect(page.getByTestId('roadmap-highlights-strip')).toContainText(/Stay:\s*resort/i);
  const resortSummary = await page.getByTestId('roadmap-highlights-strip').innerText();
  expect(resortSummary).not.toEqual(hostelSummary);
  const resortMinHint = await page.getByTestId('dynamic-budget-hint').innerText();
  expect(resortMinHint).not.toEqual(hostelMinHint);
  await page.getByLabel('Accommodation').selectOption('homestay');

  // Confirm API status area is removed & dynamic budget validations work cleanly
  await expect(page.getByRole('button', { name: /API & Data Status/i })).toHaveCount(0);
  await page.getByLabel('Budget Cap (₹)').fill('100');
  await expect(page.getByText(/Minimum budget for this trip is ₹/i)).toBeVisible();
  await expect(page.getByText(/at least ₹500/i)).toHaveCount(0);
  await page.getByLabel('Budget Cap (₹)').fill('25000');

  // Verify individual member age inputs, category badges, mandatory missing-age guard & group pricing update
  const ageSection = page.getByTestId('traveller-ages-section');
  await expect(ageSection).toBeVisible();
  const [planTravBox, planAgeBox] = await Promise.all([
    page.getByLabel(/Number of Travellers|Travellers/i).boundingBox(),
    ageSection.getByLabel('Member 1 Age').boundingBox(),
  ]);
  expect(Math.abs(planAgeBox.height - planTravBox.height)).toBeLessThanOrEqual(2);
  await page.getByLabel(/Number of Travellers|Travellers/i).fill('3');
  await expect(ageSection.getByLabel('Member 3 Age')).toBeVisible();
  await expect(page.getByRole('button', { name: /Plan & Compare/i })).toBeDisabled();
  await ageSection.getByLabel('Member 3 Age').focus();
  await ageSection.getByLabel('Member 3 Age').blur();
  await expect(ageSection.getByText(/Enter age for Member 3/i)).toBeVisible();
  await ageSection.getByLabel('Member 1 Age').fill('34');
  await ageSection.getByLabel('Member 2 Age').fill('8');
  await ageSection.getByLabel('Member 3 Age').fill('66');
  await expect(ageSection).toContainText(/1 Adult/i);
  await expect(ageSection).toContainText(/1 Child/i);
  await expect(ageSection).toContainText(/1 Senior/i);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/planner/itinerary') && r.request().method() === 'POST'),
    page.getByRole('button', { name: /Plan & Compare/i }).click(),
  ]);
  await expect(page.getByTestId('roadmap-highlights-strip')).toContainText(/1 Adult · 1 Child · 1 Senior/i);

  // 3. Conversational AI Roadmap Copilot via text ("add 1 day and reduce costs")
  await page.getByTestId('ai-copilot-input').fill('add 1 day and reduce costs');
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/planner/modify') && r.request().method() === 'POST'),
    page.getByTestId('ai-copilot-submit-btn').click(),
  ]);
  await expect(page.getByTestId('ai-copilot-reply')).toContainText(/6 days/i, { timeout: 20000 });
  await expect(page.getByLabel('Number of Days')).toHaveValue('6');

  // 4. Conversational AI Roadmap Copilot via Voice Mic ("use train")
  await page.getByTestId('ai-copilot-mic-btn').click();
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/planner/modify') && r.request().method() === 'POST'),
    page.evaluate(() => window.__fireInlineTranscript('use train')),
  ]);
  await expect(page.getByTestId('ai-copilot-reply')).toContainText(/train/i);

  // 5. Open Pre-Departure Checklist tab (index 4) & check all 7 categories work interactively
  await page.getByRole('tab', { name: /Pre-Departure Checklist/i }).click();
  const checklistTab = page.getByTestId('planner-checklist-tab');
  await expect(checklistTab).toBeVisible();
  for (const label of ['Documents & ID', 'Bookings & Confirmations', 'Packing & Gear', 'Permits & Entry Passes', 'Safety & Health', 'Offline Maps & Route', 'Connectivity & Payments']) {
    await expect(checklistTab).toContainText(label);
  }
  await expect(checklistTab).toContainText('0% ready');
  await checklistTab.getByTestId('checklist-item-doc-gov-id').click();
  await expect(checklistTab).not.toContainText('0% ready');

  // 6. Switch back to Explore Ready-Made Trips inside the unified page & confirm preserved selections remain
  await page.getByTestId('mode-switch-group-trips').click();
  await expect(page).toHaveURL(/\/plan\?.*mode=packages/);
  await expect(page.getByTestId('travel-mode-switcher')).toContainText(/Manali/i);

  expect(consoleErrors).toEqual([]);

  // 7. Mobile overflow & Accessibility (WCAG 2.1 AA) check on /plan
  await page.getByTestId('mode-switch-plan-own').click();
  await expect(page.getByTestId('roadmap-ai-copilot')).toBeVisible({ timeout: 20000 });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);

  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const blocking = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(blocking).toEqual([]);
});

test('Individual member ages & Automatic Lowest Price Selection System work end-to-end', async ({ page }) => {
  // 1. HomePage Structured Search: Two-row layout (Row 1: Pickup/Dest/Start/End; Row 2: Travellers, dynamic manual ages, Search)
  await page.goto('/');
  const row1 = page.getByTestId('hero-search-row-1');
  const row2 = page.getByTestId('hero-search-row-2');
  await expect(row1.getByLabel('Pickup Location')).toBeVisible();
  await expect(row1.getByLabel('Destination')).toBeVisible();
  await expect(row1.getByLabel('Start Date')).toBeVisible();
  await expect(row1.getByLabel('End Date')).toBeVisible();
  await expect(row2.getByRole('combobox', { name: /Number of Travellers/i })).toBeVisible();
  await expect(row2.getByRole('button', { name: /^Search$/ })).toBeVisible();

  const heroFilterAges = page.getByTestId('hero-filter-ages');
  const travellersBoxEl = page.getByTestId('hero-travellers-box');
  await expect(travellersBoxEl).toBeVisible();
  await row2.getByRole('combobox', { name: /Number of Travellers/i }).selectOption('1');
  await expect(heroFilterAges).toBeVisible();
  await expect(heroFilterAges.getByLabel('Member 1 Age')).toBeVisible();
  const [pickupRect, travRect, agesRect] = await Promise.all([
    row1.locator('label').first().boundingBox(),
    travellersBoxEl.boundingBox(),
    heroFilterAges.boundingBox(),
  ]);
  expect(Math.abs(travRect.y - agesRect.y)).toBeLessThanOrEqual(2);
  expect(Math.abs(travRect.height - pickupRect.height)).toBeLessThanOrEqual(2);
  expect(Math.abs(agesRect.height - pickupRect.height)).toBeLessThanOrEqual(2);
  expect(Math.abs(pickupRect.width - travRect.width)).toBeLessThanOrEqual(2);
  await row2.getByRole('combobox', { name: /Number of Travellers/i }).selectOption('3');
  await expect(heroFilterAges.getByLabel('Member 3 Age')).toBeVisible();
  await row2.getByRole('combobox', { name: /Number of Travellers/i }).selectOption('2');
  await expect(heroFilterAges.getByLabel('Member 3 Age')).toHaveCount(0);
  await row2.getByRole('combobox', { name: /Number of Travellers/i }).selectOption('3');
  await expect(heroFilterAges.getByLabel('Member 3 Age')).toBeVisible();

  const startDay = new Date(Date.now() + (10 * 86400000)).toISOString().slice(0, 10);
  const endDay = new Date(Date.now() + (20 * 86400000)).toISOString().slice(0, 10);
  await row1.getByLabel('Pickup Location').fill('Indore');
  await row1.getByLabel('Destination').fill('Manali');
  await row1.getByLabel('Start Date').fill(startDay);
  await row1.getByLabel('End Date').fill(endDay);

  await row2.getByRole('button', { name: /^Search$/ }).click();
  await expect(heroFilterAges.getByText(/Enter age for Member 1/i)).toBeVisible();
  await heroFilterAges.getByLabel('Member 1 Age').fill('35');
  await heroFilterAges.getByLabel('Member 2 Age').fill('9');
  await heroFilterAges.getByLabel('Member 3 Age').fill('68');
  await expect(heroFilterAges).toContainText(/1 Adult/i);
  await expect(heroFilterAges).toContainText(/1 Child/i);
  await expect(heroFilterAges).toContainText(/1 Senior Citizen/i);
  await row2.getByRole('button', { name: /^Search$/ }).click();
  await expect(page).toHaveURL(/\/trips\?.*startDate=.*returnDate=.*travellers=3.*ages=35%2C9%2C68|\/trips\?.*startDate=.*returnDate=.*travellers=3.*ages=35,9,68/);

  // Verify dynamic minimum price range on /trips (Indore -> Manali hides fixed caps below ₹13,499)
  await page.goto('/trips?city=Indore&q=Manali&travellers=2&ages=35,68');
  await expect(page.getByTestId('trips-main-panel')).toContainText(/Lowest Price Available/i);
  await expect(page.getByTestId('trips-main-panel')).toContainText(/₹13,499/);
  await expect(page.getByRole('radio', { name: /≤ ₹13,499/ })).toBeVisible();
  await expect(page.getByRole('radio', { name: /≤ ₹5,000/ })).toHaveCount(0);

  // Verify TripDetailPage automatically selects lowest-priced available departure and displays mandatory Member ages
  await page.goto('/trips/manali-adventure-trail-from-indore');
  await expect(page.getByText('Lowest Price Available').first()).toBeVisible();
  const detailAges = page.getByTestId('desktop-detail-age-section');
  await expect(detailAges.getByLabel('Member 1 Age')).toBeVisible();
  await page.getByRole('button', { name: 'Book now' }).first().click();
  await expect(detailAges.getByText(/Enter age for Member 1/i)).toBeVisible();
  await page.getByRole('button', { name: '+' }).first().click();
  await page.getByRole('button', { name: '+' }).first().click();
  await expect(detailAges.getByLabel('Member 3 Age')).toBeVisible();
  await detailAges.getByLabel('Member 1 Age').fill('35');
  await detailAges.getByLabel('Member 2 Age').fill('9');
  await detailAges.getByLabel('Member 3 Age').fill('68');
  await expect(detailAges).toContainText(/1 Adult/i);
  await expect(detailAges).toContainText(/1 Child/i);
  await expect(detailAges).toContainText(/1 Senior/i);

  // 2. HomePage Plan Custom Route tab asks for every member age and triggers Automatic Lowest Price Selection on /plan
  await page.goto('/');
  await page.getByRole('tab', { name: /Plan Custom Route/i }).click();
  await page.getByRole('combobox', { name: 'From' }).fill('Indore');
  await page.getByRole('combobox', { name: 'To', exact: true }).fill('Manali');
  await page.getByRole('spinbutton', { name: 'Days' }).fill('4');
  await page.getByRole('spinbutton', { name: 'Travellers' }).fill('3');
  const heroRouteAges = page.getByTestId('hero-route-ages');
  await expect(heroRouteAges).toBeVisible();
  await expect(heroRouteAges.getByLabel('Member 3 Age')).toBeVisible();
  await heroRouteAges.getByLabel('Member 1 Age').fill('35');
  await heroRouteAges.getByLabel('Member 2 Age').fill('9');
  await heroRouteAges.getByLabel('Member 3 Age').fill('68');
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/planner/itinerary') && r.request().method() === 'POST'),
    page.getByRole('button', { name: /Plan Trip/i }).click(),
  ]);
  await expect(page).toHaveURL(/\/plan\?/);
  await expect(page.getByTestId('roadmap-highlights-strip')).toContainText(/1 Adult · 1 Child · 1 Senior/i);

  // Check Pricing Section: auto-selected lowest available package, dynamic range, and Book Package on EVERY card
  const pricingSection = page.getByTestId('pricing-section');
  await expect(pricingSection).toBeVisible();
  await expect(pricingSection.getByTestId('lowest-price-badge')).toContainText('Lowest Price Available');
  const firstSelectedCard = pricingSection.locator('[data-testid="pricing-package-card"][data-selected="true"]');
  await expect(firstSelectedCard).toHaveAttribute('data-lowest', 'true');
  const allPricingCards = pricingSection.locator('[data-testid="pricing-package-card"]');
  const cardCount = await allPricingCards.count();
  expect(cardCount).toBeGreaterThanOrEqual(5);
  await expect(pricingSection.locator('[data-testid="pricing-package-card"] [data-testid="pricing-book-btn"]')).toHaveCount(cardCount);
  const nonOrganizedCard = pricingSection.locator('[data-testid="pricing-package-card"]').filter({ hasText: /Train Package|Bus Package|Flight Package/i }).first();
  await nonOrganizedCard.getByTestId('pricing-book-btn').click();
  const bookingModal = page.getByTestId('package-booking-modal');
  await expect(bookingModal).toBeVisible();
  await expect(bookingModal).toContainText(/Booking\.com|RedBus|IRCTC|Google Flights/i);
  await page.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(bookingModal).toHaveCount(0);
  const initialSummaryText = await pricingSection.getByTestId('pricing-selected-summary').innerText();

  // Changing preference (Accommodation -> Resort) automatically updates package prices & auto-selected lowest package
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/planner/package-pricing') && r.request().method() === 'POST'),
    page.getByLabel('Accommodation').selectOption('resort'),
  ]);
  await expect(pricingSection.locator('[data-testid="pricing-package-card"][data-selected="true"]')).toHaveAttribute('data-lowest', 'true');
  const updatedSummaryText = await pricingSection.getByTestId('pricing-selected-summary').innerText();
  expect(updatedSummaryText).not.toEqual(initialSummaryText);

  // Changing travel date automatically updates pricing and keeps cheapest valid package selected
  const futureDate = new Date(Date.now() + (15 * 86400000)).toISOString().slice(0, 10);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/planner/package-pricing') && r.request().method() === 'POST'),
    page.getByLabel('Start Date').fill(futureDate),
  ]);
  await expect(pricingSection.locator('[data-testid="pricing-package-card"][data-selected="true"]')).toHaveAttribute('data-lowest', 'true');

  // Changing destination dynamically updates pricing section range and cheapest package
  await page.getByRole('combobox', { name: 'Destination', exact: true }).fill('Goa');
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/planner/itinerary') && r.request().method() === 'POST'),
    page.getByRole('button', { name: /Plan & Compare/i }).click(),
  ]);
  await expect(pricingSection).toContainText(/Indore → Goa/i);
  await expect(pricingSection.locator('[data-testid="pricing-package-card"][data-selected="true"]')).toHaveAttribute('data-lowest', 'true');

  await page.getByRole('tab', { name: 'Explore Destination' }).click();
  await expect(page.getByTestId('explore-hotel-guidance')).toBeVisible();
  await page.getByRole('tab', { name: 'Add-ons & Budget Calculator' }).click();
  const perPersonBox = page.getByTestId('budget-per-person-breakdown');
  await expect(perPersonBox).toBeVisible();
  await expect(perPersonBox).toContainText(/Traveller 1.*35 yrs/i);
  await expect(perPersonBox).toContainText(/Traveller 2.*9 yrs/i);
  await expect(perPersonBox).toContainText(/Traveller 3.*68 yrs/i);

  // 3. ComparePage asks for manual Member ages alongside Travellers
  await page.goto('/compare?trips=rishikesh-adventure-weekend,nainital-lakes-weekend');
  await page.getByRole('combobox', { name: 'Travellers' }).selectOption('3');
  const compareAges = page.getByTestId('compare-ages-section');
  await expect(compareAges).toBeVisible();
  await compareAges.getByLabel('Member 1 Age').fill('35');
  await compareAges.getByLabel('Member 2 Age').fill('9');
  await compareAges.getByLabel('Member 3 Age').fill('68');
  await expect(page.getByRole('table')).toContainText(/1 Adult · 1 Child · 1 Senior/i);
  await expect(page.getByRole('table')).not.toContainText(/score|rating|best/i);

  // 4. TripsPage banner keeps multi-digit manual age input mounted while typing
  await page.goto('/trips?travellers=2');
  const bannerAges = page.getByTestId('trips-banner-ages');
  await expect(bannerAges).toBeVisible();
  await bannerAges.getByLabel('Member 1 Age').fill('35');
  await bannerAges.getByLabel('Member 2 Age').click();
  await bannerAges.getByLabel('Member 2 Age').pressSequentially('68');
  await expect(bannerAges.getByLabel('Member 2 Age')).toHaveValue('68');
  await expect(page).toHaveURL(/ages=35%2C68|ages=35,68/);

  // 5. DecidePage requires manual member ages in guided mode
  await page.goto('/decide');
  await page.getByRole('tab', { name: /Structured Search|Choose step by step/i }).click();
  await page.getByRole('button', { name: /6.*Travellers/i }).click();
  await page.getByRole('combobox', { name: /Travellers/i }).selectOption('2');
  const decideAges = page.getByTestId('decide-traveller-ages');
  await expect(decideAges.getByLabel('Member 2 Age')).toBeVisible();
  await page.getByRole('button', { name: /Find trips/i }).click();
  await expect(decideAges.getByText(/Enter age for Member 1/i)).toBeVisible();
  await decideAges.getByLabel('Member 1 Age').fill('35');
  await decideAges.getByLabel('Member 2 Age').fill('68');
  await page.getByRole('button', { name: /Find trips/i }).click();
  await expect(page.locator('#understood-h')).toBeVisible();

  // 6. BookPage Step 0 always displays mandatory Member Age inputs alongside seat count and syncs to Step 1
  await apiLogin(page.request, accounts.traveller);
  await page.goto('/trips/manali-adventure-trail-from-indore/book');
  const bookStep0Ages = page.getByTestId('book-step0-ages');
  await expect(bookStep0Ages.getByLabel('Member 1 Age')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue' })).toBeDisabled();
  await bookStep0Ages.getByLabel('Member 1 Age').focus();
  await bookStep0Ages.getByLabel('Member 1 Age').blur();
  await expect(bookStep0Ages.getByText(/Enter age for Member 1/i)).toBeVisible();
  await page.getByRole('button', { name: '+' }).click();
  await expect(bookStep0Ages.getByLabel('Member 2 Age')).toBeVisible();
  await bookStep0Ages.getByLabel('Member 1 Age').fill('35');
  await bookStep0Ages.getByLabel('Member 2 Age').fill('9');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByLabel(/^Age/i).nth(0)).toHaveValue('35');
  await expect(page.getByLabel(/^Age/i).nth(1)).toHaveValue('9');
});
