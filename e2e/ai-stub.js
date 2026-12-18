// Minimal OpenAI-compatible & local SMTP capture stub for end-to-end tests.
// Answers AI prompts deterministically and captures Nodemailer OTP emails without network access.
const http = require('http');
const net = require('net');

const PORT = Number(process.env.E2E_AI_PORT || 5199);
const SMTP_PORT = Number(process.env.E2E_SMTP_PORT || 5196);

let lastMail = { raw: '', otp: '' };
const capturedMails = [];

const reply = (res, obj) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(obj) } }] }));
};

// Local SMTP sink so registration/reset OTP flows run real Nodemailer -> SMTP offline.
net.createServer((socket) => {
  let buf = '';
  let inData = false;
  let dataBuf = '';
  socket.on('error', () => {});
  socket.write('220 e2e-smtp.local ESMTP ready\r\n');
  socket.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    while (buf.includes('\r\n')) {
      const idx = buf.indexOf('\r\n');
      const line = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      if (inData) {
        if (line === '.') {
          inData = false;
          const decoded = dataBuf.replace(/=\r?\n/g, '');
          const otpMatch = decoded.match(/(?:verification|reset)\s+code\s+is:\s*(\d{4,8})/i)
            || decoded.match(/letter-spacing:\s*(?:4px|0\.22em)[^>]*>\s*(\d{4,8})\s*</i)
            || decoded.match(/\b(\d{6})\b/);
          const msgIdMatch = decoded.match(/^Message-ID:\s*(.+)$/im);
          const toMatch = decoded.match(/^To:\s*(.+)$/im);
          const subjectMatch = decoded.match(/^Subject:\s*(.+)$/im);
          lastMail = {
            to: toMatch ? toMatch[1].trim() : '',
            subject: subjectMatch ? subjectMatch[1].trim() : '',
            raw: decoded,
            otp: otpMatch ? (otpMatch[1] || otpMatch[2] || '') : '',
            messageId: msgIdMatch ? msgIdMatch[1].trim() : '',
          };
          capturedMails.push({ ...lastMail, capturedAt: new Date().toISOString() });
          if (capturedMails.length > 200) capturedMails.shift();
          dataBuf = '';
          socket.write('250 2.0.0 OK queued\r\n');
        } else {
          dataBuf += `${line}\r\n`;
        }
        continue;
      }
      const cmd = line.toUpperCase();
      if (cmd.startsWith('EHLO') || cmd.startsWith('HELO')) {
        socket.write('250-e2e-smtp.local\r\n250 AUTH PLAIN LOGIN\r\n');
      } else if (cmd.startsWith('AUTH PLAIN')) {
        socket.write('235 2.7.0 Authentication successful\r\n');
      } else if (cmd.startsWith('AUTH LOGIN')) {
        socket.write('334 VXNlcm5hbWU6\r\n');
      } else if (cmd.startsWith('MAIL FROM') || cmd.startsWith('RCPT TO') || cmd.startsWith('NOOP') || cmd.startsWith('RSET')) {
        socket.write('250 2.1.0 OK\r\n');
      } else if (cmd === 'DATA') {
        inData = true;
        dataBuf = '';
        socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
      } else if (cmd === 'QUIT') {
        socket.write('221 Bye\r\n');
        socket.end();
      } else {
        socket.write('235 OK\r\n');
      }
    }
  });
}).listen(SMTP_PORT, '127.0.0.1', () => console.log(`[smtp-stub] listening on ${SMTP_PORT}`));

http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/__last-otp') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(lastMail));
    return;
  }
  if (req.method === 'GET' && req.url === '/__mails') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(capturedMails));
    return;
  }
  if (req.method === 'POST' && req.url === '/__reset-mails') {
    capturedMails.length = 0;
    lastMail = { raw: '', otp: '' };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"ok":true}');
    return;
  }
  if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) { res.writeHead(404); res.end('{}'); return; }
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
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
}).listen(PORT, '127.0.0.1', () => console.log(`[ai-stub] listening on ${PORT}`));
