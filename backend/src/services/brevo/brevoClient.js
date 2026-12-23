/* Centralized Brevo REST API client, credential validation, error classification,
   and account/channel capability verification via the official @getbrevo/brevo SDK. */

const { BrevoClient, BrevoTimeoutError } = require('@getbrevo/brevo');
const { cleanEnv } = require('../../config/sentinel');
const { isEmail } = require('../../utils/text');

const DEFAULT_BREVO_BASE_URL = 'https://api.brevo.com/v3';

function getBrevoBaseUrl(env = process.env) {
  return (cleanEnv(env.BREVO_API_BASE_URL) || DEFAULT_BREVO_BASE_URL).replace(/\/+$/, '');
}

function inspectBrevoApiKey(env = process.env) {
  const apiKey = cleanEnv(env.BREVO_API_KEY);
  if (!apiKey) {
    return {
      ok: false,
      apiKey: '',
      missing: true,
      invalid: false,
      reason: 'Missing in backend/.env: BREVO_API_KEY.',
    };
  }
  if (/^xsmtpsib-/i.test(apiKey)) {
    return {
      ok: false,
      apiKey: '',
      missing: false,
      invalid: true,
      reason: 'Invalid format in backend/.env: BREVO_API_KEY is an SMTP relay key (xsmtpsib-...). Use a Brevo v3 REST API key (xkeysib-...).',
    };
  }
  return {
    ok: true,
    apiKey,
    missing: false,
    invalid: false,
    reason: '',
  };
}

function inspectBrevoEmailConfig(env = process.env) {
  const keyState = inspectBrevoApiKey(env);
  const senderEmail = cleanEnv(env.BREVO_SENDER_EMAIL);
  const senderName = cleanEnv(env.BREVO_SENDER_NAME, 'TraveX') || 'TraveX';
  const missingKeys = [];
  const invalidKeys = [];

  if (keyState.missing) missingKeys.push('BREVO_API_KEY');
  else if (keyState.invalid) invalidKeys.push('BREVO_API_KEY');

  if (!senderEmail) missingKeys.push('BREVO_SENDER_EMAIL');
  else if (!isEmail(senderEmail)) invalidKeys.push('BREVO_SENDER_EMAIL');

  if (missingKeys.length || invalidKeys.length) {
    const parts = [];
    if (missingKeys.length) parts.push(`Missing in backend/.env: ${missingKeys.join(', ')}`);
    if (invalidKeys.length) {
      parts.push(
        invalidKeys.includes('BREVO_API_KEY')
          ? keyState.reason
          : `Invalid format in backend/.env: ${invalidKeys.join(', ')} (BREVO_SENDER_EMAIL must be a valid sender email address verified in Brevo)`,
      );
    }
    return {
      configured: false,
      config: null,
      missingKeys,
      invalidKeys,
      reason: `${parts.join('. ')}.`,
    };
  }

  return {
    configured: true,
    config: {
      provider: 'brevo',
      apiKey: keyState.apiKey,
      senderEmail,
      senderName,
      from: `${senderName} <${senderEmail}>`,
      baseUrl: getBrevoBaseUrl(env),
      host: 'api.brevo.com',
      port: 443,
      secure: true,
    },
    missingKeys: [],
    invalidKeys: [],
    reason: '',
  };
}

function getBrevoEmailConfig(env = process.env) {
  return inspectBrevoEmailConfig(env).config;
}

function isValidBrevoSmsSender(sender) {
  return /^(\+[1-9]\d{7,14}|[a-zA-Z0-9]{1,11})$/.test(String(sender || '').trim());
}

function inspectBrevoSmsConfig(env = process.env) {
  const rawEnabled = cleanEnv(env.BREVO_SMS_ENABLED).toLowerCase();
  const enabled = rawEnabled === 'true';

  if (!enabled) {
    return {
      enabled: false,
      configured: false,
      config: null,
      missingKeys: [],
      invalidKeys: [],
      reason: 'Brevo Transactional SMS is disabled in backend/.env (set BREVO_SMS_ENABLED=true only after activating Transactional SMS, purchasing SMS credits, and setting BREVO_SMS_SENDER).',
    };
  }

  const keyState = inspectBrevoApiKey(env);
  const rawSender = cleanEnv(env.BREVO_SMS_SENDER);
  const missingKeys = [];
  const invalidKeys = [];

  if (keyState.missing) missingKeys.push('BREVO_API_KEY');
  else if (keyState.invalid) invalidKeys.push('BREVO_API_KEY');

  if (!rawSender) missingKeys.push('BREVO_SMS_SENDER');
  else if (!isValidBrevoSmsSender(rawSender)) invalidKeys.push('BREVO_SMS_SENDER');

  if (missingKeys.length || invalidKeys.length) {
    const parts = [];
    if (missingKeys.length) parts.push(`Missing in backend/.env: ${missingKeys.join(', ')}`);
    if (invalidKeys.length) {
      parts.push(
        invalidKeys.includes('BREVO_API_KEY')
          ? keyState.reason
          : 'Invalid format in backend/.env: BREVO_SMS_SENDER (must be 1-11 alphanumeric characters without spaces, or an E.164 phone number like +919876543210)',
      );
    }
    return {
      enabled: true,
      configured: false,
      config: null,
      missingKeys,
      invalidKeys,
      reason: `${parts.join('. ')}.`,
    };
  }

  return {
    enabled: true,
    configured: true,
    config: {
      provider: 'brevo',
      apiKey: keyState.apiKey,
      sender: rawSender,
      baseUrl: getBrevoBaseUrl(env),
    },
    missingKeys: [],
    invalidKeys: [],
    reason: '',
  };
}

