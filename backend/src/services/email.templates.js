/* Responsive, TraveX-branded HTML + plain-text email templates (6 languages). */
const { normalizeLanguage } = require('../utils/locale');
const { getCommsText, fmtDate: fmtDateLoc, fmtDateTime: fmtDateTimeLoc, formatMoney: fmtMoneyLoc } = require('../locales/commsI18n');

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

function wrapLayout({ title, preheader, bodyHtml, lang = 'en' }) {
  const code = normalizeLanguage(lang);
  const c = getCommsText(code);
  return `<!doctype html>
<html lang="${esc(code)}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${esc(title)}</title>
</head>
<body style="margin:0;padding:0;background:#F9F0E8;font-family:Manrope,'Noto Sans Devanagari','Noto Sans Telugu','Noto Sans Malayalam','Noto Sans Gujarati',Arial,sans-serif;color:#241F1B">
  <span style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader || title)}</span>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px 12px;background:#F9F0E8">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#FFF7EF;border:1px solid #EDE1D6;border-radius:16px;overflow:hidden">
          <tr>
            <td style="padding:22px 24px 14px;border-bottom:1px solid #EDE1D6">
              <span style="display:inline-block;font-size:20px;font-weight:800;letter-spacing:-0.02em;color:#F26A2E">TraveX</span>
              <span style="display:block;margin-top:2px;font-size:12px;color:#6B6058">${esc(c.brandSub)}</span>
            </td>
          </tr>
          <tr>
            <td style="padding:24px">${bodyHtml}</td>
          </tr>
          <tr>
            <td style="padding:14px 24px 20px;border-top:1px solid #EDE1D6;font-size:12px;color:#6B6058">
              ${esc(c.brandFooter)}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function otpBoxHtml(otp, ttlMinutes, lang = 'en') {
  const c = getCommsText(lang);
  return `<div style="margin:20px 0;padding:18px;background:#FFFFFF;border:1px solid #EDE1D6;border-radius:12px;text-align:center">
    <span style="display:block;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:#6B6058">${esc(c.otpHeader)}</span>
    <div style="margin-top:8px;font-size:32px;font-weight:800;letter-spacing:0.22em;color:#241F1B">${esc(otp)}</div>
    <span style="display:block;margin-top:8px;font-size:12px;color:#6B6058">${esc(c.otpExpires(ttlMinutes))}</span>
  </div>`;
}

function accountVerificationOtpTemplate({ name, otp, ttlMinutes = 5, lang = 'en' }) {
  const code = normalizeLanguage(lang);
  const c = getCommsText(code);
  const v = c.verifyAccount;
  const safeName = name || c.travellerDefault;
  const subject = v.subject;
  const text = `${c.hello(safeName)}\n\n${v.plainIntro(otp)}\n${c.otpPlainExp(ttlMinutes)}\n\n${v.ignore}\n`;
  const html = wrapLayout({
    lang: code,
    title: subject,
    preheader: v.preheader(otp),
    bodyHtml: `
      <h2 style="margin:0 0 10px;font-size:20px;color:#241F1B">${esc(v.headline)}</h2>
      <p style="margin:0 0 12px;font-size:14px;line-height:1.6"><strong>${esc(safeName)}</strong> — ${esc(v.intro)}</p>
      ${otpBoxHtml(otp, ttlMinutes, code)}
      <p style="margin:0;font-size:12px;color:#6B6058">${esc(v.ignore)}</p>
    `,
  });
  return { subject, text, html };
}

function forgotPasswordOtpTemplate({ name, otp, ttlMinutes = 5, lang = 'en' }) {
  const code = normalizeLanguage(lang);
  const c = getCommsText(code);
  const v = c.forgotPassword;
  const safeName = name || c.travellerDefault;
  const subject = v.subject;
  const text = `${c.hello(safeName)}\n\n${v.plainIntro(otp)}\n${c.otpPlainExp(ttlMinutes)}\n\n${v.ignore}\n`;
  const html = wrapLayout({
    lang: code,
    title: subject,
    preheader: v.preheader(otp),
    bodyHtml: `
      <h2 style="margin:0 0 10px;font-size:20px;color:#241F1B">${esc(v.headline)}</h2>
      <p style="margin:0 0 12px;font-size:14px;line-height:1.6"><strong>${esc(safeName)}</strong> — ${esc(v.intro)}</p>
      ${otpBoxHtml(otp, ttlMinutes, code)}
      <p style="margin:0;font-size:12px;color:#6B6058">${esc(v.ignore)}</p>
    `,
  });
  return { subject, text, html };
}

function loginOtpTemplate({ name, otp, ttlMinutes = 3, lang = 'en' }) {
  const code = normalizeLanguage(lang);
  const c = getCommsText(code);
  const v = c.loginOtp;
  const safeName = name || c.travellerDefault;
  const subject = v.subject;
  const text = `${c.hello(safeName)}\n\n${v.plainIntro(otp)}\n${c.otpPlainExp(ttlMinutes)}\n\n${v.ignore}\n`;
  const html = wrapLayout({
    lang: code,
    title: subject,
    preheader: v.preheader(otp),
    bodyHtml: `
      <h2 style="margin:0 0 10px;font-size:20px;color:#241F1B">${esc(v.headline)}</h2>
      <p style="margin:0 0 12px;font-size:14px;line-height:1.6"><strong>${esc(safeName)}</strong> — ${esc(v.intro)}</p>
      ${otpBoxHtml(otp, ttlMinutes, code)}
      <p style="margin:0;font-size:12px;color:#6B6058">${esc(v.ignore)}</p>
    `,
  });
  return { subject, text, html };
}

function passwordResetConfirmationTemplate({ name, lang = 'en' }) {
  const code = normalizeLanguage(lang);
  const c = getCommsText(code);
  const v = c.passwordResetDone;
  const safeName = name || c.travellerDefault;
  const subject = v.subject;
  const text = `${c.hello(safeName)}\n\n${v.plainBody}\n`;
  const html = wrapLayout({
    lang: code,
    title: subject,
    preheader: v.preheader,
    bodyHtml: `
      <h2 style="margin:0 0 10px;font-size:20px;color:#241F1B">${esc(v.headline)}</h2>
      <p style="margin:0 0 12px;font-size:14px;line-height:1.6"><strong>${esc(safeName)}</strong> — ${esc(v.body)}</p>
      <div style="margin:16px 0;padding:14px 16px;background:#FFFFFF;border:1px solid #EDE1D6;border-radius:12px;font-size:13px;color:#241F1B">
        ${esc(v.box)}
      </div>
      <p style="margin:0;font-size:12px;color:#6B6058">${esc(v.ignore)}</p>
    `,
  });
  return { subject, text, html };
}

function tripSharingNotificationTemplate({ contact, trip, message, lang = 'en' }) {
  const code = normalizeLanguage(lang);
  const c = getCommsText(code);
  const sh = c.share;
  const travellerName = trip.travellerName || c.travellerDefault;
  const subject = sh.subject(travellerName, trip.destination || trip.title);
  const itineraryText = (trip.itinerary || []).length
    ? trip.itinerary.map((d) => `  ${sh.dayLine(d.day, d.title)}${d.stay ? ` (${sh.stayLabel}: ${d.stay})` : ''}`).join('\n')
    : `  ${sh.noItinerary}`;

  const text = [
    c.hello(contact.name),
    '',
    sh.sharedBy(`${travellerName}${trip.travellerPhone ? ` (${trip.travellerPhone})` : ''}`),
    message ? `\n${sh.note}:\n"${message}"\n` : '',
    `${sh.trip}: ${trip.title}`,
    `${sh.destination}: ${trip.destination || c.notSpecified}`,
    `${sh.pickup}: ${trip.pickupLocation || c.notSpecified}`,
    `${sh.departure}: ${fmtDateLoc(trip.departureDate, code)}`,
    `${sh.returnLabel}: ${fmtDateLoc(trip.returnDate, code)}`,
    `${sh.organiser}: ${trip.organizerName || c.notSpecified}`,
    `${sh.orgContact}: ${[trip.organizerContact?.phone, trip.organizerContact?.email].filter(Boolean).join(' · ') || c.notSpecified}`,
    `${sh.accomm}: ${trip.accommodation || c.notSpecified}`,
    `${sh.instructions}: ${trip.instructions || c.none}`,
    '',
    `${sh.itinerary}:`,
    itineraryText,
    '',
    sh.footer,
  ].filter((l) => l !== undefined).join('\n');

  const itineraryHtml = (trip.itinerary || []).length
    ? `<ol style="padding-left:18px;margin:8px 0">${trip.itinerary.map((d) => `<li style="margin-bottom:6px"><strong>${esc(sh.dayLine(d.day, d.title))}</strong>${d.stay ? `<br><span style="color:#6B6058;font-size:13px">${esc(sh.stayLabel)}: ${esc(d.stay)}</span>` : ''}</li>`).join('')}</ol>`
    : `<p style="color:#6B6058">${esc(sh.noItinerary)}</p>`;

  const html = wrapLayout({
    lang: code,
    title: subject,
    preheader: `${travellerName} — ${trip.title}`,
    bodyHtml: `
      <h2 style="margin:0 0 8px;color:#F26A2E">${esc(sh.headline)}</h2>
      <p style="margin:0 0 16px;font-size:14px">${esc(c.hello(contact.name))} ${esc(sh.sharedBy(travellerName))}</p>
      ${message ? `<div style="background:#FFE5D2;padding:12px 16px;border-radius:12px;margin-bottom:16px;font-size:13px"><strong>${esc(sh.note)}:</strong> ${esc(message)}</div>` : ''}
      <div style="background:#FFFFFF;padding:18px;border-radius:12px;border:1px solid #EDE1D6;font-size:14px">
        <h3 style="margin:0 0 12px">${esc(trip.title)}</h3>
        <p style="margin:4px 0"><strong>${esc(sh.destination)}:</strong> ${esc(trip.destination || c.notSpecified)}</p>
        <p style="margin:4px 0"><strong>${esc(sh.pickup)}:</strong> ${esc(trip.pickupLocation || c.notSpecified)}</p>
        <p style="margin:4px 0"><strong>${esc(sh.departure)}:</strong> ${esc(fmtDateLoc(trip.departureDate, code))} · <strong>${esc(sh.returnLabel)}:</strong> ${esc(fmtDateLoc(trip.returnDate, code))}</p>
        <p style="margin:4px 0"><strong>${esc(sh.organiser)}:</strong> ${esc(trip.organizerName || c.notSpecified)} (${esc([trip.organizerContact?.phone, trip.organizerContact?.email].filter(Boolean).join(' / ') || c.noContact)})</p>
        <p style="margin:4px 0"><strong>${esc(sh.accomm)}:</strong> ${esc(trip.accommodation || c.notSpecified)}</p>
        ${trip.instructions ? `<p style="margin:8px 0 0"><strong>${esc(sh.instructions)}:</strong> ${esc(trip.instructions)}</p>` : ''}
        <h4 style="margin:16px 0 6px">${esc(sh.itinerary)}</h4>
        ${itineraryHtml}
      </div>
    `,
  });

  return { subject, text, html };
}

function accountNotificationTemplate({ name, title, bodyText, actionLabel, actionUrl, lang = 'en' }) {
  const code = normalizeLanguage(lang);
  const c = getCommsText(code);
  const safeName = name || c.travellerDefault;
  const subject = title || c.acctGeneric.defaultTitle;
  const label = actionLabel || c.acctGeneric.defaultAction;
  const text = `${c.hello(safeName)}\n\n${bodyText}${actionUrl ? `\n\n${label}: ${actionUrl}` : ''}\n`;
  const html = wrapLayout({
    lang: code,
    title: subject,
    preheader: bodyText,
    bodyHtml: `
      <h2 style="margin:0 0 10px;font-size:20px;color:#241F1B">${esc(subject)}</h2>
      <p style="margin:0 0 12px;font-size:14px;line-height:1.6"><strong>${esc(c.hello(safeName))}</strong></p>
      <p style="margin:0 0 16px;font-size:14px;line-height:1.6">${esc(bodyText)}</p>
      ${actionUrl ? `<p style="margin:18px 0"><a href="${esc(actionUrl)}" style="display:inline-block;background:#F26A2E;color:#FFFFFF;padding:11px 20px;border-radius:999px;text-decoration:none;font-weight:700;font-size:14px">${esc(label)}</a></p>` : ''}
    `,
  });
  return { subject, text, html };
}

function welcomeEmailTemplate({ name, email = '', role = 'traveler', dashboardUrl = '', lang = 'en' }) {
  const code = normalizeLanguage(lang);
  const c = getCommsText(code);
  const w = c.welcome;
  const safeName = name || c.travellerDefault;
  const roleLabel = w.roles[role] || w.roles.traveler;
  const subject = w.subject;
  const lines = [
    c.hello(safeName),
    '',
    w.ready,
    email ? `${w.regEmail}: ${email}` : '',
    `${w.roleLabel}: ${roleLabel}`,
    '',
    w.exploreDesc,
    dashboardUrl ? `${w.cta}: ${dashboardUrl}` : '',
    '',
    w.warn,
  ].filter((l) => l !== undefined);
  const text = `${lines.join('\n')}\n`;

  const html = wrapLayout({
    lang: code,
    title: subject,
    preheader: w.headline(safeName),
    bodyHtml: `
      <h2 style="margin:0 0 10px;font-size:22px;color:#241F1B">${esc(w.headline(safeName))}</h2>
      <p style="margin:0 0 14px;font-size:14px;line-height:1.6">${esc(w.ready)}</p>
      <div style="margin:14px 0;padding:14px 16px;background:#FFFFFF;border:1px solid #EDE1D6;border-radius:12px;font-size:13px;line-height:1.6">
        ${email ? `<p style="margin:0"><strong>${esc(w.regEmail)}:</strong> ${esc(email)}</p>` : ''}
        <p style="margin:${email ? '4px 0 0' : '0'}"><strong>${esc(w.roleLabel)}:</strong> ${esc(roleLabel)}</p>
      </div>
      <p style="margin:0 0 16px;font-size:14px;line-height:1.6">${esc(w.exploreDesc)}</p>
      ${dashboardUrl ? `<p style="margin:18px 0"><a href="${esc(dashboardUrl)}" style="display:inline-block;background:#F26A2E;color:#FFFFFF;padding:11px 22px;border-radius:999px;text-decoration:none;font-weight:700;font-size:14px">${esc(w.cta)}</a></p>` : ''}
      <p style="margin:0;font-size:12px;color:#665B53">${esc(w.warn)}</p>
    `,
  });

  return { subject, text, html };
}

function loginAlertTemplate({
  name,
  email = '',
  method = 'password',
  identifier = '',
  loginAt = new Date(),
  ip = '',
  userAgent = '',
  lang = 'en',
}) {
  const code = normalizeLanguage(lang);
  const c = getCommsText(code);
  const la = c.loginAlert;
  const safeName = name || c.travellerDefault;
  const when = fmtDateTimeLoc(loginAt, code);
  const methodDisplay = la.methods[String(method || 'password').toLowerCase()] || method;
  const subject = la.subject;
  const details = [
    email ? `${la.account}: ${email}` : '',
    `${la.time}: ${when} (IST)`,
    `${la.method}: ${methodDisplay}`,
    identifier ? `${la.identifier}: ${identifier}` : '',
    ip ? `${la.ip}: ${ip}` : '',
    userAgent ? `${la.device}: ${userAgent}` : '',
  ].filter(Boolean).join('\n');

  const text = `${c.hello(safeName)}\n\n${la.intro}\n\n${details}\n\n${la.warn}\n`;
  const html = wrapLayout({
    lang: code,
    title: subject,
    preheader: `${la.headline} — ${when}`,
    bodyHtml: `
      <h2 style="margin:0 0 10px;font-size:20px;color:#241F1B">${esc(la.headline)}</h2>
      <p style="margin:0 0 12px;font-size:14px;line-height:1.6"><strong>${esc(safeName)}</strong> — ${esc(la.intro)}</p>
      <div style="margin:14px 0;padding:12px 14px;background:#FFF0E0;border:1px solid #F0DEC9;border-radius:12px;font-size:13px;line-height:1.6">
        ${email ? `<p style="margin:0"><strong>${esc(la.account)}:</strong> ${esc(email)}</p>` : ''}
        <p style="margin:${email ? '4px 0 0' : '0'}"><strong>${esc(la.time)}:</strong> ${esc(when)} (IST)</p>
        <p style="margin:4px 0 0"><strong>${esc(la.method)}:</strong> ${esc(methodDisplay)}</p>
        ${identifier ? `<p style="margin:4px 0 0"><strong>${esc(la.identifier)}:</strong> ${esc(identifier)}</p>` : ''}
        ${ip ? `<p style="margin:4px 0 0"><strong>${esc(la.ip)}:</strong> ${esc(ip)}</p>` : ''}
        ${userAgent ? `<p style="margin:4px 0 0"><strong>${esc(la.device)}:</strong> ${esc(userAgent)}</p>` : ''}
      </div>
      <p style="margin:0;font-size:13px;color:#665B53">${esc(la.warn)}</p>
    `,
  });
  return { subject, text, html };
}

function bookingNotificationTemplate({
  kind = 'booking_confirmed',
  userName,
  reference = '',
  tripTitle = 'TraveX Trip',
  destination = '',
  pickupPoint = '',
  startDate = null,
  endDate = null,
  reportingTime = '',
  seats = 1,
  totalAmount = null,
  currency = 'INR',
  status = '',
  driverName = '',
  driverPhone = '',
  vehicleModel = '',
  vehicleNumber = '',
  organizerName = '',
  organizerPhone = '',
  reason = '',
  refundAmount = null,
  lang = 'en',
}) {
  const code = normalizeLanguage(lang);
  const c = getCommsText(code);
  const b = c.booking;
  const L = b.labels;
  const safeName = userName || c.travellerDefault;

  const subject = b.titles[kind] ? b.titles[kind](tripTitle, reference) : `TraveX (${reference})`;
  const headline = b.headlines[kind] || subject;
  const intro = b.intros[kind] || '';
  const driverText = [driverName, driverPhone].filter(Boolean).join(' · ') || c.notAssigned;
  const vehicleText = [vehicleModel, vehicleNumber].filter(Boolean).join(' · ') || c.notAssigned;
  const fareFormatted = totalAmount != null ? fmtMoneyLoc(totalAmount, currency, code) : '';
  const refundFormatted = refundAmount ? fmtMoneyLoc(refundAmount, currency, code) : '';

  const lines = [
    c.hello(safeName),
    '',
    intro,
    '',
    `${L.ref}: ${reference}`,
    `${L.trip}: ${tripTitle}`,
    destination ? `${L.dest}: ${destination}` : '',
    `${L.pickup}: ${pickupPoint || c.tbc}`,
    `${L.dates}: ${fmtDateLoc(startDate, code)} – ${fmtDateLoc(endDate, code)}`,
    `${L.reporting}: ${reportingTime || c.asScheduled}`,
    `${L.seats}: ${seats}`,
    fareFormatted ? `${L.fare}: ${fareFormatted}` : '',
    `${L.status}: ${status || kind}`,
    `${L.driver}: ${driverText}`,
    `${L.vehicle}: ${vehicleText}`,
    organizerName ? `${L.organiser}: ${organizerName}${organizerPhone ? ` (${organizerPhone})` : ''}` : '',
    reason ? `${L.note}: ${reason}` : '',
    refundFormatted ? `${L.refund}: ${refundFormatted}` : '',
  ].filter(Boolean).join('\n');

  const html = wrapLayout({
    lang: code,
    title: subject,
    preheader: `${headline} — ${tripTitle} (${reference})`,
    bodyHtml: `
      <h2 style="margin:0 0 10px;font-size:20px;color:#241F1B">${esc(headline)}</h2>
      <p style="margin:0 0 14px;font-size:14px;line-height:1.6"><strong>${esc(c.hello(safeName))}</strong> ${esc(intro)}</p>
      <div style="margin:14px 0;padding:16px;background:#FFFFFF;border:1px solid #EDE1D6;border-radius:12px;font-size:13px;line-height:1.7">
        <p style="margin:0"><strong>${esc(L.ref)}:</strong> ${esc(reference)} · <strong>${esc(L.status)}:</strong> ${esc(String(status || kind).toUpperCase())}</p>
        <p style="margin:4px 0 0"><strong>${esc(L.trip)}:</strong> ${esc(tripTitle)}</p>
        ${destination ? `<p style="margin:4px 0 0"><strong>${esc(L.dest)}:</strong> ${esc(destination)}</p>` : ''}
        <p style="margin:4px 0 0"><strong>${esc(L.pickup)}:</strong> ${esc(pickupPoint || c.tbc)}</p>
        <p style="margin:4px 0 0"><strong>${esc(L.dates)}:</strong> ${esc(fmtDateLoc(startDate, code))} – ${esc(fmtDateLoc(endDate, code))}</p>
        <p style="margin:4px 0 0"><strong>${esc(L.reporting)}:</strong> ${esc(reportingTime || c.asScheduled)}</p>
        <p style="margin:4px 0 0"><strong>${esc(L.seats)}:</strong> ${esc(seats)} ${fareFormatted ? `· <strong>${esc(L.fare)}:</strong> ${esc(fareFormatted)}` : ''}</p>
        <p style="margin:4px 0 0"><strong>${esc(L.driver)}:</strong> ${esc(driverText)}</p>
        <p style="margin:4px 0 0"><strong>${esc(L.vehicle)}:</strong> ${esc(vehicleText)}</p>
        ${organizerName ? `<p style="margin:4px 0 0"><strong>${esc(L.organiser)}:</strong> ${esc(organizerName)}${organizerPhone ? ` (${esc(organizerPhone)})` : ''}</p>` : ''}
        ${reason ? `<p style="margin:8px 0 0;color:#B03A30"><strong>${esc(L.note)}:</strong> ${esc(reason)}</p>` : ''}
        ${refundFormatted ? `<p style="margin:6px 0 0;color:#1E6E46"><strong>${esc(L.refund)}:</strong> ${esc(refundFormatted)}</p>` : ''}
      </div>
    `,
  });

  return { subject, text: `${lines}\n`, html };
}

function tripUpdatedNotificationTemplate({
  userName,
  reference = '',
  tripTitle = 'TraveX Trip',
  destination = '',
  pickupPoint = '',
  startDate = null,
  endDate = null,
  reportingTime = '',
  fare = null,
  currency = 'INR',
  driverName = '',
  driverPhone = '',
  vehicleModel = '',
  vehicleNumber = '',
  status = '',
  changes = [],
  lang = 'en',
}) {
  const code = normalizeLanguage(lang);
  const c = getCommsText(code);
  const tu = c.tripUpdate;
  const L = c.booking.labels;
  const safeName = userName || c.travellerDefault;
  const subject = tu.subject(tripTitle, reference);
  const resolvedChanges = (changes || []).map((ch) => ({
    label: tu.fields[ch.field] || ch.label,
    before: ch.before || c.notSet,
    after: ch.after || c.notSet,
  }));
  const changeLines = resolvedChanges.map((ch) => `- ${ch.label}: ${ch.before} → ${ch.after}`).join('\n');
  const driverText = [driverName, driverPhone].filter(Boolean).join(' · ') || c.notAssigned;
  const vehicleText = [vehicleModel, vehicleNumber].filter(Boolean).join(' · ') || c.notAssigned;
  const fareFormatted = fare != null ? fmtMoneyLoc(fare, currency, code) : '';

  const text = [
    c.hello(safeName),
    '',
    tu.intro(tripTitle, reference),
    '',
    changeLines || `- ${tu.headline}`,
    '',
    tu.latestHeading,
    destination ? `${L.dest}: ${destination}` : '',
    `${L.pickup}: ${pickupPoint || c.tbc}`,
    `${L.dates}: ${fmtDateLoc(startDate, code)} – ${fmtDateLoc(endDate, code)}`,
    `${L.reporting}: ${reportingTime || c.asScheduled}`,
    fareFormatted ? `${L.fare}: ${fareFormatted}` : '',
    `${L.driver}: ${driverText}`,
    `${L.vehicle}: ${vehicleText}`,
    `${L.status}: ${status || 'open'}`,
  ].filter(Boolean).join('\n');

  const htmlChanges = resolvedChanges.length
    ? `<ul style="margin:10px 0;padding-left:18px;font-size:13px">${resolvedChanges.map((ch) => `<li><strong>${esc(ch.label)}:</strong> <span style="color:#6B6058">${esc(ch.before)}</span> → <strong>${esc(ch.after)}</strong></li>`).join('')}</ul>`
    : `<p style="font-size:13px">${esc(tu.headline)}</p>`;

  const html = wrapLayout({
    lang: code,
    title: subject,
    preheader: subject,
    bodyHtml: `
      <h2 style="margin:0 0 10px;font-size:20px;color:#241F1B">${esc(tu.headline)}</h2>
      <p style="margin:0 0 10px;font-size:14px;line-height:1.6"><strong>${esc(c.hello(safeName))}</strong> ${esc(tu.intro(tripTitle, reference))}</p>
      <div style="margin:12px 0;padding:12px 16px;background:#FFF0E0;border:1px solid #F0DEC9;border-radius:12px">
        ${htmlChanges}
      </div>
      <div style="margin:14px 0;padding:14px 16px;background:#FFFFFF;border:1px solid #EDE1D6;border-radius:12px;font-size:13px;line-height:1.7">
        ${destination ? `<p style="margin:0"><strong>${esc(L.dest)}:</strong> ${esc(destination)}</p>` : ''}
        <p style="margin:4px 0 0"><strong>${esc(L.pickup)}:</strong> ${esc(pickupPoint || c.tbc)}</p>
        <p style="margin:4px 0 0"><strong>${esc(L.dates)}:</strong> ${esc(fmtDateLoc(startDate, code))} – ${esc(fmtDateLoc(endDate, code))}</p>
        <p style="margin:4px 0 0"><strong>${esc(L.reporting)}:</strong> ${esc(reportingTime || c.asScheduled)}</p>
        ${fareFormatted ? `<p style="margin:4px 0 0"><strong>${esc(L.fare)}:</strong> ${esc(fareFormatted)}</p>` : ''}
        <p style="margin:4px 0 0"><strong>${esc(L.driver)}:</strong> ${esc(driverText)}</p>
        <p style="margin:4px 0 0"><strong>${esc(L.vehicle)}:</strong> ${esc(vehicleText)}</p>
        <p style="margin:4px 0 0"><strong>${esc(L.status)}:</strong> ${esc(String(status || 'open').toUpperCase())}</p>
      </div>
    `,
  });

  return { subject, text: `${text}\n`, html };
}

function organizerRequestSubmittedTemplate({ fullName, organizationName, organizerRole, email, lang = 'en' }) {
  const code = normalizeLanguage(lang);
  const safeName = fullName || 'Organizer';
  const subject = `TraveX: Verification request received for ${organizationName}`;
  const text = [
    `Hello ${safeName},`,
    '',
    `We received your organizer verification request for "${organizationName}" (${organizerRole}) under ${email}.`,
    'Current Status: Pending Approval',
    '',
    'Our admin team will review your submitted details and supporting documents.',
    'You will receive an email once your request is approved (with your account activation link) or if additional details are needed.',
  ].join('\n');

  const html = wrapLayout({
    lang: code,
    title: subject,
    preheader: `Organizer verification request received (${organizationName})`,
    bodyHtml: `
      <h2 style="margin:0 0 10px;font-size:20px;color:#241F1B">Organizer Verification Request Received</h2>
      <p style="margin:0 0 12px;font-size:14px;line-height:1.6">Hello <strong>${esc(safeName)}</strong>, we have received your organizer verification request.</p>
      <div style="margin:14px 0;padding:14px 16px;background:#FFFFFF;border:1px solid #EDE1D6;border-radius:12px;font-size:13px;line-height:1.7">
        <p style="margin:0"><strong>Organization / Club:</strong> ${esc(organizationName)}</p>
        <p style="margin:4px 0 0"><strong>Organizer Role:</strong> ${esc(organizerRole)}</p>
        <p style="margin:4px 0 0"><strong>Email:</strong> ${esc(email)}</p>
        <p style="margin:6px 0 0"><strong>Status:</strong> <span style="display:inline-block;padding:2px 8px;border-radius:999px;background:#FEF3C7;color:#92400E;font-weight:700">Pending Approval</span></p>
      </div>
      <p style="margin:0;font-size:13px;color:#6B6058">An admin will review your details and documents. No organizer account can be created or activated until approved.</p>
    `,
  });
  return { subject, text: `${text}\n`, html };
}

function organizerRequestApprovedTemplate({ fullName, organizationName, email, activationUrl, expiresHours = 72, lang = 'en' }) {
  const code = normalizeLanguage(lang);
  const safeName = fullName || 'Organizer';
  const subject = `TraveX: Your organizer verification for ${organizationName} is approved`;
  const text = [
    `Hello ${safeName},`,
    '',
    `Good news — your organizer verification request for "${organizationName}" (${email}) has been approved by a TraveX admin.`,
    '',
    `Complete your organizer account setup within ${expiresHours} hours using this link:`,
    activationUrl,
    '',
    `Note: You must register with your verified email address (${email}). This activation link expires after single use.`,
  ].join('\n');

  const html = wrapLayout({
    lang: code,
    title: subject,
    preheader: `Approved — finish setting up your organizer account for ${organizationName}`,
    bodyHtml: `
      <h2 style="margin:0 0 10px;font-size:20px;color:#241F1B">Organizer Verification Approved</h2>
      <p style="margin:0 0 12px;font-size:14px;line-height:1.6">Hello <strong>${esc(safeName)}</strong>, your organizer request for <strong>${esc(organizationName)}</strong> has been approved.</p>
      <div style="margin:14px 0;padding:14px 16px;background:#FFFFFF;border:1px solid #C9E0CF;border-radius:12px;font-size:13px;line-height:1.7">
        <p style="margin:0"><strong>Verified Email:</strong> ${esc(email)}</p>
        <p style="margin:6px 0 0"><strong>Status:</strong> <span style="display:inline-block;padding:2px 8px;border-radius:999px;background:#DCFCE7;color:#166534;font-weight:700">Approved</span></p>
      </div>
      <div style="margin:18px 0">
        <a href="${esc(activationUrl)}" style="display:inline-block;padding:12px 22px;border-radius:999px;background:#F26A2E;color:#FFFFFF;font-weight:800;font-size:14px;text-decoration:none">Complete Account Setup</a>
      </div>
      <p style="margin:0 0 8px;font-size:12px;color:#6B6058">Or copy this link into your browser (expires in ${esc(String(expiresHours))} hours, single use):</p>
      <p style="margin:0;font-size:12px;word-break:break-all;color:#241F1B">${esc(activationUrl)}</p>
    `,
  });
  return { subject, text: `${text}\n`, html };
}

function organizerRequestRejectedTemplate({ fullName, organizationName, reason, resubmitUrl, lang = 'en' }) {
  const code = normalizeLanguage(lang);
  const safeName = fullName || 'Organizer';
  const subject = `TraveX: Update on organizer verification request for ${organizationName}`;
  const text = [
    `Hello ${safeName},`,
    '',
    `Your organizer verification request for "${organizationName}" was not approved.`,
    reason ? `Reason provided by admin: ${reason}` : '',
    '',
    resubmitUrl ? `You may address the feedback and submit a new verification request at:\n${resubmitUrl}` : 'You may address the feedback and submit a new verification request on the TraveX registration page.',
  ].filter(Boolean).join('\n');

  const html = wrapLayout({
    lang: code,
    title: subject,
    preheader: `Organizer verification update for ${organizationName}`,
    bodyHtml: `
      <h2 style="margin:0 0 10px;font-size:20px;color:#241F1B">Organizer Verification Not Approved</h2>
      <p style="margin:0 0 12px;font-size:14px;line-height:1.6">Hello <strong>${esc(safeName)}</strong>, your verification request for <strong>${esc(organizationName)}</strong> was rejected.</p>
      <div style="margin:14px 0;padding:14px 16px;background:#FEF2F2;border:1px solid #EFC9C2;border-radius:12px;font-size:13px;line-height:1.7;color:#7D2F27">
        <p style="margin:0"><strong>Status:</strong> Rejected</p>
        ${reason ? `<p style="margin:6px 0 0"><strong>Reason:</strong> ${esc(reason)}</p>` : ''}
      </div>
      ${resubmitUrl ? `<div style="margin:16px 0"><a href="${esc(resubmitUrl)}" style="display:inline-block;padding:10px 20px;border-radius:999px;background:#241F1B;color:#FFFFFF;font-weight:700;font-size:13px;text-decoration:none">Submit New Verification Request</a></div>` : ''}
    `,
  });
  return { subject, text: `${text}\n`, html };
}

module.exports = {
  accountVerificationOtpTemplate,
  forgotPasswordOtpTemplate,
  loginOtpTemplate,
  passwordResetConfirmationTemplate,
  tripSharingNotificationTemplate,
  accountNotificationTemplate,
  welcomeEmailTemplate,
  loginAlertTemplate,
  bookingNotificationTemplate,
  tripUpdatedNotificationTemplate,
  organizerRequestSubmittedTemplate,
  organizerRequestApprovedTemplate,
  organizerRequestRejectedTemplate,
};
