/* AI discovery (public).
     GET  /api/discover/status            { ai: boolean }
     POST /api/discover/interpret          { text } → { prefs, summary, ambiguities, mode, notice? }
     POST /api/discover/search             { prefs } → { summary, results, alternatives, explanation }
     POST /api/discover/trips/:slug/ask    { question } → { answered, answer, sources, mode, notice? }
   Search never calls an AI provider: it is deterministic over published packages and live
   inventory. Interpretation and answers fall back to rule-based logic without a key. */
const router = require('express').Router();
const { TripPackage, Operator, Place, TripDeparture, SearchLog, SavedRecommendation } = require('../models');
const { verifyToken, optionalAuth } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const { badRequest, notFoundErr } = require('../utils/http');
const { rateLimit } = require('../middleware/rateLimit');
const { status } = require('../services/ai/provider');
const { interpret } = require('../services/discovery/interpret');
const { normalisePrefs, summarise } = require('../services/discovery/prefs');
const { searchTrips } = require('../services/discovery/engine');
const { askTrip, buildContext } = require('../services/discovery/ask');
const { suggestPlaces } = require('../services/discovery/suggest');
const { recommendDestinations, filterExploreCatalog, getTourismStatsDashboard } = require('../services/discovery/recommender');
const { estimateRoutePrices } = require('../services/discovery/transportEstimate');
const { getDestinationWeather } = require('../services/discovery/weather');
const { wrapCached } = require('../services/cache');
const { effectiveLang } = require('../utils/locale');
const { msg } = require('../locales/messages');
const { processAssistantMessage } = require('../services/consultant/assistantEngine');
const { clearSession } = require('../services/consultant/sessionStore');
const { getVoiceProviderCapabilities, transcribeAudioBuffer, synthesizeSpeech } = require('../services/voice/speechProviders');

const aiLimiter = rateLimit({ windowMs: 60000, max: Number(process.env.AI_RATE_LIMIT_PER_MIN) || 20, name: 'ai', store: 'fast' });
const searchLimiter = rateLimit({ windowMs: 60000, max: 60, name: 'search', store: 'fast' });

async function placeIndex() {
  return wrapCached('india:discover_place_index', {
    ttlSec: 300,
    fetcher: () => Place.find({ contentStatus: 'published' }, 'slug name kind aliases').lean(),
  });
}

router.get('/status', (req, res) => res.json({ success: true, data: { ai: status().configured } }));

router.post('/interpret', aiLimiter, optionalAuth, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const text = String(req.body?.text || '').trim();
  if (text.length < 3) throw badRequest(msg(lang, 'discover.tellUsTrip'));
  if (text.length > 500) throw badRequest(msg(lang, 'discover.under500Chars'));
  const out = await interpret(text, { places: await placeIndex(), lang });
  res.json({ success: true, data: { ...out, summary: summarise(out.prefs, new Date(), lang) } });
}));

router.post('/search', searchLimiter, optionalAuth, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const prefs = normalisePrefs(req.body?.prefs || {});
  const out = await searchTrips(prefs, { lang });
  if (prefs.destination || prefs.departureCity) {
    SearchLog.create({
      destination: prefs.destination?.name || prefs.destination?.text || '',
      pickupCity: prefs.departureCity?.name || prefs.departureCity?.text || '',
      category: (prefs.moods || [])[0] || '',
      resultCount: out.counts.exact,
      source: 'ai_discover',
      user: req.user?._id || null,
    }).catch(() => { });
  }
  res.json({
    success: true,
    data: {
      prefs,
      summary: summarise(prefs, new Date(), lang),
      results: out.results,
      alternatives: out.alternatives,
      explanation: out.explanation,
      counts: { published: out.counts.published, exact: out.counts.exact },
      ...(out.optimization ? { optimization: out.optimization } : {}),
    },
  });
}));

