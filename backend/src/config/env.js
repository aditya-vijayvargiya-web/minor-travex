/* Environment configuration validation and non-secret capability reporting.
   Never logs secret values. Treats sentinel values (e.g. NOT_REQUIRED) as unconfigured. */

const { inspectBrevoEmailConfig, inspectBrevoSmsConfig } = require('../services/brevo');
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

  const aiProviderRaw = String(env.AI_PROVIDER || '').toLowerCase().trim();
  const hasExternalAiKey = aiProviderRaw !== 'local' && isSet(env.AI_API_KEY);
  if (!hasExternalAiKey) missingOptional.push('External AI key not set (using built-in local AI/NLP parser)');

  const emailInfo = inspectBrevoEmailConfig(env);
  const hasMail = Boolean(emailInfo.configured && emailInfo.config);
  if (!hasMail) {
    missingOptional.push(emailInfo.reason || 'BREVO_API_KEY / BREVO_SENDER_EMAIL missing (Brevo transactional email disabled)');
  }

  const smsInfo = inspectBrevoSmsConfig(env);
  const hasSms = Boolean(smsInfo.configured && smsInfo.config);
  if (!hasSms) {
    missingOptional.push(smsInfo.reason || 'Brevo Transactional SMS disabled (optional SMS notifications disabled)');
  }

  if (missingRequired.length) {
    warn(`[env] Missing or weak production configuration: ${missingRequired.join('; ')}`);
  }
  if (env.NODE_ENV !== 'test' && smsInfo.enabled && !hasSms) {
    warn(`[sms] ${smsInfo.reason}`);
  }
  if (env.LOG_REQUESTS !== 'false' && env.NODE_ENV !== 'test') {
    const mailLabel = hasMail ? 'brevo' : 'unconfigured';
    const aiLabel = hasExternalAiKey ? (aiProviderRaw || 'external') : 'local';
    const smsLabel = hasSms ? 'brevo' : (smsInfo.enabled ? 'brevo:unconfigured' : 'disabled');
    const obsEnabled = String(env.OBSERVABILITY_ENABLED || 'true').trim().toLowerCase() !== 'false';
    const sentryLabel = obsEnabled && isSet(env.SENTRY_DSN) ? 'enabled' : 'disabled';
    const rzpLabel = isSet(env.RAZORPAY_KEY_ID) && isSet(env.RAZORPAY_KEY_SECRET)
      ? (/^rzp_live_/i.test(env.RAZORPAY_KEY_ID) ? (env.RAZORPAY_LIVE_ENABLED === 'true' ? 'razorpay:live' : 'razorpay:live-blocked') : 'razorpay:sandbox')
      : 'offline-only';
    const dbLabel = isSet(env.MONGODB_URI) ? 'external' : (!isProd && env.ALLOW_EMBEDDED_DB !== 'false' ? 'embedded' : 'unconfigured');
    const cacheLabel = isSet(env.REDIS_URL || env.VALKEY_URL) ? 'redis' : 'memory';
    log(`[env] TraveX startup capabilities -> db:${dbLabel} cache:${cacheLabel} ai:${aiLabel} mail:${mailLabel} sms:${smsLabel} map:${(env.MAP_PROVIDER || 'leaflet').toLowerCase()} payments:${rzpLabel} sentry:${sentryLabel}`);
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
      redis: isSet(env.REDIS_URL || env.VALKEY_URL),
      sentry: obsEnabled && isSet(env.SENTRY_DSN),
      otel: obsEnabled && (String(env.OTEL_ENABLED || '').toLowerCase() === 'true' || isSet(env.SENTRY_DSN)),
    },
  };
}

module.exports = { validateEnv };
