const crypto = require('crypto');
const { cleanEnv } = require('../config/sentinel');
const { User, UserNotification, NotificationLog } = require('../models');
const { mailStatus, sendEmail, trackEmailJob } = require('./email.service');
const { smsStatus, sendSms, isTestSmsSenderActive } = require('./notifications/sms');
const { welcomeEmailTemplate, loginAlertTemplate } = require('./email.templates');
const { recordAudit } = require('./audit');
const { emitUserNotification } = require('../realtime');
const { canSendEmailNotification, canSendLiveSms } = require('./notifications/dispatcher');
const { recordNotificationFailure } = require('./observability');
const { effectiveLang, normalizeLanguage } = require('../utils/locale');
const { getCommsText, fmtDateTime } = require('../locales/commsI18n');

function frontendBaseUrl() {
  const candidates = [
    process.env.FRONTEND_URL,
    process.env.RENDER_EXTERNAL_URL,
    process.env.BACKEND_URL,
  ];
  for (const field of candidates) {
    const first = cleanEnv(String(field || '').split(',')[0]);
    if (first) return first.replace(/\/+$/, '');
  }
  return process.env.NODE_ENV === 'production' ? '' : 'http://localhost:5173';
}

function resolveClientIp(req) {
  const fwd = String(req?.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req?.ip || '';
}

function summarizeUserAgent(req) {
  const ua = String(req?.headers?.['user-agent'] || '').trim();
  if (!ua) return '';
  const browser = /Edg\//.test(ua) ? 'Edge'
    : /Chrome\//.test(ua) ? 'Chrome'
      : /Firefox\//.test(ua) ? 'Firefox'
        : /Safari\//.test(ua) ? 'Safari'
          : '';
  const os = /Windows/i.test(ua) ? 'Windows'
    : /Android/i.test(ua) ? 'Android'
      : /iPhone|iPad/i.test(ua) ? 'iOS'
        : /Mac OS/i.test(ua) ? 'macOS'
          : /Linux/i.test(ua) ? 'Linux'
            : '';
  if (browser && os) return `${browser} on ${os}`;
  return ua.slice(0, 80);
}

function dashboardUrlFor(role) {
  const base = frontendBaseUrl();
  if (!base) return '';
  const path = role === 'operator' ? '/operator' : role === 'admin' ? '/admin' : '/trips';
  return `${base}${path}`;
}

function dispatchWelcomeEmail(user, { req = null, method = 'password', lang = '' } = {}) {
  if (!user?._id || !canSendEmailNotification(user)) {
    return Promise.resolve({ ok: false, skipped: 'unconfigured_or_non_routable' });
  }
  const userLang = normalizeLanguage(lang || user?.preferences?.preferredLanguage || (req ? effectiveLang(req) : 'en'));
  return trackEmailJob((async () => {
    try {
      const claimed = await User.findOneAndUpdate(
        { _id: user._id, welcomeEmailSentAt: null },
        { $set: { welcomeEmailSentAt: new Date() } },
        { returnDocument: 'after' }
      );
      if (!claimed) return { ok: true, skipped: 'already_sent' };

      const mail = welcomeEmailTemplate({
        name: user.name,
        email: user.email,
        role: user.role,
        dashboardUrl: dashboardUrlFor(user.role),
        lang: userLang,
      });
      const sent = await sendEmail({
        to: user.email,
        ...mail,
        dedupeKey: `welcome:${user._id}`,
        dedupeTtlMs: 24 * 60 * 60 * 1000,
      });
      if (!sent?.ok) {
        console.warn(`[mail] Welcome email failed for ${user.email}: ${sent?.error || 'unknown error'}`);
        await User.updateOne({ _id: user._id }, { $set: { welcomeEmailSentAt: null } }).catch(() => { });
      }
      recordAudit({
        actor: user,
        action: sent?.ok ? 'user.welcome_email_sent' : 'user.welcome_email_failed',
        targetType: 'user',
        targetId: user._id,
        summary: `Welcome email (${method}) for ${user.email}: ${sent?.status || 'FAILED'}${sent?.error ? ` (${sent.error})` : ''}`,
        req,
      });
      return sent;
    } catch (err) {
      console.warn(`[mail] Welcome email error for ${user.email}:`, err?.message || err);
      return { ok: false, error: err?.message || 'Welcome email failed' };
    }
  })());
}

function formatLoginMethodLabel(method, lang = 'en') {
  const m = String(method || 'password').trim().toLowerCase();
  const c = getCommsText(lang);
  return c.loginAlert.methods[m] || c.loginAlert.methods.password;
}

function resolveEmailSkipReason(user, mailState) {
  if (!user?.email) return 'SKIPPED_NO_EMAIL';
  if (!mailState?.configured) return 'SKIPPED_UNCONFIGURED';
  if (mailState.provider === 'dev-fallback' || mailState.provider === 'ethereal' || mailState.simulated) return 'SKIPPED_SIMULATED';
  if (user?.isDemo) return 'SKIPPED_DEMO';
  return 'SKIPPED_NON_ROUTABLE';
}

function resolveSmsSkipReason(user, smsState) {
  if (!user?.phone) return 'SKIPPED_NO_PHONE';
  if (!smsState?.configured) return 'SKIPPED_UNCONFIGURED';
  if (user?.isDemo) return 'SKIPPED_DEMO';
  return 'SKIPPED_NON_ROUTABLE';
}

function notifyOnLogin(user, { method, identifier, req = null, eventId = '' }) {
  if (!user?._id) return Promise.resolve(null);
  if (req?.res?.locals?._loginAlertDispatched) return Promise.resolve(null);
  if (req?.res?.locals) req.res.locals._loginAlertDispatched = true;

  const userLang = normalizeLanguage(user?.preferences?.preferredLanguage || (req ? effectiveLang(req) : 'en'));
  const la = getCommsText(userLang).loginAlert;
  const loginAt = new Date();
  const normalizedMethod = String(method || 'password');
  const methodLabel = formatLoginMethodLabel(normalizedMethod, userLang);
  const ip = resolveClientIp(req);
  const userAgent = summarizeUserAgent(req);
  // Generate a fresh event ID per login call so reused proxy request IDs never suppress real login alerts.
  const loginEventId = eventId || crypto.randomUUID();
  const eventKey = `login:${user._id}:${loginEventId}`;
  const alertState = { email: 'skipped', sms: 'skipped' };

  // Keep in-memory user doc aligned so immediate login profile response has accurate timestamps.
  try {
    user.lastLoginAt = loginAt;
    user.lastLoginMethod = normalizedMethod;
  } catch { /* frozen/lean object */ }

  const mailState = mailStatus();
  const smsState = smsStatus();
  const shouldEmail = canSendEmailNotification(user);
  const shouldSms = Boolean(
    user.phone
    && smsState.configured
    && (isTestSmsSenderActive() || (!user?.isDemo && (smsState.provider === 'dev-sandbox' || canSendLiveSms(user.email))))
  );
  const emailSkipReason = resolveEmailSkipReason(user, mailState);
  const smsSkipReason = resolveSmsSkipReason(user, smsState);
  const when = fmtDateTime(loginAt, userLang);

  // Persist login timestamp & audit log regardless of outbound mail/SMS configuration
  const userStampPromise = User.updateOne(
    { _id: user._id },
    { $set: { lastLoginAt: loginAt, lastLoginMethod: normalizedMethod } }
  ).catch((err) => {
    console.warn(`[auth] Failed to persist lastLoginAt for ${user.email}:`, err?.message || err);
  });

  // Persist login notification history + emit real-time push in parallel without delaying immediate email/SMS dispatch.
  const historyPromise = UserNotification.create({
    user: user._id,
    eventKey,
    eventType: 'login_alert',
    title: la.inAppTitle(methodLabel),
    message: la.inAppMsg(user.email || user.phone, methodLabel, when, userAgent),
    details: { method: normalizedMethod, identifier, ip, device: userAgent, loginAt },
    channels: {
      inApp: { status: 'DELIVERED', at: loginAt },
      email: {
        status: shouldEmail ? 'PENDING' : emailSkipReason,
        recipient: user.email || '',
        verified: Boolean(user.emailVerified),
      },
      sms: {
        status: shouldSms ? 'PENDING' : smsSkipReason,
        recipient: user.phone || '',
        verified: Boolean(user.phoneVerified),
      },
    },
  }).then(async (doc) => {
    const unreadCount = await UserNotification.countDocuments({ user: user._id, readAt: null }).catch(() => 1);
    emitUserNotification({ userId: user._id, notification: doc, unreadCount });
    return doc;
  }).catch((err) => {
    console.warn(`[notifications] Failed to store login notification for ${user.email}:`, err?.message || err);
    return null;
  });

  const channelTasks = [userStampPromise];

  if (shouldEmail) {
    alertState.email = 'queued';
    const mail = loginAlertTemplate({
      name: user.name,
      email: user.email,
      method,
      identifier,
      loginAt,
      ip,
      userAgent,
      lang: userLang,
    });
    const emailTask = (async () => {
      let res;
      try {
        res = await sendEmail({
          to: user.email,
          ...mail,
          dedupeKey: eventKey,
          dedupeTtlMs: 5 * 60 * 1000,
        });
      } catch (err) {
        const errMsg = err?.message || 'Unexpected error during login email dispatch';
        recordNotificationFailure({ channel: 'email', provider: mailState.provider || 'smtp', error: errMsg });
        res = { ok: false, status: 'FAILED', provider: mailState.provider || 'smtp', messageId: '', error: errMsg };
      }

      const now = new Date();
      const finalStatus = res?.status || (res?.ok ? 'SENT' : 'FAILED');
      const finalError = res?.error || (res?.ok ? '' : 'Login email confirmation failed');
      const log = await NotificationLog.create({
        user: user._id,
        eventType: 'login_alert',
        eventKey,
        channel: 'email',
        provider: res?.provider || 'smtp',
        recipient: user.email,
        subject: mail.subject,
        status: finalStatus,
        providerMessageId: res?.messageId || '',
        previewUrl: '',
        errorMessage: finalError,
        sentAt: res?.ok ? now : null,
        failedAt: res?.ok ? null : now,
      }).catch((logErr) => {
        console.warn(`[mail] Failed to write login email NotificationLog for ${user.email}:`, logErr?.message || logErr);
        return null;
      });

      const doc = await historyPromise;
      if (doc?._id) {
        await UserNotification.updateOne(
          { _id: doc._id },
          {
            $set: {
              'channels.email': {
                status: finalStatus,
                recipient: user.email,
                verified: Boolean(user.emailVerified),
                logId: log?._id || null,
                error: finalError,
              },
            },
          }
        ).catch((updErr) => {
          console.warn(`[notifications] Failed to update login email status for ${user.email}:`, updErr?.message || updErr);
        });
      }

      if (res?.ok) {
        await recordAudit({
          actor: user,
          action: 'user.login_alert_sent',
          targetType: 'user',
          targetId: user._id,
          summary: `Login email alert (${method}) sent to ${user.email} (${finalStatus})`,
          req,
        }).catch(() => { });
      } else {
        console.warn(`[mail] Login alert email failed for ${user.email}: ${finalError}`);
        await recordAudit({
          actor: user,
          action: 'user.login_alert_failed',
          targetType: 'user',
          targetId: user._id,
          summary: `Login email alert failed for ${user.email}: ${finalError}`,
          req,
        }).catch(() => { });
      }
    })();
    channelTasks.push(trackEmailJob(emailTask));
  } else {
    alertState.email = `skipped:${emailSkipReason}`;
  }

  if (shouldSms) {
    alertState.sms = 'queued';
    const smsTask = (async () => {
      const smsBody = la.smsBody(methodLabel, user.email || user.phone, when, userAgent);
      let res;
      try {
        res = await sendSms({
          to: user.phone,
          body: smsBody,
          dedupeKey: `${eventKey}:sms`,
        });
      } catch (err) {
        const errMsg = err?.message || 'Unexpected error during login SMS dispatch';
        recordNotificationFailure({ channel: 'sms', provider: smsState.provider || 'twilio', error: errMsg });
        res = { ok: false, status: 'FAILED', provider: smsState.provider || 'twilio', messageId: '', normalizedTo: user.phone, error: errMsg };
      }

      const now = new Date();
      const finalStatus = res?.status || (res?.ok ? 'SENT' : 'FAILED');
      const finalError = res?.error || (res?.ok ? '' : 'Login SMS confirmation failed');
      const recipient = res?.normalizedTo || user.phone;
      const log = await NotificationLog.create({
        user: user._id,
        eventType: 'login_alert',
        eventKey,
        channel: 'sms',
        provider: res?.provider || 'twilio',
        recipient,
        subject: la.inAppTitle(methodLabel),
        status: finalStatus,
        providerMessageId: res?.messageId || '',
        errorMessage: finalError,
        sentAt: res?.ok ? now : null,
        failedAt: res?.ok ? null : now,
      }).catch((logErr) => {
        console.warn(`[sms] Failed to write login SMS NotificationLog for ${recipient}:`, logErr?.message || logErr);
        return null;
      });

      const doc = await historyPromise;
      if (doc?._id) {
        await UserNotification.updateOne(
          { _id: doc._id },
          {
            $set: {
              'channels.sms': {
                status: finalStatus,
                recipient,
                verified: Boolean(user.phoneVerified),
                logId: log?._id || null,
                error: finalError,
              },
            },
          }
        ).catch((updErr) => {
          console.warn(`[notifications] Failed to update login SMS status for ${recipient}:`, updErr?.message || updErr);
        });
      }

      if (res?.ok) {
        await recordAudit({
          actor: user,
          action: 'user.login_sms_alert_sent',
          targetType: 'user',
          targetId: user._id,
          summary: `Login SMS alert (${method}) sent to ${recipient}`,
          req,
        }).catch(() => { });
      } else {
        console.warn(`[sms] Login alert SMS failed for ${recipient}: ${finalError}`);
        await recordAudit({
          actor: user,
          action: 'user.login_sms_alert_failed',
          targetType: 'user',
          targetId: user._id,
          summary: `Login SMS alert failed for ${recipient}: ${finalError}`,
          req,
        }).catch(() => { });
      }
    })();
    channelTasks.push(trackEmailJob(smsTask));
  } else {
    alertState.sms = `skipped:${smsSkipReason}`;
  }

  recordAudit({
    actor: user,
    action: 'user.login',
    targetType: 'user',
    targetId: user._id,
    summary: `${user.email} signed in via ${normalizedMethod}${userAgent ? ` · ${userAgent}` : ''} (emailAlert=${alertState.email}, smsAlert=${alertState.sms})`,
    req,
  }).catch(() => { });

  return trackEmailJob(Promise.all([historyPromise, ...channelTasks]));
}

module.exports = {
  canSendEmailNotification,
  canSendLiveSms,
  dispatchWelcomeEmail,
  notifyOnLogin,
};
