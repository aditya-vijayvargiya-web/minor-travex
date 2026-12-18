/* Live currency exchange rates (Frankfurter ECB) and public holiday checks (Nager.Date).
   Both APIs are free, key-less public datasets with explicit TTL caching and graceful fallback. */
const { fetchJson } = require('./httpClient');
const { cachedFetch } = require('./cache');

const FX_TTL_MS = 6 * 60 * 60 * 1000;
const HOLIDAY_TTL_MS = 24 * 60 * 60 * 1000;

async function getCurrencyRates(base = 'INR') {
  const cleanBase = String(base || 'INR').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3) || 'INR';
  const res = await cachedFetch(`fx:${cleanBase}`, {
    provider: 'frankfurter',
    ttlMs: FX_TTL_MS,
    fetcher: async () => {
      const r = await fetchJson(
        `https://api.frankfurter.dev/v1/latest?base=${encodeURIComponent(cleanBase)}`,
        { timeoutMs: 4500, retries: 1 },
      );
      if (!r.ok || !r.data?.rates) return { ok: false, error: r.error || 'Exchange rate service unavailable' };
      return {
        ok: true,
        provider: 'Frankfurter (ECB)',
        data: {
          base: r.data.base || cleanBase,
          date: r.data.date || '',
          rates: r.data.rates,
        },
      };
    },
  });

  if (!res.ok) {
    return { available: false, base: cleanBase, reason: res.error || 'Currency exchange rates unavailable' };
  }
  return {
    available: true,
    base: res.data.base,
    date: res.data.date,
    rates: res.data.rates,
    source: res.provider,
    dataStatus: res.dataStatus,
    fetchedAt: res.fetchedAt,
  };
}

async function convertCurrency(amountRaw, from = 'INR', to = 'USD') {
  const amount = Number(amountRaw);
  const src = String(from || 'INR').toUpperCase();
  const dst = String(to || 'USD').toUpperCase();
  if (!Number.isFinite(amount) || amount < 0) {
    return { available: false, reason: 'Amount must be a non-negative number' };
  }
  if (src === dst) {
    return { available: true, amount, from: src, to: dst, converted: amount, rate: 1, dataStatus: 'exact' };
  }
  const fx = await getCurrencyRates(src);
  if (!fx.available || !fx.rates?.[dst]) {
    return { available: false, from: src, to: dst, reason: fx.reason || `Rate for ${dst} unavailable` };
  }
  const rate = fx.rates[dst];
  return {
    available: true,
    from: src,
    to: dst,
    amount,
    rate,
    converted: Number((amount * rate).toFixed(2)),
    date: fx.date,
    source: fx.source,
    dataStatus: fx.dataStatus,
    fetchedAt: fx.fetchedAt,
  };
}

async function getPublicHolidays({ year, countryCode = 'IN', startDate = '', endDate = '' } = {}) {
  const targetYear = Number(year) || (startDate ? Number(startDate.slice(0, 4)) : new Date().getFullYear());
  const cc = String(countryCode || 'IN').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2);
  if (!cc) return { available: false, holidays: [], reason: 'Country code unavailable' };

  const res = await cachedFetch(`holidays:${targetYear}:${cc}`, {
    provider: 'nager_date',
    ttlMs: HOLIDAY_TTL_MS,
    fetcher: async () => {
      const r = await fetchJson(
        `https://date.nager.at/api/v3/PublicHolidays/${targetYear}/${cc}`,
        { timeoutMs: 4000, retries: 0 },
      );
      if (r.status === 204 || r.status === 404) {
        return { ok: false, error: `Public holiday calendar is not published for ${cc} on Nager.Date` };
      }
      if (!r.ok || !Array.isArray(r.data)) {
        return { ok: false, error: r.error || 'Holiday lookup failed' };
      }
      return {
        ok: true,
        provider: 'Nager.Date',
        data: r.data.map((h) => ({ date: h.date, localName: h.localName, name: h.name })),
      };
    },
  });

  if (!res.ok) {
    return { available: false, holidays: [], countryCode: cc, reason: res.error };
  }

  let holidays = res.data;
  if (startDate && endDate) {
    holidays = holidays.filter((h) => h.date >= startDate && h.date <= endDate);
  } else {
    holidays = holidays.slice(0, 8);
  }
  return {
    available: true,
    countryCode: cc,
    holidays,
    source: res.provider,
    dataStatus: res.dataStatus,
    fetchedAt: res.fetchedAt,
  };
}

module.exports = { getCurrencyRates, convertCurrency, getPublicHolidays };