router.post('/trips/:slug/ask', aiLimiter, optionalAuth, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const question = String(req.body?.question || '').trim();
  if (question.length < 3) throw badRequest(msg(lang, 'discover.askQuestion'));
  if (question.length > 300) throw badRequest(msg(lang, 'discover.under300Chars'));
  const pkg = await TripPackage.findOne({ slug: req.params.slug }).lean();
  if (!pkg) throw notFoundErr(msg(lang, 'discover.tripNotFound'));
  const operator = pkg && await Operator.findById(pkg.operator).lean();
  const isPublic = pkg && pkg.status === 'published' && operator?.status === 'approved';
  const isOwner = pkg && req.user && operator && String(operator.owner) === String(req.user._id);
  if (!isPublic && !isOwner && req.user?.role !== 'admin') throw notFoundErr(msg(lang, 'discover.tripNotFound'));
  const deps = await TripDeparture.find({ package: pkg._id, status: { $ne: 'cancelled' }, startDate: { $gte: new Date() } }).sort({ startDate: 1 }).lean();
  const answer = await askTrip(buildContext(pkg, deps, operator), question, { lang });
  res.json({ success: true, data: answer });
}));

router.post('/personal-suggestions', aiLimiter, optionalAuth, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const body = req.body || {};
  const likes = Array.isArray(body.likes) ? body.likes : [];
  const dislikes = Array.isArray(body.dislikes) ? body.dislikes : [];
  const notes = String(body.notes || '').trim();
  const hasPrefs = Boolean(body.budget || body.season || body.activityLevel || body.safetyPreference || body.popularity || body.travellerType || (Array.isArray(body.scenery) && body.scenery.length));
  if (!likes.length && !dislikes.length && notes.length < 3 && !hasPrefs) {
    throw badRequest(msg(lang, 'discover.pickFilterOrNote'));
  }
  if (notes.length > 300) throw badRequest(msg(lang, 'discover.notesMax300'));
  const data = await suggestPlaces({
    likes,
    dislikes,
    notes,
    lang,
    budget: body.budget || '',
    season: body.season || '',
    ageGroup: body.ageGroup || '',
    activityLevel: body.activityLevel || '',
    safetyPreference: body.safetyPreference || '',
    popularity: body.popularity || '',
    travellerType: body.travellerType || '',
    scenery: Array.isArray(body.scenery) ? body.scenery : [],
  });
  res.json({ success: true, data });
}));

router.post('/recommend', searchLimiter, optionalAuth, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const body = req.body || {};
  const data = await recommendDestinations({
    likes: Array.isArray(body.likes) ? body.likes : [],
    interests: Array.isArray(body.interests) ? body.interests : [],
    dislikes: Array.isArray(body.dislikes) ? body.dislikes : [],
    scenery: Array.isArray(body.scenery) ? body.scenery : [],
    budget: body.budget || '',
    season: body.season || '',
    ageGroup: body.ageGroup || '',
    activityLevel: body.activityLevel || '',
    safetyPreference: body.safetyPreference || '',
    popularity: body.popularity || '',
    travellerType: body.travellerType || '',
    notes: String(body.notes || '').trim().slice(0, 300),
    limit: Number(body.limit) || 8,
    lang,
  });
  res.json({ success: true, data });
}));

router.get('/destinations', searchLimiter, asyncHandler(async (req, res) => {
  const data = await filterExploreCatalog({
    q: req.query.q || '',
    interest: req.query.interest || '',
    type: req.query.type || '',
    budget: req.query.budget || '',
    season: req.query.season || '',
    popularity: req.query.popularity || '',
    limit: req.query.limit || 24,
  });
  res.json({ success: true, data });
}));

router.get('/tourism-stats', searchLimiter, optionalAuth, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const data = await getTourismStatsDashboard({ lang });
  res.json({ success: true, data });
}));

router.get('/recommendations/saved', verifyToken, asyncHandler(async (req, res) => {
  const items = await SavedRecommendation.find({ user: req.user._id }).sort({ updatedAt: -1 }).limit(30).lean();
  res.json({ success: true, data: items });
}));

