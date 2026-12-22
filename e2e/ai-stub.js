// Minimal OpenAI-compatible & Brevo API stub for offline end-to-end tests.
// Answers AI prompts deterministically and captures Brevo transactional email/SMS payloads without network access.
const http = require('http');

const PORT = Number(process.env.E2E_AI_PORT || 5199);

let lastOtpMail = { raw: '', otp: '' };
const capturedMails = [];
const capturedSms = [];

const reply = (res, obj) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(obj) } }] }));
};

http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/__last-otp') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(lastOtpMail));
    return;
  }
  if (req.method === 'GET' && req.url === '/__mails') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(capturedMails));
    return;
  }
  if (req.method === 'GET' && req.url === '/__sms') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(capturedSms));
    return;
  }
  if (req.method === 'POST' && req.url === '/__reset-mails') {
    capturedMails.length = 0;
    capturedSms.length = 0;
    lastOtpMail = { raw: '', otp: '' };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"ok":true}');
    return;
  }

  // Brevo v3 REST API stub for offline E2E workflows
  if (req.method === 'GET' && req.url.startsWith('/brevo/v3/account')) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ email: 'e2e@travex.app', plan: [{ type: 'free', credits: 300 }] }));
    return;
  }
  if (req.method === 'GET' && req.url.startsWith('/brevo/v3/senders')) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ senders: [{ id: 1, name: 'TraveX', email: 'noreply@travex.app', active: true }] }));
    return;
  }
  if (req.method === 'GET' && req.url.startsWith('/brevo/v3/smtp/statistics/aggregatedReport')) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ requests: 0, delivered: 0 }));
    return;
  }

  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    if (req.method === 'POST' && req.url.startsWith('/brevo/v3/smtp/email')) {
      const payload = JSON.parse(raw || '{}');
      const toList = Array.isArray(payload.to) ? payload.to.map((r) => r.email).filter(Boolean).join(', ') : '';
      const subject = String(payload.subject || '');
      const textBody = String(payload.textContent || '');
      const htmlBody = String(payload.htmlContent || '');
      const combined = `${textBody}\n${htmlBody}`;
      const otpMatch = textBody.match(/\b(\d{4,8})\b/)
        || combined.match(/letter-spacing:\s*(?:4px|0\.22em)[^>]*>\s*(\d{4,8})\s*</i);
      const messageId = `<e2e-brevo-${capturedMails.length + 1}@travex.app>`;
      const entry = {
        to: toList,
        subject,
        raw: combined,
        text: textBody,
        otp: otpMatch ? otpMatch[1] : '',
        messageId,
        capturedAt: new Date().toISOString(),
      };
      if (entry.otp) lastOtpMail = entry;
      capturedMails.push(entry);
      if (capturedMails.length > 200) capturedMails.shift();
      res.writeHead(201, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ messageId }));
      return;
    }

    if (req.method === 'POST' && req.url.startsWith('/brevo/v3/transactionalSMS/send')) {
      const payload = JSON.parse(raw || '{}');
      const reference = `brevo-sms-e2e-${capturedSms.length + 1}`;
      capturedSms.push({ ...payload, reference, capturedAt: new Date().toISOString() });
      res.writeHead(201, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ reference, messageId: reference, smsCount: 1, remainingCredits: 99 }));
      return;
    }

    if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) {
      res.writeHead(404);
      res.end('{}');
      return;
    }

    const body = JSON.parse(raw || '{}');
    const system = body.messages?.[0]?.content || '';
    const user = body.messages?.[1]?.content || '';
    if (system.includes('extract structured travel-package data')) {
      reply(res, {
        title: 'Chopta Tungnath Weekend Trek', destination: 'Chopta', region: 'Uttarakhand', country: 'India', startLocation: 'Delhi',
        durationDays: 3, durationNights: 2, price: 6499, currency: 'INR', departureDates: [], transport: 'Tempo traveller from Delhi',
        accommodation: 'Camps in Chopta', meals: 'Breakfast and dinner', activities: ['Tungnath temple', 'Chandrashila summit'],
        itinerary: [], inclusions: ['Camp stay', 'Breakfast and dinner', 'Trek leader'], exclusions: [], capacity: null,
        cancellationPolicy: null, pickupInfo: null, categories: ['mountains', 'trek'], summary: 'A short Himalayan trek to Tungnath and Chandrashila.',
        warnings: ['Seat capacity is not mentioned'],
      });
    } else if (system.includes('search preferences')) {
      reply(res, { moods: ['mountains'], interests: [], budget: null, maxPrice: null, affordable: false, duration: null, days: null, departureCity: null, destination: null, dates: null, ambiguities: [] });
    } else if (system.includes('ONE group trip')) {
      const listing = JSON.parse((user.match(/Listing \(JSON\):\n([\s\S]*?)\n\nQuestion:/) || [])[1] || '{}');
      const q = (user.split('Question:')[1] || '').toLowerCase();
      if (q.includes('cancel') && listing.cancellation) reply(res, { answered: true, answer: listing.cancellation, sources: ['cancellation'] });
      else reply(res, { answered: false, answer: 'Not in the listing.', sources: [] });
    } else reply(res, {});
  });
}).listen(PORT, '127.0.0.1', () => console.log(`[ai-stub] listening on ${PORT} (AI + Brevo stub)`));