function getBrevoSmsConfig(env = process.env) {
  return inspectBrevoSmsConfig(env).config;
}

function createBrevoClient(apiKey, env = process.env) {
  if (!apiKey) {
    throw new Error('BREVO_API_KEY is required to initialize BrevoClient');
  }
  return new BrevoClient({
    apiKey,
    baseUrl: getBrevoBaseUrl(env),
    fetch: (...args) => globalThis.fetch(...args),
    timeoutInSeconds: 15,
    maxRetries: 0,
  });
}

function extractBrevoErrorParts(err) {
  const status = Number(err?.statusCode ?? err?.status ?? 0) || 0;
  const body = err?.body && typeof err.body === 'object' ? err.body : {};
  const rawMessage = String(body?.message || err?.message || '').trim();
  const code = String(body?.code || err?.code || '').toLowerCase();
  return { status, body, rawMessage, code };
}

function classifyBrevoApiError(err, channel = 'email') {
  if (err instanceof BrevoTimeoutError || err?.name === 'TimeoutError') {
    return channel === 'sms'
      ? 'Brevo Transactional SMS API request timed out.'
      : 'Brevo Transactional Email API request timed out.';
  }

  const { status, rawMessage, code } = extractBrevoErrorParts(err);

  if (status === 401) {
    const ipMatch = rawMessage.match(/unrecognised IP address\s+([^\s.]+)/i);
    if (ipMatch || /authorised_ips|unrecognised IP/i.test(rawMessage)) {
      const ipText = ipMatch?.[1] ? ` (${ipMatch[1]})` : '';
      return `Brevo blocked this server IP${ipText}. Add it under Security -> Authorised IPs in Brevo (https://app.brevo.com/security/authorised_ips).`;
    }
    return 'Brevo API authentication failed (HTTP 401). Verify BREVO_API_KEY in backend/.env.';
  }

  if (status === 403 || code === 'permission_denied') {
    if (/transactional\.sms/i.test(rawMessage)) {
      return 'BREVO_API_KEY lacks Transactional SMS permission (HTTP 403). Enable transactional.sms permission on your Brevo API key and ensure Transactional SMS is activated on your Brevo account.';
    }
    if (/transactional\.email/i.test(rawMessage)) {
      return 'BREVO_API_KEY lacks Transactional Email permission (HTTP 403). Enable transactional.email (SMTP/Transactional) permission on your Brevo API key.';
    }
    if (channel === 'sms') {
      return `BREVO_API_KEY lacks Transactional SMS permission (HTTP 403)${rawMessage ? `: ${rawMessage}` : '.'}`;
    }
    return `BREVO_API_KEY lacks required Brevo API permission (HTTP 403)${rawMessage ? `: ${rawMessage}` : '.'}`;
  }

  if (status === 402 || /credit|balance|insufficient/i.test(rawMessage)) {
    return channel === 'sms'
      ? 'Insufficient Brevo SMS credits. Purchase transactional SMS credits in Brevo before sending SMS.'
      : 'Insufficient Brevo email quota/credits. Check your Brevo plan credits.';
  }

  if (status === 429) {
    return 'Brevo API rate limit exceeded. Please wait briefly and try again.';
  }

  if (status === 400 && /sender/i.test(rawMessage)) {
    return `Brevo rejected the configured sender (${rawMessage}). Verify your sender in Brevo.`;
  }

  if (rawMessage) return rawMessage;
  if (status > 0) return `Brevo ${channel.toUpperCase()} API returned HTTP ${status}.`;
  return channel === 'sms'
    ? 'Could not reach Brevo Transactional SMS API.'
    : 'Could not reach Brevo Transactional Email API.';
}

function isTransientBrevoError(err) {
  if (err instanceof BrevoTimeoutError || err?.name === 'TimeoutError') return true;
  const { status } = extractBrevoErrorParts(err);
  if (status === 0) return true; // network/socket error
  return status === 429 || status >= 500;
}

function extractSmsCreditsFromAccount(accountData) {
  const plans = Array.isArray(accountData?.plan) ? accountData.plan : [];
  const smsPlan = plans.find((p) => String(p?.type || '').toLowerCase() === 'sms');
  return typeof smsPlan?.credits === 'number' ? smsPlan.credits : null;
}

