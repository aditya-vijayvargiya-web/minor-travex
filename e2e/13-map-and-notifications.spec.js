const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const { accounts, apiLogin, uiLogin, csrfHeaders, horizontalOverflow } = require('./helpers');

test('Interactive Trip Planner Map supports live search, pin placement, marker drag, route alternatives, resizing, controls, and mobile layout', async ({ page, context }) => {
  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(String(err)));

  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 22.7196, longitude: 75.8577 });

  await page.goto('/plan');
  const mapPanel = page.getByTestId('interactive-route-map');
  await expect(mapPanel).toBeVisible();
  await expect(mapPanel.locator('.leaflet-container')).toBeVisible();

  // 1. Resizable map container via slider handle
  const canvas = mapPanel.locator('.leaflet-container');
  const initialBox = await canvas.boundingBox();
  const slider = mapPanel.getByRole('slider', { name: 'Resize map height' });
  await slider.focus();
  await slider.press('ArrowDown');
  await page.waitForTimeout(150);
  const grownBox = await canvas.boundingBox();
  expect(grownBox.height).toBeGreaterThan(initialBox.height);

  await slider.press('ArrowUp');
  await page.waitForTimeout(150);
  const shrunkBox = await canvas.boundingBox();
  expect(shrunkBox.height).toBeLessThan(grownBox.height);

  // 2. Zoom controls & Reset view
  const zoomTextBefore = await mapPanel.locator('[aria-live="polite"]').innerText();
  await mapPanel.getByRole('button', { name: 'Zoom in' }).click();
  await page.waitForTimeout(150);
  const zoomTextIn = await mapPanel.locator('[aria-live="polite"]').innerText();
  expect(Number(zoomTextIn.replace(/\D/g, ''))).toBeGreaterThan(Number(zoomTextBefore.replace(/\D/g, '')));
  await mapPanel.getByRole('button', { name: 'Zoom out' }).click();
  await page.waitForTimeout(150);

  // 3. Dynamic route calculation on pickup & destination entry without page reload
  await page.getByRole('combobox', { name: 'Starting location' }).fill('Indore');
  await page.getByRole('combobox', { name: 'Destination', exact: true }).fill('Bhopal');
  await expect(mapPanel).toContainText(/Estimated Distance/i, { timeout: 20000 });
  await expect(mapPanel).toContainText(/\d+\s*km/, { timeout: 15000 });
  await expect.poll(async () => mapPanel.locator('.leaflet-overlay-pane path').count(), { timeout: 15000 }).toBeGreaterThanOrEqual(2);

  // 4. Current location button sets pickup on map
  await mapPanel.getByRole('button', { name: /My Location/i }).click();
  await expect(mapPanel).toContainText(/\d+\s*km/, { timeout: 15000 });

  // 5. Click-to-pin destination on map & drag marker
  await mapPanel.getByRole('button', { name: /Pin Destination/i }).click();
  const cBox = await canvas.boundingBox();
  await page.mouse.click(cBox.x + cBox.width * 0.62, cBox.y + cBox.height * 0.48);
  await expect(mapPanel).toContainText(/\d+\s*km/, { timeout: 15000 });

  const destMarker = mapPanel.locator('.travex-map-pin').last();
  const mBox = await destMarker.boundingBox();
  if (mBox) {
    await page.mouse.move(mBox.x + mBox.width / 2, mBox.y + mBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(mBox.x + mBox.width / 2 + 24, mBox.y + mBox.height / 2 - 18, { steps: 6 });
    await page.mouse.up();
    await expect(mapPanel).toContainText(/\d+\s*km/, { timeout: 15000 });
  }

  // 6. In-map search drawer & Reset view
  await mapPanel.getByRole('button', { name: /Search on map/i }).click();
  await expect(mapPanel.getByRole('combobox', { name: 'Map pickup search' })).toBeVisible();
  await mapPanel.getByRole('button', { name: 'Reset map view' }).click();

  // 7. Zero console/page errors, 390px mobile responsiveness, and Accessibility (WCAG 2.1 A/AA)
  await expect(mapPanel.getByRole('button', { name: /Switch map style/i })).toHaveCount(0);
  await expect(mapPanel.getByRole('button', { name: /map height/i })).toHaveCount(0);
  expect(consoleErrors).toEqual([]);

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);

  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const blockingA11y = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(blockingA11y).toEqual([]);
});

