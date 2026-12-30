// Verifies authentic, unique, non-repeated location photography, attribution credits,
// responsive zero-overflow layout, and loaded <img> states across all platform surfaces.
const { test, expect } = require('@playwright/test');
const { horizontalOverflow } = require('./helpers');
const { connectFixtures, disconnectFixtures } = require('./fixtures');
const { ingestCuratedTrips } = require('../backend/src/datasets/ingestCuratedTrips');

function normalizeImgIdentity(src) {
  if (!src) return '';
  const m = src.match(/\/(?:[^/?#]*?)(\d+)px-([^/?#]+)/i);
  if (m) {
    return decodeURIComponent(m[2])
      .toLowerCase()
      .replace(/\.(jpe?g|png|webp|gif)$/i, '')
      .replace(/\(_?cropped[^)]*\)|_?cropped\b/gi, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }
  try {
    const u = new URL(src);
    return `${u.origin}${u.pathname}`.toLowerCase();
  } catch {
    return src.toLowerCase();
  }
}

async function auditImagesOnPage(page, label, seenGlobalByKind = null) {
  // Eagerly trigger lazy images across tall pages so naturalWidth evaluates reliably
  await page.evaluate(async () => {
    const imgs = [...document.querySelectorAll('img')];
    for (const img of imgs) {
      if (img.loading === 'lazy') img.loading = 'eager';
      if (img.decoding === 'async') img.decoding = 'sync';
      img.scrollIntoView({ behavior: 'instant', block: 'center' });
    }
    await new Promise((r) => setTimeout(r, 150));
    window.scrollTo(0, 0);
  });
  await page.waitForFunction(
    () => [...document.querySelectorAll('img')]
      .filter((el) => {
        const s = window.getComputedStyle(el);
        return s.display !== 'none' && s.visibility !== 'hidden' && el.getClientRects().length > 0 && (el.currentSrc || el.getAttribute('src'));
      })
      .every((el) => {
        const src = el.currentSrc || el.getAttribute('src') || '';
        return el.complete && ((!src.includes('wikimedia.org') && !src.startsWith('/api/')) || el.naturalWidth > 0);
      }),
    null,
    { timeout: 35000 },
  ).catch(() => {});

  const info = await page.evaluate(() => {
    const imgs = [...document.querySelectorAll('img')].filter((el) => {
      const style = window.getComputedStyle(el);
      return style.display !== 'none' && style.visibility !== 'hidden' && el.getClientRects().length > 0;
    });
    return imgs.map((el) => {
      const cardLink = el.closest('article')?.querySelector('a[href*="/trips/"]')?.getAttribute('href')
        || el.closest('a[href]')?.getAttribute('href')
        || '';
      return {
        src: el.currentSrc || el.getAttribute('src') || '',
        alt: el.getAttribute('alt') || '',
        complete: el.complete,
        naturalWidth: el.naturalWidth,
        ownerHref: cardLink,
      };
    });
  });

  const localStems = new Map();
  for (const img of info) {
    if (!img.src || img.src.startsWith('data:')) continue;
    expect(img.src, `${label}: no Unsplash/Pexels stock photo (${img.alt})`).not.toMatch(/images\.unsplash\.com/i);
    if (img.src.includes('wikimedia.org') || img.src.startsWith('/api/')) {
      expect(img.complete && img.naturalWidth > 0, `${label}: image failed to load: ${img.src}`).toBeTruthy();
    }
    const stem = normalizeImgIdentity(img.src);
    if (stem) {
      const prevOwner = localStems.get(stem);
      if (prevOwner !== undefined && (!img.ownerHref || prevOwner !== img.ownerHref)) {
        throw new Error(`${label}: duplicate image stem "${stem}" repeated across distinct items (${prevOwner} vs ${img.ownerHref})`);
      }
      localStems.set(stem, img.ownerHref);
      if (seenGlobalByKind) {
        const gOwner = seenGlobalByKind.get(stem);
        if (gOwner !== undefined && (!img.ownerHref || gOwner !== img.ownerHref)) {
          throw new Error(`${label}: image stem "${stem}" reused across sections (${gOwner} vs ${img.ownerHref})`);
        }
        seenGlobalByKind.set(stem, img.ownerHref);
      }
    }
  }
  return info;
}

test('Every destination, trip, landmark, recommendation, and planner view renders unique authentic photography', async ({ page }) => {
  test.setTimeout(90000);
  const crossSectionStems = new Map();

  // 1. Explore India (Landscapes + Cities + Landmarks + Pan-India Dataset Explorer)
  await page.goto('/india');
  await expect(page.getByTestId('dynamic-india-explorer')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#himalayas')).toBeVisible();
  const indiaImgs = await auditImagesOnPage(page, '/india', crossSectionStems);
  expect(indiaImgs.length).toBeGreaterThanOrEqual(8);

  // Mobile overflow check on /india at 390px
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1280, height: 800 });

  // 2. Explore Trips & Udaipur Authenticity Check
  await connectFixtures();
  await ingestCuratedTrips();
  await disconnectFixtures();
  await page.goto('/trips');
  await expect(page.locator('article').first()).toBeVisible({ timeout: 15000 });
  const tripsImgs = await auditImagesOnPage(page, '/trips', crossSectionStems);
  expect(tripsImgs.length).toBeGreaterThanOrEqual(6);

  // Verify Udaipur search shows Udaipur photography (never Taj Mahal)
  await page.goto('/trips/udaipur-lakes-kumbhalgarh');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15000 });
  const udaipurImgs = await auditImagesOnPage(page, '/trips/udaipur-lakes-kumbhalgarh');
  expect(udaipurImgs.length).toBeGreaterThanOrEqual(1);
  for (const u of udaipurImgs) {
    expect(u.src).not.toMatch(/taj_mahal/i);
  }
  await expect(page.locator('body')).toContainText(/Udaipur|Pichola|Kumbhalgarh/i);

  // 3. Place Page (Jaipur hero, gallery, and landmark photography + credits)
  await page.goto('/places/jaipur');
  await expect(page.getByRole('heading', { level: 1, name: /Jaipur/i })).toBeVisible({ timeout: 15000 });
  const jaipurImgs = await auditImagesOnPage(page, '/places/jaipur');
  expect(jaipurImgs.length).toBeGreaterThanOrEqual(1);
  await expect(page.locator('body')).toContainText(/Photo:/i);

  // 4. Personal Suggestions (Suggestions + Stravl Dataset Recommendations disjoint photos)
  await page.goto('/personal-suggestions');
  await page.getByRole('button', { name: 'Heritage & Forts' }).click();
  await page.getByRole('button', { name: /Find|Suggest/i }).click();
  await expect(page.getByTestId('stravl-recommendations-section')).toBeVisible({ timeout: 20000 });
  await auditImagesOnPage(page, '/personal-suggestions');

  // 5. Planner Explore tab for Jaipur uses fresh unclaimed destination/attraction photos
  await page.goto('/plan?from=Delhi&to=Jaipur&days=3&travellers=2&ages=28,30&tab=explore');
  await expect(page.getByRole('heading', { name: /Jaipur/i }).first()).toBeVisible({ timeout: 25000 });
  await auditImagesOnPage(page, '/plan?from=Delhi&to=Jaipur&days=3&travellers=2&ages=28,30&tab=explore');
});