async function verifyBrevoConnection(env = process.env) {
  const inspected = inspectBrevoEmailConfig(env);
  if (!inspected.config) {
    return {
      ok: false,
      provider: 'unconfigured',
      host: 'api.brevo.com',
      port: 443,
      fromAddress: cleanEnv(env.BREVO_SENDER_EMAIL),
      error: inspected.reason,
    };
  }

  const cfg = inspected.config;
  const client = createBrevoClient(cfg.apiKey, env);

  try {
    const account = await client.account.getAccount();
    const smsCredits = extractSmsCreditsFromAccount(account);
    let senderVerified = null;

    try {
      const sendersRes = await client.senders.getSenders();
      const list = Array.isArray(sendersRes?.senders) ? sendersRes.senders : null;
      if (list) {
        senderVerified = list.some(
          (s) => String(s?.email || '').toLowerCase() === cfg.senderEmail.toLowerCase() && s?.active !== false,
        );
      }
    } catch {
      senderVerified = null;
    }

    if (senderVerified === false) {
      return {
        ok: false,
        provider: 'brevo',
        host: cfg.host,
        port: cfg.port,
        fromAddress: cfg.senderEmail,
        accountEmail: account?.email || '',
        smsCredits,
        senderVerified: false,
        error: `BREVO_SENDER_EMAIL (${cfg.senderEmail}) is not verified as an active sender in Brevo. Verify it in Brevo -> Senders & Domains.`,
      };
    }

    return {
      ok: true,
      provider: 'brevo',
      host: cfg.host,
      port: cfg.port,
      fromAddress: cfg.senderEmail,
      accountEmail: account?.email || '',
      smsCredits,
      senderVerified,
    };
  } catch (err) {
    const { status, rawMessage } = extractBrevoErrorParts(err);
    // Scoped Brevo API keys with transactional.email access but without "account" scope fail /v3/account
    // with 403; probe the transactional SMTP API endpoint directly so scoped keys still verify accurately.
    if (status === 403 && /resource\s+"?account"?/i.test(rawMessage)) {
      try {
        await client.transactionalEmails.getAggregatedSmtpReport({ days: 1 });
        return {
          ok: true,
          provider: 'brevo',
          host: cfg.host,
          port: cfg.port,
          fromAddress: cfg.senderEmail,
          accountEmail: '',
          smsCredits: null,
          senderVerified: null,
          accountScopeLimited: true,
        };
      } catch (smtpErr) {
        return {
          ok: false,
          provider: 'brevo',
          host: cfg.host,
          port: cfg.port,
          fromAddress: cfg.senderEmail,
          error: classifyBrevoApiError(smtpErr, 'email'),
        };
      }
    }
    return {
      ok: false,
      provider: 'brevo',
      host: cfg.host,
      port: cfg.port,
      fromAddress: cfg.senderEmail,
      error: classifyBrevoApiError(err, 'email'),
    };
  }
}

async function verifyBrevoSmsCapability(env = process.env) {
  const inspected = inspectBrevoSmsConfig(env);
  if (!inspected.enabled || !inspected.config) {
    return {
      ok: false,
      enabled: inspected.enabled,
      configured: false,
      provider: inspected.enabled ? 'brevo' : 'disabled',
      sender: cleanEnv(env.BREVO_SMS_SENDER),
      smsCredits: null,
      error: inspected.reason,
    };
  }

  const cfg = inspected.config;
  const client = createBrevoClient(cfg.apiKey, env);

  try {
    await client.transactionalSms.getTransacAggregatedSmsReport({ days: 1 });
    let smsCredits = null;
    try {
      const account = await client.account.getAccount();
      smsCredits = extractSmsCreditsFromAccount(account);
    } catch {
      smsCredits = null;
    }

    if (smsCredits === 0) {
      return {
        ok: false,
        enabled: true,
        configured: true,
        provider: 'brevo',
        sender: cfg.sender,
        smsCredits: 0,
        error: 'Brevo account has 0 transactional SMS credits. Purchase SMS credits in Brevo before sending SMS.',
      };
    }

    return {
      ok: true,
      enabled: true,
      configured: true,
      provider: 'brevo',
      sender: cfg.sender,
      smsCredits,
      error: '',
    };
  } catch (err) {
    return {
      ok: false,
      enabled: true,
      configured: true,
      provider: 'brevo',
      sender: cfg.sender,
      smsCredits: null,
      error: classifyBrevoApiError(err, 'sms'),
    };
  }
}

module.exports = {
  DEFAULT_BREVO_BASE_URL,
  getBrevoBaseUrl,
  inspectBrevoApiKey,
  inspectBrevoEmailConfig,
  getBrevoEmailConfig,
  isValidBrevoSmsSender,
  inspectBrevoSmsConfig,
  getBrevoSmsConfig,
  createBrevoClient,
  classifyBrevoApiError,
  isTransientBrevoError,
  verifyBrevoConnection,
  verifyBrevoSmsCapability,
};
