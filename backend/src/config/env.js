/* Environment configuration validation and non-secret capability reporting.
   Never logs secret values. Treats sentinel values (e.g. NOT_REQUIRED) as unconfigured. */

const { getMailConfig, isDevMailFallbackActive, isEtherealConfig } = require('./email.config');
const { inspectSmsConfig } = require('../services/notifications/sms');
const { isSet } = require('./sentinel');

function validateEnv(env = process.env, { log = console.log, warn = console.warn } = {}) {
  const isProd = env.NODE_ENV === 'production';
  const missingRequired = [];
  const missingOptional = [];

  if (isProd && !isSet(env.MONGODB_URI)) {
    missingRequired.push('MONGODB_URI (required in production; embedded DB fallback is disabled in production)');
  }
  if (isProd && (!isSet(env.JWT_SECRET) || String(env.JWT_SECRET).length < 32)) {
    missingRequired.push('JWT_SECRET (32+ random characters required in production)');
  }
  if (isProd && String(env.MAIL_PROVIDER || '').toLowerCase() === 'dev-fallback') {
    missingRequired.push('MAIL_PROVIDER cannot be dev-fallback in production');
  }
  if (isProd && isEtherealConfig(env)) {
    missingRequired.push('Ethereal test email is forbidden in production; configure real SMTP (MAIL_HOST, MAIL_USER, MAIL_PASS, MAIL_FROM_ADDRESS)');
  }
  if (isProd && String(env.SMS_PROVIDER || '').toLowerCase() === 'dev-sandbox') {
    missingRequired.push('SMS_PROVIDER cannot be dev-sandbox in production');
  }

  const aiProviderRaw = String(env.AI_PROVIDER || '').toLowerCase().trim();
  const hasExternalAiKey = aiProviderRaw !== 'local' && isSet(env.AI_API_KEY);
  if (!hasExternalAiKey) missingOptional.push('External AI key not set (using built-in local AI/NLP parser)');

  const mailCfg = getMailConfig(env);
  const mailDevFallback = isDevMailFallbackActive(env);
  const hasMail = Boolean(mailCfg) || mailDevFallback;
  if (!hasMail) {
    const partialMail = isSet(env.MAIL_HOST) && (!isSet(env.MAIL_USER) || !isSet(env.MAIL_PASS));
    missingOptional.push(partialMail
      ? 'MAIL_USER/MAIL_PASS missing while MAIL_HOST is set (complete SMTP credentials to enable email delivery)'
      : 'MAIL_HOST/MAIL_USER/MAIL_PASS (email OTP and security emails disabled until SMTP is configured)');
  }

  const smsInfo = inspectSmsConfig(env);
  const hasTwilio = Boolean(smsInfo.config);
  const smsSandbox = !isProd && smsInfo.provider === 'dev-sandbox';
  const hasSms = hasTwilio || smsSandbox;
  if (!hasSms) {
    missingOptional.push(
      smsInfo.provider === 'twilio'
        ? `SMS_PROVIDER=twilio incomplete (${smsInfo.reason})`
        : 'SMS_PROVIDER=disabled (optional SMS notifications disabled)'
    );
  }

  if (missingRequired.length) {
    warn(`[env] Missing or weak production configuration: ${missingRequired.join('; ')}`);
  }
  if (env.NODE_ENV !== 'test' && smsInfo.provider === 'twilio' && !hasTwilio) {
    warn(`[sms] ${smsInfo.reason}`);
  }
  if (env.LOG_REQUESTS !== 'false' && env.NODE_ENV !== 'test') {
    const mailLabel = mailCfg ? mailCfg.provider : (mailDevFallback ? 'dev-fallback' : 'unconfigured');
    const aiLabel = hasExternalAiKey ? (aiProviderRaw || 'external') : 'local';
    const smsLabel = hasTwilio ? 'twilio' : (smsSandbox ? 'dev-sandbox' : (smsInfo.provider === 'twilio' ? 'twilio:unconfigured' : 'disabled'));
    const obsEnabled = String(env.OBSERVABILITY_ENABLED || 'true').trim().toLowerCase() !== 'false';
    const sentryLabel = obsEnabled && isSet(env.SENTRY_DSN) ? 'enabled' : 'disabled';
    const rzpLabel = isSet(env.RAZORPAY_KEY_ID) && isSet(env.RAZORPAY_KEY_SECRET)
      ? (/^rzp_live_/i.test(env.RAZORPAY_KEY_ID) ? (env.RAZORPAY_LIVE_ENABLED === 'true' ? 'razorpay:live' : 'razorpay:live-blocked') : 'razorpay:sandbox')
      : 'offline-only';
    const dbLabel = isSet(env.MONGODB_URI) ? 'external' : (!isProd && env.ALLOW_EMBEDDED_DB !== 'false' ? 'embedded' : 'unconfigured');
    log(`[env] TraveX startup capabilities -> db:${dbLabel} ai:${aiLabel} mail:${mailLabel} sms:${smsLabel} map:${(env.MAP_PROVIDER || 'leaflet').toLowerCase()} payments:${rzpLabel} sentry:${sentryLabel}`);
  }

  const obsEnabled = String(env.OBSERVABILITY_ENABLED || 'true').trim().toLowerCase() !== 'false';
  const rzpConfigured = isSet(env.RAZORPAY_KEY_ID) && isSet(env.RAZORPAY_KEY_SECRET);
  return {
    missingRequired,
    missingOptional,
    capabilities: {
      ai: hasExternalAiKey,
      aiMode: hasExternalAiKey ? 'external' : 'local',
      mail: hasMail,
      sms: hasSms,
      razorpay: rzpConfigured,
      mapProvider: (env.MAP_PROVIDER || 'leaflet').toLowerCase(),
      sentry: obsEnabled && isSet(env.SENTRY_DSN),
      otel: obsEnabled && (String(env.OTEL_ENABLED || '').toLowerCase() === 'true' || isSet(env.SENTRY_DSN)),
    },
  };
}

module.exports = { validateEnv };
