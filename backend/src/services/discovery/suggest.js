/* Personal tourist-place suggestions from user likes & dislikes.
   Uses the configured AI provider (via callStructured) to rank and explain published
   places from MongoDB, with a deterministic keyword-scoring fallback when AI is unavailable. */
const { Place } = require('../../models');
const { callStructured, getConfig } = require('../ai/provider');
const { recommendDestinations } = require('./recommender');

const SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'One concise sentence summarising the match strategy.' },
    suggestions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          slug: { type: 'string', description: 'Exact slug from the provided place list' },
          reason: { type: 'string', description: '1-2 sentences explaining why this place fits their likes and avoids their dislikes' },
          bestFor: { type: 'string', description: 'Short 2-4 word highlight tag, e.g. "Peaceful mountain views"' },
        },
        required: ['slug', 'reason', 'bestFor'],
      },
    },
  },
  required: ['summary', 'suggestions'],
};

const cleanList = (arr) => (Array.isArray(arr) ? arr : [])
  .map((s) => String(s || '').trim())
  .filter(Boolean)
  .slice(0, 20);

function placeText(p) {
  const landscapes = (p.landscapes || []).filter(Boolean).map((l) => l.name).join(' ');
  const landmarks = (p.landmarks || []).map((m) => m.name).join(' ');
  const experiences = (p.experiences || []).join(' ');
  return `${p.name} ${p.state || ''} ${p.placeType || ''} ${p.theme || ''} ${p.intro || ''} ${landscapes} ${landmarks} ${experiences}`.toLowerCase();
}

const SYNONYMS = {
  mountains: ['mountain', 'himalaya', 'hill', 'peak', 'valley', 'snow', 'alpine'],
  snow: ['snow', 'winter', 'ski', 'glacier', 'himalaya'],
  beaches: ['beach', 'coast', 'island', 'sea', 'lagoon', 'shore'],
  coast: ['coast', 'beach', 'sea', 'island'],
  trekking: ['trek', 'trail', 'hike', 'pass', 'expedition'],
  adventure: ['adventure', 'rafting', 'trek', 'camp', 'paragliding', 'safari'],
  wildlife: ['wildlife', 'safari', 'forest', 'park', 'tiger', 'bird'],
  spiritual: ['spiritual', 'temple', 'ghat', 'monastery', 'ashram', 'pilgrim'],
  heritage: ['heritage', 'fort', 'palace', 'monument', 'ruin', 'history'],
  peaceful: ['peaceful', 'quiet', 'calm', 'serene', 'retreat', 'lake'],
  waterfalls: ['waterfall', 'lake', 'river', 'backwater'],
  lakes: ['lake', 'lagoon', 'backwater', 'river'],
};

function expandTerms(terms) {
  const out = [];
  for (const t of terms) {
    const words = t.split(/[\s/&,-]+/).map((w) => w.trim()).filter((w) => w.length > 2);
    for (const w of words) {
      out.push(w, w.replace(/s$/, ''));
      if (SYNONYMS[w]) out.push(...SYNONYMS[w]);
    }
  }
  return [...new Set(out)];
}