router.post('/recommendations/save', verifyToken, asyncHandler(async (req, res) => {
  const { destinationSlug, destinationName, state = '', matchScore = 80, preferencesSnapshot = {}, reasons = [], sourceModels = [] } = req.body || {};
  if (!destinationSlug || !destinationName) {
    throw badRequest(msg(effectiveLang(req), 'discover.destSlugNameRequired'));
  }
  const doc = await SavedRecommendation.findOneAndUpdate(
    { user: req.user._id, destinationSlug: String(destinationSlug).trim().toLowerCase() },
    {
      $set: {
        user: req.user._id,
        destinationSlug: String(destinationSlug).trim().toLowerCase(),
        destinationName: String(destinationName).trim(),
        state: String(state || '').trim(),
        matchScore: Math.min(100, Math.max(0, Number(matchScore) || 75)),
        preferencesSnapshot,
        reasons: Array.isArray(reasons) ? reasons.slice(0, 5) : [],
        sourceModels: Array.isArray(sourceModels) ? sourceModels.slice(0, 5) : ['stravl_calibrated'],
      },
    },
    { upsert: true, returnDocument: 'after' },
  ).lean();
  res.status(201).json({ success: true, data: doc });
}));

router.get('/route-prices', searchLimiter, optionalAuth, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const from = String(req.query?.from || 'Delhi').trim();
  const to = String(req.query?.to || '').trim();
  if (to.length < 2) throw badRequest(msg(lang, 'planner.missingDestination'));
  const data = await estimateRoutePrices({ from, to, lang });
  res.json({ success: true, data });
}));

router.get('/weather', searchLimiter, optionalAuth, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const place = String(req.query?.place || '').trim();
  if (place.length < 2) throw badRequest(msg(lang, 'planner.missingDestination'));
  const data = await getDestinationWeather(place, { lang });
  res.json({ success: true, data });
}));

router.get('/assistant/status', (req, res) => {
  res.json({
    success: true,
    data: {
      ai: status(),
      voice: getVoiceProviderCapabilities(effectiveLang(req)),
    },
  });
});

router.post('/assistant/chat', aiLimiter, optionalAuth, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const { text = '', sessionId, confirmedAction = null, currentRoute = null } = req.body || {};
  const cleanText = String(text || '').trim();
  if (!confirmedAction && cleanText.length < 1) {
    throw badRequest(msg(lang, 'discover.sayOrTypeFirst'));
  }
  if (cleanText.length > 800) {
    throw badRequest(msg(lang, 'discover.msgTooLong800'));
  }
  const result = await processAssistantMessage({
    text: cleanText,
    sessionId,
    lang,
    user: req.user || null,
    confirmedAction,
    currentRoute,
  });
  res.json({ success: true, data: result });
}));

router.post('/assistant/clear', optionalAuth, (req, res) => {
  const { sessionId } = req.body || {};
  const cleared = sessionId ? clearSession(sessionId, req.user?._id || null) : true;
  res.json({ success: true, data: { cleared } });
});

router.post('/assistant/transcribe', aiLimiter, optionalAuth, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const { audioBase64 = '', mimeType = 'audio/webm' } = req.body || {};
  const result = await transcribeAudioBuffer({ audioBase64, mimeType, lang });
  res.json({ success: true, data: result });
}));

router.post('/assistant/speak', aiLimiter, optionalAuth, asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const { text = '', speakingRate = 1.0, voiceName = '' } = req.body || {};
  const out = await synthesizeSpeech({ text, lang, speakingRate, voiceName });
  if (!out.configured || !out.audioBuffer) {
    res.json({ success: true, data: { configured: false, provider: out.provider } });
    return;
  }
  res.setHeader('Content-Type', out.mimeType || 'audio/mpeg');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(out.audioBuffer);
}));

module.exports = router;
