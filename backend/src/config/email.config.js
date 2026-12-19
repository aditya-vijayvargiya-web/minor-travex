/* Centralized Nodemailer SMTP and OTP configuration.
   Strictly reads canonical MAIL_* and OTP_* variables from backend/.env.
   Blocks Ethereal test accounts and dev-fallback in production. Never logs secrets. */

const { cleanEnv, isSet } = require('./sentinel');

function isLoopbackHost(host = '') {
  return /^(127\.0\.0\.1|localhost|::1)$/i.test(String(host || '').trim());
}

function isGmailHost(host = '') {
  return /^smtp\.(gmail|googlemail)\.com$/i.test(String(host || '').trim());
}

function normalizeSmtpHost(rawHost = '') {
  let host = cleanEnv(rawHost);
  if (!host) return { host: '', embeddedPort: null };
  host = host.replace(/^smtps?:\/\//i, '').replace(/\/+$/, '');
  const portMatch = host.match(/^([^:\s]+):(\d{1,5})$/);
  if (portMatch) {
    return { host: portMatch[1].trim(), embeddedPort: Number(portMatch[2]) };
  }
  return { host: host.trim(), embeddedPort: null };
}

function normalizeSmtpPass(host = '', rawPass = '') {
  const str = String(rawPass ?? '').trim();
  if (!str) return '';
  // Google displays 16-char App Passwords with spaces ("abcd efgh ijkl mnop"); strip spaces for Gmail SMTP.
  if (isGmailHost(host)) {
    return str.replace(/\s+/g, '');
  }
  return str;
}

function resolveTransportSecurity({ port, secure = false, isLoopback = false }) {
  const parsedPort = Number(port) || 587;
  if (parsedPort === 465) {
    return { port: 465, secure: true, requireTLS: false };
  }
  if (parsedPort === 587) {
    return { port: 587, secure: false, requireTLS: !isLoopback };
  }
  const useSecure = secure === true || String(secure).toLowerCase() === 'true';
  return { port: parsedPort, secure: useSecure, requireTLS: false };
}

function isEtherealConfig(env = process.env) {
  const rawProvider = String(env.MAIL_PROVIDER || '').toLowerCase().trim();
  const { host } = normalizeSmtpHost(env.MAIL_HOST);
  return rawProvider === 'ethereal' || /ethereal\.email/i.test(host);
}

function isDevMailFallbackActive(env = process.env) {
  return env.NODE_ENV === 'development' && String(env.MAIL_PROVIDER || '').toLowerCase().trim() === 'dev-fallback';
}

function getMailConfig(env = process.env) {
  const isProd = env.NODE_ENV === 'production';
  const rawProvider = String(env.MAIL_PROVIDER || '').toLowerCase().trim();
  if (rawProvider === 'disabled' || rawProvider === 'dev-fallback') return null;
  if (isProd && rawProvider === 'ethereal') return null;

  const fromName = cleanEnv(env.MAIL_FROM_NAME, 'TraveX') || 'TraveX';
  const fromAddress = cleanEnv(env.MAIL_FROM_ADDRESS);

  if (rawProvider === 'brevo') {
    const apiKey = cleanEnv(env.BREVO_API_KEY);
    const user = cleanEnv(env.MAIL_USER);
    const senderEmail = fromAddress || (user.includes('@') ? user : '');
    if (!apiKey || !senderEmail) return null;
    return {
      provider: 'brevo',
      apiKey,
      host: 'api.brevo.com',
      port: 443,
      secure: true,
      fromName,
      fromAddress: senderEmail,
      from: `${fromName} <${senderEmail}>`,
    };
  }

  const { host, embeddedPort } = normalizeSmtpHost(env.MAIL_HOST);
  if (!host || /ethereal\.email/i.test(host)) return null;

  const isLoopback = isLoopbackHost(host);
  const rawPort = Number(env.MAIL_PORT) || embeddedPort || 587;
  const secureRaw = String(env.MAIL_SECURE ?? '').toLowerCase().trim();
  const { port, secure, requireTLS } = resolveTransportSecurity({
    port: rawPort,
    secure: secureRaw === 'true',
    isLoopback,
  });

  const user = cleanEnv(env.MAIL_USER);
  const pass = normalizeSmtpPass(host, cleanEnv(env.MAIL_PASS));

  if (!user || !pass) return null;

  const rawFrom = fromAddress || (user.includes('@') ? user : '');
  const isLocalPlaceholderFrom = /@[^@]+\.local$/i.test(rawFrom);
  const senderEmail = (!isLoopback && (!rawFrom || isLocalPlaceholderFrom) && user.includes('@'))
    ? user
    : rawFrom;
  if (!senderEmail) return null;

  const from = `${fromName} <${senderEmail}>`;

  return {
    provider: 'smtp',
    host,
    port,
    secure,
    requireTLS,
    isLoopback,
    user,
    pass,
    fromName,
    fromAddress: senderEmail || user,
    from,
  };
}

function getOtpConfig(env = process.env) {
  const length = Math.min(Math.max(Number(env.OTP_LENGTH) || 6, 4), 8);
  const ttlMinutes = Math.min(Math.max(Number(env.OTP_TTL_MINUTES) || 3, 1), 60);
  const maxAttempts = Math.min(Math.max(Number(env.OTP_MAX_ATTEMPTS) || 5, 1), 10);
  const rawCooldown = env.OTP_RESEND_COOLDOWN_SECONDS;
  const parsedCooldown = rawCooldown !== undefined && rawCooldown !== '' ? Number(rawCooldown) : 60;
  const resendCooldownSeconds = Math.min(Math.max(Number.isFinite(parsedCooldown) ? parsedCooldown : 60, 0), 600);
  return { length, ttlMinutes, maxAttempts, resendCooldownSeconds };
}

function isDevFallbackEnv(env = process.env) {
  return isDevMailFallbackActive(env) && !isSet(env.MAIL_USER);
}

module.exports = {
  getMailConfig,
  getOtpConfig,
  isDevMailFallbackActive,
  isDevFallbackEnv,
  isEtherealConfig,
  isGmailHost,
  isLoopbackHost,
  normalizeSmtpHost,
  normalizeSmtpPass,
  resolveTransportSecurity,
};