function scoreFallback(places, likes, dislikes, notes, lang = 'en') {
  const tLoc = SUGGEST_TEXT[lang] || SUGGEST_TEXT.en;
  const likeWords = expandTerms([...likes, ...(notes ? [notes] : [])].map((s) => s.toLowerCase()));
  const dislikeTerms = dislikes.map((s) => s.toLowerCase());
  const dislikeWords = expandTerms(dislikeTerms);

  const scored = places.map((p) => {
    const hay = placeText(p);
    const matchedLikes = likeWords.filter((w) => hay.includes(w));
    const matchedDislikes = dislikeWords.filter((w) => hay.includes(w));
    const dislikeHit = matchedDislikes.length
      || (dislikeTerms.some((d) => d.includes('city') || d.includes('cities')) && p.kind === 'city' ? 1 : 0);
    const score = matchedLikes.length * 3 - dislikeHit * 5 + (p.featured ? 1 : 0);
    return { p, score, matchedLikes, matchedDislikes };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 6).map(({ p, matchedLikes, matchedDislikes }) => {
    const reasonParts = [];
    if (matchedLikes.length) reasonParts.push(tLoc.reasonMatch.replace('{{likes}}', matchedLikes.slice(0, 3).join(', ')));
    else if (p.intro) reasonParts.push(p.intro);
    if (!matchedDislikes.length && dislikes.length) reasonParts.push(tLoc.reasonAvoid.replace('{{dislikes}}', dislikes.slice(0, 2).join(', ')));
    return {
      slug: p.slug,
      reason: reasonParts.join(' ') || tLoc.reasonPlace
        .replace('{{name}}', p.name)
        .replace('{{state}}', p.state || 'India'),
      bestFor: (typeof p.theme === 'string' ? p.theme : p.theme?.name) || p.placeType || tLoc.curatedTag,
    };
  });
}

const SUGGEST_TEXT = {
  en: {
    noPlaces: 'No published places are available yet.',
    aiSummaryDefault: 'Tailored tourist places based on your likes and dislikes.',
    fallbackMatched: 'Top places matching {{likes}}{{avoid}}.',
    avoidJoin: ' while avoiding {{dislikes}}',
    fallbackDefault: 'Top curated tourist places in India.',
    reasonMatch: 'Matches your interest in {{likes}}.',
    reasonAvoid: 'Avoids {{dislikes}}.',
    reasonPlace: '{{name}} in {{state}} offers scenic exploration.',
    curatedTag: 'Curated destination',
  },
  hi: {
    noPlaces: 'अभी तक कोई प्रकाशित पर्यटन स्थल उपलब्ध नहीं है।',
    aiSummaryDefault: 'आपकी पसंद और नापसंद के आधार पर चुने गए प्रमुख पर्यटन स्थल।',
    fallbackMatched: '{{likes}} से मेल खाने वाले प्रमुख पर्यटन स्थल{{avoid}}।',
    avoidJoin: ' ({{dislikes}} को छोड़कर)',
    fallbackDefault: 'भारत के चुनिंदा प्रमुख पर्यटन स्थल।',
    reasonMatch: 'आपकी {{likes}} की रुचि से मेल खाता है।',
    reasonAvoid: '{{dislikes}} से बचता है।',
    reasonPlace: '{{state}} स्थित {{name}} मनोरम भ्रमण का अनुभव देता है।',
    curatedTag: 'चुनिंदा गंतव्य',
  },
  mr: {
    noPlaces: 'अद्याप कोणतीही प्रकाशित पर्यटन स्थळे उपलब्ध नाहीत.',
    aiSummaryDefault: 'तुमच्या आवडी-निवडीनुसार निवडलेली खास पर्यटन स्थळे.',
    fallbackMatched: '{{likes}} शी जुळणारी प्रमुख पर्यटन स्थळे{{avoid}}.',
    avoidJoin: ' ({{dislikes}} टाळून)',
    fallbackDefault: 'भारतातील निवडक प्रमुख पर्यटन स्थळे.',
    reasonMatch: 'तुमच्या {{likes}} या आवडीशी सुसंगत.',
    reasonAvoid: '{{dislikes}} टाळते.',
    reasonPlace: '{{state}} मधील {{name}} निसर्गरम्य सहलीसाठी उत्तम आहे.',
    curatedTag: 'निवडक पर्यटन स्थळ',
  },
  te: {
    noPlaces: 'ఇంకా ప్రచురించిన పర్యాటక ప్రదేశాలు అందుబాటులో లేవు.',
    aiSummaryDefault: 'మీ ఇష్టాలు మరియు అయిష్టాల ఆధారంగా ఎంపిక చేసిన పర్యాటక ప్రదేశాలు.',
    fallbackMatched: '{{likes}} కు సరిపోయే ప్రముఖ ప్రదేశాలు{{avoid}}.',
    avoidJoin: ' ({{dislikes}} తప్పించి)',
    fallbackDefault: 'భారతదేశంలో ఎంపిక చేసిన ప్రముఖ పర్యాటక ప్రదేశాలు.',
    reasonMatch: 'మీ {{likes}} ఆసక్తికి సరిపోతుంది.',
    reasonAvoid: '{{dislikes}} ను తప్పిస్తుంది.',
    reasonPlace: '{{state}} లోని {{name}} అద్భుతమైన పర్యటన అనుభవాన్ని అందిస్తుంది.',
    curatedTag: 'ప్రత్యేక పర్యాటక ప్రదేశం',
  },
  ml: {
    noPlaces: 'പ്രസിദ്ധീകരിച്ച വിനോദസഞ്ചാര കേന്ദ്രങ്ങൾ ഇതുവരെ ലഭ്യമല്ല.',
    aiSummaryDefault: 'നിങ്ങളുടെ ഇഷ്ടാനിഷ്ടങ്ങൾക്കനുസരിച്ച് തിരഞ്ഞെടുത്ത വിനോദസഞ്ചാര കേന്ദ്രങ്ങൾ.',
    fallbackMatched: '{{likes}}-നോട് യോജിക്കുന്ന പ്രധാന സ്ഥലങ്ങൾ{{avoid}}.',
    avoidJoin: ' ({{dislikes}} ഒഴിവാക്കി)',
    fallbackDefault: 'ഇന്ത്യയിലെ തിരഞ്ഞെടുത്ത മികച്ച വിനോദസഞ്ചാര കേന്ദ്രങ്ങൾ.',
    reasonMatch: 'നിങ്ങളുടെ {{likes}} താൽപ്പര്യത്തിന് അനുയോജ്യം.',
    reasonAvoid: '{{dislikes}} ഒഴിവാക്കുന്നു.',
    reasonPlace: '{{state}}-ലെ {{name}} മനോഹരമായ യാത്രാനുഭവം നൽകുന്നു.',
    curatedTag: 'തിരഞ്ഞെടുത്ത ലക്ഷ്യസ്ഥാനം',
  },
  gu: {
    noPlaces: 'હજુ સુધી કોઈ પ્રકાશિત પ્રવાસન સ્થળો ઉપલબ્ધ નથી.',
    aiSummaryDefault: 'તમારી પસંદ અને નાપસંદ મુજબ પસંદ કરેલા પ્રવાસન સ્થળો.',
    fallbackMatched: '{{likes}} ને અનુરૂપ મુખ્ય સ્થળો{{avoid}}.',
    avoidJoin: ' ({{dislikes}} ટાળીને)',
    fallbackDefault: 'ભારતના પસંદ કરેલા મુખ્ય પ્રવાસન સ્થળો.',
    reasonMatch: 'તમારી {{likes}} પસંદગીને અનુરૂપ.',
    reasonAvoid: '{{dislikes}} ટાળે છે.',
    reasonPlace: '{{state}} માં આવેલું {{name}} સુંદર પ્રવાસન સ્થળ છે.',
    curatedTag: 'પસંદગીનું સ્થળ',
  },
};

function normalizeSuggestLang(lang) {
  const short = String(lang || 'en').slice(0, 2).toLowerCase();
  return SUGGEST_TEXT[short] ? short : 'en';
}

const SUGGEST_LANG_NAMES = {
  en: 'English',
  hi: 'Hindi (हिन्दी)',
  mr: 'Marathi (मराठी)',
  te: 'Telugu (తెలుగు)',
  ml: 'Malayalam (മലയാളം)',
  gu: 'Gujarati (ગુજરાતી)',
};

async function suggestPlaces({
  likes = [],
  dislikes = [],
  notes = '',
  lang = 'en',
  budget = '',
  season = '',
  ageGroup = '',
  activityLevel = '',
  safetyPreference = '',
  popularity = '',
  travellerType = '',
  scenery = [],
} = {}) {
  const code = normalizeSuggestLang(lang);
  const tLoc = SUGGEST_TEXT[code] || SUGGEST_TEXT.en;
  const cleanLikes = cleanList(likes);
  const cleanDislikes = cleanList(dislikes);
  const cleanNotes = String(notes || '').trim().slice(0, 300);

  const [places, datasetRec] = await Promise.all([
    Place.find(
      { contentStatus: 'published' },
      'slug name state kind placeType theme intro experiences assets landmarks.name landscapes featured order',
    )
      .populate({ path: 'landscapes', match: { contentStatus: 'published' }, select: 'slug name' })
      .sort({ featured: -1, order: 1, name: 1 })
      .lean(),
    recommendDestinations({
      likes: cleanLikes,
      interests: cleanLikes,
      dislikes: cleanDislikes,
      notes: cleanNotes,
      budget,
      season,
      ageGroup,
      activityLevel,
      safetyPreference,
      popularity,
      travellerType,
      scenery,
      lang: code,
      limit: 8,
    }).catch(() => ({ recommendations: [], calibratedBy: '' })),
  ]);

  if (!places.length) {
    return {
      summary: tLoc.noPlaces,
      suggestions: [],
      datasetRecommendations: datasetRec.recommendations || [],
      calibratedBy: datasetRec.calibratedBy || '',
      mode: 'fallback',
    };
  }

  const bySlug = new Map(places.map((p) => [p.slug, p]));
  const compactPlaces = places.map((p) => ({
    slug: p.slug,
    name: p.name,
    state: p.state,
    kind: p.kind,
    placeType: p.placeType,
    theme: p.theme,
    landscapes: (p.landscapes || []).filter(Boolean).map((l) => l.name),
  }));

  const formatOut = (items, summary, mode) => ({
    mode,
    summary,
    calibratedBy: datasetRec.calibratedBy || '',
    datasetRecommendations: datasetRec.recommendations || [],
    suggestions: items
      .filter((item) => bySlug.has(item.slug))
      .slice(0, 6)
      .map((item) => {
        const p = bySlug.get(item.slug);
        const firstPhoto = (p.assets || []).find((a) => a.kind === 'photo' && a.status === 'available' && a.url) || null;
        return {
          slug: p.slug,
          name: p.name,
          state: p.state,
          kind: p.kind,
          placeType: p.placeType,
          intro: p.intro,
          theme: p.theme,
          experiences: (p.experiences || []).slice(0, 4),
          assets: p.assets || [],
          imageUrl: firstPhoto ? firstPhoto.url : '',
          imageMeta: firstPhoto ? {
            url: firstPhoto.url,
            alt: firstPhoto.alt || '',
            credit: firstPhoto.credit || '',
            licence: firstPhoto.licence || '',
            sourceUrl: firstPhoto.sourceUrl || '',
          } : null,
          reason: item.reason,
          bestFor: item.bestFor,
        };
      }),
  });

  if (getConfig()) {
    try {
      const langDirective = code !== 'en'
        ? `\n- Write "summary", each item's "reason", and "bestFor" naturally in ${SUGGEST_LANG_NAMES[code]}. Keep "slug" strictly identical to the provided JSON.`
        : '';
      const system = `You are a travel advisor for India. Given a user's LIKES, DISLIKES, and optional NOTES, pick 4 to 6 best-matching tourist places ONLY from the provided JSON list of places.
Rules:
- Only use exact "slug" values from the provided list. Never invent places.
- Strictly avoid places that strongly conflict with the user's DISLIKES.
- Keep "reason" concise (1-2 sentences) and grounded in the place's actual details.${langDirective}`;
      const user = JSON.stringify({
        likes: cleanLikes,
        dislikes: cleanDislikes,
        notes: cleanNotes || undefined,
        places: compactPlaces,
      });
      const out = await callStructured({
        system,
        user,
        schema: SCHEMA,
        name: 'personal_place_suggestions',
        maxTokens: 1200,
        timeoutMs: 20000,
      });
      const result = out?.data || out || {};
      const valid = (result.suggestions || []).filter((s) => bySlug.has(s.slug));
      if (valid.length) {
        return formatOut(valid, result.summary || tLoc.aiSummaryDefault, 'ai');
      }
    } catch {
      // Fall back to deterministic scoring if AI provider errors or times out.
    }
  }

  const fallbackItems = scoreFallback(places, cleanLikes, cleanDislikes, cleanNotes, code);
  const avoidStr = cleanDislikes.length
    ? tLoc.avoidJoin.replace('{{dislikes}}', cleanDislikes.slice(0, 2).join(', '))
    : '';
  const summaryText = cleanLikes.length
    ? tLoc.fallbackMatched.replace('{{likes}}', cleanLikes.slice(0, 3).join(', ')).replace('{{avoid}}', avoidStr)
    : tLoc.fallbackDefault;
  return formatOut(fallbackItems, summaryText, 'fallback');
}

module.exports = { suggestPlaces };