test('Real-time notification bell and history reflect login, booking, confirmation, departure updates, completion, and cancellation', async ({ page, browser }) => {
  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(String(err)));

  // Traveller logs in via UI -> triggers real-time login alert
  await page.goto('/login');
  await uiLogin(page, accounts.traveller);

  const bell = page.locator('[data-testid="notification-bell"]:visible').first();
  await expect(bell).toBeVisible({ timeout: 10000 });
  await bell.click();
  await expect(page.getByRole('dialog', { name: /Notifications panel|Recent notifications/i })).toContainText(/New sign-in/i, { timeout: 10000 });
  await page.keyboard.press('Escape');

  // Verify My Trips unified tabs (combined Saved & Planned, no Closed or Notifications tab, no header Add trusted contact button)
  await page.goto('/me/trips');
  const myTripsTabs = page.getByTestId('my-trips-tabs');
  await expect(myTripsTabs).toBeVisible();
  await expect(myTripsTabs.getByRole('tab', { name: /Notifications/i })).toHaveCount(0);
  await expect(myTripsTabs.getByRole('tab', { name: /Saved trips/i })).toHaveCount(0);
  await expect(myTripsTabs.getByRole('tab', { name: /Closed/i })).toHaveCount(0);
  await expect(myTripsTabs.getByRole('tab', { name: /Saved & Planned/i })).toBeVisible();

  const tripsRes = await page.request.get('/api/trips');
  const tripsJson = await tripsRes.json();
  const bookables = (tripsJson.data?.items || []).filter((tr) => tr.nextDeparture?._id && tr.nextDeparture._id !== undefined);
  expect(bookables.length).toBeGreaterThanOrEqual(2);
  const depId = bookables[0].nextDeparture._id;
  const depId2 = bookables[1].nextDeparture._id;

  const csrf = await csrfHeaders(page.request);
  const bookRes = await page.request.post('/api/bookings', {
    headers: csrf,
    data: {
      departureId: depId,
      seats: 1,
      contact: { name: 'Demo Traveller', email: accounts.traveller, phone: '+91 98765 43210' },
      travelers: [{ fullName: 'Demo Traveller', age: 26 }],
    },
  });
  expect(bookRes.status()).toBe(201);
  const bookingId = (await bookRes.json()).data._id;

  // Real-time update arrives in NotificationBell without page reload
  await bell.click();
  const bellDialog = page.getByRole('dialog', { name: /Notifications panel|Recent notifications/i });
  await expect(bellDialog).toContainText(/Booking request received/i, { timeout: 10000 });

  // Organiser confirms booking + updates driver/vehicle/pickup in separate context
  const orgCtx = await browser.newContext();
  await apiLogin(orgCtx.request, accounts.operator);
  const orgCsrf = await csrfHeaders(orgCtx.request);
  const confRes = await orgCtx.request.post(`/api/operator/bookings/${bookingId}/confirm`, {
    headers: orgCsrf,
    data: { note: 'Confirmed via E2E' },
  });
  expect(confRes.status()).toBe(200);
  await expect(bellDialog).toContainText(/Booking confirmed/i, { timeout: 10000 });

  const updDep = await orgCtx.request.put(`/api/operator/departures/${depId}`, {
    headers: orgCsrf,
    data: {
      pickupPoint: 'ISBT Platform 7',
      reportingTime: '06:15 AM',
      driverName: 'Harish Chauhan',
      driverPhone: '+91 98111 77889',
      vehicleModel: 'Volvo Semi-Sleeper',
      vehicleNumber: 'HP01T9090',
    },
  });
  expect(updDep.status()).toBe(200);
  await expect(bellDialog).toContainText(/Trip update:/i, { timeout: 10000 });
  await expect(bellDialog).toContainText(/ISBT Platform 7|Harish Chauhan|pickup/i);

  const compDep = await orgCtx.request.post(`/api/operator/departures/${depId}/complete`, {
    headers: orgCsrf,
    data: {},
  });
  expect(compDep.status()).toBe(200);
  await expect(bellDialog).toContainText(/Trip completed/i, { timeout: 10000 });
  await orgCtx.close();

  // Second booking is cancelled -> cancellation alert arrives in real time
  const bookRes2 = await page.request.post('/api/bookings', {
    headers: csrf,
    data: {
      departureId: depId2,
      seats: 1,
      contact: { name: 'Demo Traveller', email: accounts.traveller, phone: '+91 98765 43210' },
      travelers: [{ fullName: 'Demo Traveller', age: 27 }],
    },
  });
  expect(bookRes2.status()).toBe(201);
  const bookingId2 = (await bookRes2.json()).data._id;
  const cancelRes = await page.request.post(`/api/bookings/${bookingId2}/cancel`, {
    headers: csrf,
    data: { reason: 'Change of plans' },
  });
  expect(cancelRes.status()).toBe(200);
  await expect(bellDialog).toContainText(/Booking cancelled/i, { timeout: 10000 });

  // Mark all read clears unread count
  await bellDialog.getByRole('button', { name: /Mark all read/i }).click();
  await expect(bellDialog.getByRole('button', { name: /Mark all read/i })).toHaveCount(0);

  expect(consoleErrors).toEqual([]);
});
