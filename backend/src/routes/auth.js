const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const router = require('express').Router();
const jwt = require('jsonwebtoken');
const { User, Operator, Booking, TrustedContact, SharedTrip, OtpRecord, PendingRegistration, UserNotification, OrganizerVerificationRequest } = require('../models');
const { verifyToken, optionalAuth, isOrganizerBlocked, organizerBlockedPayload } = require('../middleware/auth');
const { isVerified, listCards } = require('../services/trips');
const { asyncHandler } = require('../middleware/errorHandler');
const { badRequest, forbidden, conflict } = require('../utils/http');
const { isEmail, isPhone } = require('../utils/text');
const {
  validateName,
  validateUsername,
  verifyEmailDomainMx,
  validatePasswordStrength,
  normalizePhoneDigits,
} = require('../utils/authValidation');
const { cleanEnv } = require('../config/sentinel');
const { getVersionInfo } = require('../config/version');
const { rateLimit } = require('../middleware/rateLimit');
const { recordAudit } = require('../services/audit');
const { emailStatus, sendEmail, verifyEmailTransport, sendTestEmail } = require('../services/brevo');
const {
  smsStatus,
  sendSms,
  normalizePhoneToE164,
} = require('../services/brevo');
const {
  accountVerificationOtpTemplate,
  forgotPasswordOtpTemplate,
  loginOtpTemplate,
  passwordResetConfirmationTemplate,
  accountNotificationTemplate,
} = require('../services/email.templates');
const { dispatchWelcomeEmail, notifyOnLogin } = require('../services/accountNotifications');
const { assertOrganizerRegistrationAllowed, consumeApprovedRequestAtomic } = require('../services/organizerVerification');
const createOrganizerVerificationRouter = require('./organizerVerification');
const { issueOtp, verifyOtpCode } = require('../services/otp.service');
const { getOtpConfig } = require('../config/otp.config');
const { baseCookieOpts, ensureCsrfToken } = require('../middleware/csrf');
const {
  SUPPORTED_LANGS,
  effectiveLang,
  getBcp47,
  getDefaultConfiguredLanguage,
  isSupportedLanguage,
  normalizeLanguage,
} = require('../utils/locale');
const { msg, localizeAuthValidationMessage } = require('../locales/messages');

const reqMsg = (req, key, params) => msg(effectiveLang(req), key, params);
const reqVal = (req, check) => localizeAuthValidationMessage(check?.message, effectiveLang(req));

function resolveRequestedLanguage(req) {
  const raw = req.body?.preferredLanguage ?? req.body?.preferences?.preferredLanguage ?? req.body?.lang;
  if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
    if (!isSupportedLanguage(raw)) throw badRequest(reqMsg(req, 'auth.preferredLanguageInvalid'));
    return normalizeLanguage(raw);
  }
  return effectiveLang(req);
}

// Brute-force protection: failed sign-ins per account and IP, and new accounts per IP.
const loginLimiter = rateLimit({
  windowMs: 15 * 60000, max: Number(process.env.LOGIN_FAILURES_PER_15_MIN) || 10, name: 'login', onlyFailures: true,
  key: (req) => `${req.ip}:${String(req.body?.identifier || req.body?.email || req.body?.phone || req.path || '').trim().toLowerCase()}`
});
const registerLimiter = rateLimit({ windowMs: 15 * 60000, max: Number(process.env.REGISTRATIONS_PER_15_MIN) || 20, name: 'register' });
const resetLimiter = rateLimit({ windowMs: 15 * 60000, max: 10, name: 'password-reset' });
const otpLimiter = rateLimit({ windowMs: 15 * 60000, max: Number(process.env.OTP_REQUESTS_PER_15_MIN) || 15, name: 'otp' });

const isDemoLoginEmail = (v) => typeof v === 'string' && v.length <= 254 && /^[^\s@]+@travex$/.test(v.trim());
const isValidLoginEmail = (v) => isEmail(v) || isDemoLoginEmail(v);
const isValidGoogleClientId = (v) => /^[a-z0-9._-]+\.apps\.googleusercontent\.com$/i.test(String(v || '').trim());

const cookieOpts = (req) => baseCookieOpts(req);

function cleanPhone(value, lang = 'en') {
  if (value === undefined || value === null) return null;
  const phone = String(value).trim();
  if (!phone) return null;
  if (!isPhone(phone)) throw badRequest(msg(lang, 'authExtra.phoneInvalidFormat'));
  return phone;
}

function assertAccountNotBlocked(user, req, res) {
  if (user.status === 'suspended') {
    const lang = user.preferences?.preferredLanguage || effectiveLang(req);
    throw forbidden(
      user.suspendedReason
        ? msg(lang, 'http.accountSuspendedReason', { reason: user.suspendedReason })
        : msg(lang, 'http.accountSuspended'),
    );
  }
  if (isOrganizerBlocked(user)) {
    const blocked = organizerBlockedPayload(user);
    res.status(403).json({
      success: false,
      code: blocked.code,
      message: blocked.message,
      details: { organizerApprovalStatus: blocked.status },
    });
    return false;
  }
  return true;
}

const sign = (user) => jwt.sign(
  { id: user._id || user, tv: user.tokenVersion || 0 },
  process.env.JWT_SECRET,
  { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
);

async function profile(user) {
  const out = {
    _id: user._id,
    name: user.name,
    username: user.username || null,
    email: user.email,
    role: user.role,
    phone: user.phone,
    emailVerified: Boolean(user.emailVerified),
    emailVerifiedAt: user.emailVerifiedAt || null,
    phoneVerified: Boolean(user.phoneVerified),
    phoneVerifiedAt: user.phoneVerifiedAt || null,
    hasGoogleLinked: Boolean(user.googleId),
    createdAt: user.createdAt || null,
    status: user.status || 'active',
    mustChangePassword: Boolean(user.mustChangePassword),
    lastLoginAt: user.lastLoginAt || null,
    lastLoginMethod: user.lastLoginMethod || '',
    preferences: {
      departureCity: user.preferences?.departureCity || '',
      maxBudget: user.preferences?.maxBudget ?? null,
      categories: Array.isArray(user.preferences?.categories) ? user.preferences.categories : [],
      moods: Array.isArray(user.preferences?.moods) ? user.preferences.moods : [],
      preferredLanguage: normalizeLanguage(user.preferences?.preferredLanguage, 'en'),
    },
    isDemo: user.isDemo,
  };
  if (user.role === 'operator') {
    const op = await Operator.findOne({ owner: user._id }).lean();
    out.organizerApprovalStatus = user.organizerApprovalStatus || 'approved';
    out.organizerRejectionReason = user.organizerRejectionReason || '';
    out.operator = op ? { _id: op._id, businessName: op.businessName, slug: op.slug, status: op.status, verified: isVerified(op) } : null;
  }
  return out;
}

async function findUserByPhoneInput(req, rawPhone, selectExtra = '') {
  const trimmed = String(rawPhone || '').trim();
  const digits = normalizePhoneDigits(trimmed);
  if (!digits || digits.length < 8) return null;
  const tenDigit = digits.length === 10
    ? digits
    : (digits.length === 11 && digits.startsWith('0') ? digits.slice(1) : null);
  const candidates = [...new Set([digits, tenDigit, digits.length > 10 ? digits.slice(-10) : null].filter(Boolean))];
  const orClauses = [{ phoneDigits: { $in: candidates } }];
  if (trimmed) orClauses.push({ phone: trimmed });
  if (tenDigit) orClauses.push({ phoneDigits: { $regex: `^\\d{0,4}${tenDigit}$` } });
  const q = User.find({ $or: orClauses });
  if (selectExtra) q.select(selectExtra);
  const matches = await q.limit(2);
  if (matches.length > 1) {
    throw badRequest(reqMsg(req, 'auth.multiplePhoneAccounts'));
  }
  return matches[0] || null;
}

async function generateUniqueUsername(base) {
  const stem = String(base || 'traveler').toLowerCase().replace(/[^a-z0-9._-]/g, '').replace(/^\d+/, '') || 'travexuser';
  const root = stem.slice(0, 22).length >= 3 ? stem.slice(0, 22) : `u_${stem}`.slice(0, 22);
  let candidate = root;
  for (let i = 0; i < 15; i += 1) {
    // eslint-disable-next-line no-await-in-loop -- sequential uniqueness probe
    if (!(await User.exists({ username: candidate }))) return candidate;
    candidate = `${root}${crypto.randomBytes(2).toString('hex')}`.slice(0, 30);
  }
  return `${root}${Date.now().toString(36).slice(-5)}`.slice(0, 30);
}

router.get('/csrf', (req, res) => {
  const csrfToken = ensureCsrfToken(req, res);
  res.json({ success: true, data: { csrfToken } });
});

function isLoopbackIp(ip = '') {
  const clean = String(ip).replace(/^::ffff:/i, '').trim().toLowerCase();
  return clean === '127.0.0.1' || clean === '::1' || clean === 'localhost';
}

function canManageIntegration(req) {
  if (req.user?.role === 'admin') return { allowed: true, reason: 'admin' };
  const envMode = process.env.NODE_ENV || 'development';
  if (envMode === 'development' && isLoopbackIp(req.ip)) {
    return { allowed: true, reason: 'dev_loopback' };
  }
  return { allowed: false, reason: req.user ? 'forbidden' : 'unauthorized' };
}

router.get('/capabilities', optionalAuth, (req, res) => {
  const otpCfg = getOtpConfig();
  const googleClientId = cleanEnv(process.env.GOOGLE_CLIENT_ID) || '';
  const canConfigure = canManageIntegration(req).allowed;
  res.setHeader(
    'Cache-Control',
    req.user ? 'no-store' : 'public, max-age=30, s-maxage=120, stale-while-revalidate=300',
  );
  res.json({
    success: true,
    data: {
      email: {
        ...emailStatus(),
        canConfigure,
      },
      sms: {
        ...smsStatus(),
        canConfigure: false,
      },
      google: {
        configured: Boolean(googleClientId && isValidGoogleClientId(googleClientId)),
        clientId: isValidGoogleClientId(googleClientId) ? googleClientId : '',
        clientIdValid: googleClientId ? isValidGoogleClientId(googleClientId) : true,
        flow: 'gis_id_token',
        redirectUriRequired: false,
        authorizedOriginRequired: true,
      },
      otp: {
        length: otpCfg.length,
        ttlMinutes: otpCfg.ttlMinutes,
        resendCooldownSeconds: otpCfg.resendCooldownSeconds,
      },
      locale: {
        defaultLanguage: getDefaultConfiguredLanguage(),
        supported: SUPPORTED_LANGS,
      },
      realtime: {
        websocket: !process.env.VERCEL && process.env.DISABLE_SOCKET_IO !== 'true',
        sse: true,
      },
      version: getVersionInfo(),
    },
  });
});

function otpMailConfigError(req, messageKey = 'auth.mailNotConfiguredOtp') {
  const status = emailStatus();
  if (!status.configured) {
    return {
      success: false,
      code: 'MAIL_NOT_CONFIGURED',
      needsPermission: true,
      message: reqMsg(req, messageKey),
      ...(status.missingKeys?.length ? { missingVariables: status.missingKeys } : {}),
      ...(status.invalidKeys?.length ? { invalidVariables: status.invalidKeys } : {}),
    };
  }
  return null;
}

function otpSmsConfigError(req, messageKey = 'auth.smsNotConfiguredVerify') {
  const status = smsStatus();
  if (!status.configured) {
    const baseMsg = reqMsg(req, messageKey);
    const detail = status.reason ? ` ${status.reason}` : '';
    return {
      success: false,
      code: 'SMS_NOT_CONFIGURED',
      needsPermission: true,
      message: `${baseMsg}${detail}`,
      ...(status.missingKeys?.length ? { missingVariables: status.missingKeys } : {}),
      ...(status.invalidKeys?.length ? { invalidVariables: status.invalidKeys } : {}),
    };
  }
  return null;
}

router.get('/check-email', otpLimiter, asyncHandler(async (req, res) => {
  const email = String(req.query?.email || '').trim();
  if (!email) throw badRequest(reqMsg(req, 'auth.emailRequired'));
  const check = await verifyEmailDomainMx(email);
  res.json({ success: true, data: { valid: check.ok, message: check.ok ? '' : reqVal(req, check), domain: check.domain || '' } });
}));

async function consumePreVerifiedPhoneToken({ token, email = '', phoneDigits = '', lang = 'en' }) {
  if (!token || typeof token !== 'string') return null;
  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    throw badRequest(msg(lang, 'authExtra.mobileTokenExpired'));
  }
  if (!payload || payload.typ !== 'reg_phone_verified' || !payload.rid || !payload.phoneDigits) {
    throw badRequest(msg(lang, 'authExtra.mobileTokenInvalid'));
  }
  if (phoneDigits && payload.phoneDigits !== phoneDigits) {
    throw badRequest(msg(lang, 'authExtra.mobileMismatch'));
  }
  if (payload.email && email && payload.email !== email.toLowerCase().trim()) {
    throw badRequest(msg(lang, 'authExtra.mobileTokenEmailMismatch'));
  }
  const claimed = await OtpRecord.findOneAndUpdate(
    { _id: payload.rid, purpose: 'register_phone', verifiedAt: { $ne: null }, consumedForRegAt: null },
    { $set: { consumedForRegAt: new Date() } },
    { returnDocument: 'after' }
  );
  if (!claimed) {
    throw badRequest(msg(lang, 'authExtra.mobileTokenUsed'));
  }
  return { phoneDigits: payload.phoneDigits, verifiedAt: claimed.verifiedAt || new Date() };
}

async function finalizePendingRegistration(pending, req) {
  const claimed = await PendingRegistration.findOneAndUpdate(
    { _id: pending._id, consumedAt: null },
    { $set: { consumedAt: new Date() } },
    { returnDocument: 'after' }
  ).select('+passwordHash');
  if (!claimed) {
    throw badRequest(reqMsg(req, 'auth.registrationExpired'));
  }

  if (await User.exists({ email: claimed.email })) {
    throw conflict(reqMsg(req, 'auth.emailExists'));
  }
  if (claimed.username && await User.exists({ username: claimed.username })) {
    throw conflict(reqMsg(req, 'auth.usernameTakenPickAnother'));
  }

  const now = new Date();
  const phoneVerified = Boolean(claimed.phone && claimed.phoneVerified);
  let approvedRequest = null;
  let newUserId = null;

  if (claimed.role === 'operator') {
    const reqDoc = claimed.organizerVerificationRequest
      ? await OrganizerVerificationRequest.findById(claimed.organizerVerificationRequest).select('+approvalTokenHash')
      : null;
    if (
      !reqDoc
      || reqDoc.email !== claimed.email
      || reqDoc.status !== 'approved'
      || reqDoc.approvalTokenUsedAt
      || reqDoc.accountCreatedUser
      || !reqDoc.approvalTokenExpiresAt
      || new Date(reqDoc.approvalTokenExpiresAt) <= now
    ) {
      const deniedErr = Object.assign(new Error('Organizer registration requires active admin verification approval.'), {
        statusCode: 403,
        code: 'ORGANIZER_VERIFICATION_REQUIRED',
      });
      throw deniedErr;
    }
    newUserId = new mongoose.Types.ObjectId();
    approvedRequest = await consumeApprovedRequestAtomic({
      requestId: reqDoc._id,
      tokenHash: claimed.approvalTokenHash || reqDoc.approvalTokenHash || null,
      userId: newUserId,
      actorEmail: claimed.email,
    });
    if (!approvedRequest) {
      throw conflict('Approval token has already been used or expired.');
    }
  }

  const user = new User({
    ...(newUserId ? { _id: newUserId } : {}),
    name: claimed.name,
    username: claimed.username || null,
    email: claimed.email,
    passwordHash: claimed.passwordHash,
    role: claimed.role,
    phone: claimed.phone || null,
    emailVerified: true,
    emailVerifiedAt: claimed.emailVerifiedAt || now,
    phoneVerified,
    phoneVerifiedAt: phoneVerified ? (claimed.phoneVerifiedAt || now) : null,
    ...(claimed.role === 'operator'
      ? {
        organizerApprovalStatus: 'approved',
        organizerVerificationRequest: approvedRequest._id,
      }
      : {}),
    preferences: {
      preferredLanguage: normalizeLanguage(claimed.preferredLanguage, effectiveLang(req)),
    },
  });
  user.$locals.passwordAlreadyHashed = true;
  try {
    await user.save();
  } catch (err) {
    if (approvedRequest && newUserId) {
      await OrganizerVerificationRequest.updateOne(
        { _id: approvedRequest._id, accountCreatedUser: newUserId },
        { $set: { approvalTokenUsedAt: null, accountCreatedUser: null, accountCreatedAt: null } },
      ).catch(() => {});
    }
    throw err;
  }

  dispatchWelcomeEmail(user, { req, method: 'otp' }).catch(() => { });
  recordAudit({
    actor: user,
    action: 'user.register',
    targetType: 'user',
    targetId: user._id,
    summary: `${user.email} verified email${phoneVerified ? ' + mobile' : ''} and registered as ${user.role}`,
    req,
  });

  return profile(user);
}

router.post('/register/request-otp', registerLimiter, otpLimiter, asyncHandler(async (req, res) => {
  const { name, username, email, password, phone, phoneVerificationToken, requirePhoneVerification, approvalToken } = req.body || {};
  const rawRole = String(req.body?.role || '').toLowerCase();
  const role = (rawRole === 'operator' || rawRole === 'organizer') ? 'operator' : 'traveler';
  const preferredLanguage = resolveRequestedLanguage(req);

  const nameCheck = validateName(name);
  if (!nameCheck.ok) throw badRequest(reqVal(req, nameCheck));
  const usernameCheck = validateUsername(username);
  if (!usernameCheck.ok) throw badRequest(reqVal(req, usernameCheck));
  const emailCheck = await verifyEmailDomainMx(email);
  if (!emailCheck.ok) throw badRequest(reqVal(req, emailCheck));
  const cleanEmail = emailCheck.value;
  const passCheck = validatePasswordStrength(password);
  if (!passCheck.ok) throw badRequest(reqVal(req, passCheck));
  const cleanedPhone = cleanPhone(phone, preferredLanguage);

  if (await User.exists({ email: cleanEmail })) {
    throw badRequest(reqMsg(req, 'auth.emailExists'));
  }
  if (usernameCheck.value && await User.exists({ username: usernameCheck.value })) {
    throw badRequest(reqMsg(req, 'auth.usernameTaken'));
  }

  let verifiedOrgMeta = null;
  if (role === 'operator') {
    verifiedOrgMeta = await assertOrganizerRegistrationAllowed({ email: cleanEmail, approvalToken });
  }

  const mailErr = otpMailConfigError(req, 'auth.mailNotConfiguredOtp');
  if (mailErr) return res.status(503).json(mailErr);

  const phoneDigits = cleanedPhone ? normalizePhoneDigits(cleanedPhone) : null;
  let preVerifiedPhone = false;
  let phoneVerifiedAt = null;
  if (cleanedPhone && phoneVerificationToken) {
    const pv = await consumePreVerifiedPhoneToken({ token: phoneVerificationToken, email: cleanEmail, phoneDigits, lang: preferredLanguage });
    preVerifiedPhone = Boolean(pv);
    phoneVerifiedAt = pv?.verifiedAt || new Date();
  }

  const smsReady = !otpSmsConfigError(req);
  const needsPhoneVerification = Boolean(
    cleanedPhone
    && !preVerifiedPhone
    && (requirePhoneVerification === true || (requirePhoneVerification !== false && smsReady))
  );

  const passwordHash = await bcrypt.hash(passCheck.value, 10);
  const cleanName = nameCheck.value;
  const pendingPayload = {
    name: cleanName,
    username: usernameCheck.value,
    passwordHash,
    role,
    approvalTokenHash: verifiedOrgMeta ? verifiedOrgMeta.tokenHash : null,
    organizerVerificationRequest: verifiedOrgMeta ? verifiedOrgMeta.doc._id : null,
    phone: cleanedPhone,
    preferredLanguage,
  };

  await PendingRegistration.findOneAndUpdate(
    { email: cleanEmail },
    {
      $set: {
        ...pendingPayload,
        email: cleanEmail,
        phoneDigits,
        emailVerified: false,
        emailVerifiedAt: null,
        phoneVerificationRequired: needsPhoneVerification,
        phoneVerified: preVerifiedPhone,
        phoneVerifiedAt,
        consumedAt: null,
        expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      },
    },
    { upsert: true, returnDocument: 'after' }
  );

  const { record, otp, ttlMinutes, resendCooldownSeconds } = await issueOtp({
    email: cleanEmail,
    purpose: 'register',
    pendingRegistration: pendingPayload,
  });

  const mail = accountVerificationOtpTemplate({ name: cleanName, otp, ttlMinutes, lang: preferredLanguage });
  const sent = await sendEmail({ to: cleanEmail, ...mail });
  if (!sent.ok) {
    record.consumedAt = new Date();
    await record.save();
    return res.status(502).json({
      success: false,
      code: 'MAIL_SEND_FAILED',
      message: sent.error || reqMsg(req, 'auth.mailSendFailedOtp'),
    });
  }

  recordAudit({ action: 'user.register_otp_sent', targetType: 'user', summary: `Registration email OTP sent to ${cleanEmail}`, req });
  return res.json({
    success: true,
    data: {
      message: reqMsg(req, 'auth.otpSent'),
      email: cleanEmail,
      phone: cleanedPhone || null,
      phoneVerificationRequired: needsPhoneVerification,
      emailVerified: false,
      phoneVerified: preVerifiedPhone,
      smsConfigured: smsReady,
      ttlMinutes,
      resendCooldownSeconds,
    },
  });
}));

router.post('/register/resend-otp', otpLimiter, asyncHandler(async (req, res) => {
  const cleanEmail = String(req.body?.email || '').toLowerCase().trim();
  if (!isEmail(cleanEmail)) throw badRequest(reqMsg(req, 'auth.emailInvalid'));
  const resendMailErr = otpMailConfigError(req, 'auth.mailNotConfiguredOtp');
  if (resendMailErr) return res.status(503).json(resendMailErr);

  const activePending = await PendingRegistration.findOne({
    email: cleanEmail,
    consumedAt: null,
    expiresAt: { $gt: new Date() },
  }).select('+passwordHash').lean();

  const latestOtp = activePending
    ? null
    : await OtpRecord.findOne({ email: cleanEmail, purpose: 'register' }).select('+pendingRegistration').sort({ createdAt: -1 });
  const pendingSnap = activePending
    ? {
      name: activePending.name,
      username: activePending.username,
      passwordHash: activePending.passwordHash,
      role: activePending.role,
      phone: activePending.phone,
      preferredLanguage: activePending.preferredLanguage,
    }
    : (latestOtp?.pendingRegistration?.toObject ? latestOtp.pendingRegistration.toObject() : latestOtp?.pendingRegistration);

  if (!pendingSnap) {
    throw badRequest(reqMsg(req, 'auth.noPendingRegistration'));
  }

  const { record, otp, ttlMinutes, resendCooldownSeconds } = await issueOtp({
    email: cleanEmail,
    purpose: 'register',
    pendingRegistration: pendingSnap,
  });

  const mail = accountVerificationOtpTemplate({
    name: pendingSnap.name,
    otp,
    ttlMinutes,
    lang: pendingSnap.preferredLanguage || effectiveLang(req),
  });
  const sent = await sendEmail({ to: cleanEmail, ...mail });
  if (!sent.ok) {
    record.consumedAt = new Date();
    await record.save();
    return res.status(502).json({
      success: false,
      code: 'MAIL_SEND_FAILED',
      message: sent.error || reqMsg(req, 'auth.mailSendFailedOtp'),
    });
  }

  return res.json({
    success: true,
    data: {
      message: reqMsg(req, 'auth.otpResent'),
      ttlMinutes,
      resendCooldownSeconds,
    },
  });
}));

router.post('/register/verify-otp', otpLimiter, asyncHandler(async (req, res) => {
  const cleanEmail = String(req.body?.email || '').toLowerCase().trim();
  const otp = String(req.body?.otp || '').trim();
  if (!isEmail(cleanEmail)) throw badRequest(reqMsg(req, 'auth.emailInvalid'));

  const record = await verifyOtpCode({ email: cleanEmail, purpose: 'register', otp, consume: true });

  let pendingDoc = await PendingRegistration.findOne({
    email: cleanEmail,
    consumedAt: null,
    expiresAt: { $gt: new Date() },
  }).select('+passwordHash');

  if (!pendingDoc && record.pendingRegistration) {
    const snap = record.pendingRegistration;
    pendingDoc = await PendingRegistration.findOneAndUpdate(
      { email: cleanEmail },
      {
        $set: {
          name: snap.name,
          username: snap.username || null,
          email: cleanEmail,
          passwordHash: snap.passwordHash,
          role: snap.role,
          approvalTokenHash: snap.approvalTokenHash || null,
          organizerVerificationRequest: snap.organizerVerificationRequest || null,
          phone: snap.phone || null,
          phoneDigits: snap.phone ? normalizePhoneDigits(snap.phone) : null,
          preferredLanguage: snap.preferredLanguage || 'en',
          emailVerified: true,
          emailVerifiedAt: new Date(),
          consumedAt: null,
          expiresAt: new Date(Date.now() + 30 * 60 * 1000),
        },
      },
      { upsert: true, returnDocument: 'after' }
    ).select('+passwordHash');
  }

  if (!pendingDoc) throw badRequest(reqMsg(req, 'auth.registrationExpired'));

  pendingDoc.emailVerified = true;
  pendingDoc.emailVerifiedAt = new Date();
  await pendingDoc.save();

  if (pendingDoc.phoneVerificationRequired && pendingDoc.phone && !pendingDoc.phoneVerified) {
    return res.json({
      success: true,
      data: {
        accountCreated: false,
        emailVerified: true,
        phoneVerified: false,
        phoneVerificationRequired: true,
        phone: pendingDoc.phone,
        message: 'Email verified via OTP. Verify your mobile OTP to complete account creation.',
      },
    });
  }

  const userProfile = await finalizePendingRegistration(pendingDoc, req);
  return res.status(201).json({
    success: true,
    data: {
      accountCreated: true,
      message: reqMsg(req, 'auth.emailVerifiedCreated'),
      user: userProfile,
    },
  });
}));

async function sendPhoneOtpCode({ phone, purpose, userId = null, buildBody, dedupeKeyPrefix }) {
  const { record, otp, ttlMinutes, resendCooldownSeconds } = await issueOtp({ phone, purpose, userId });
  const sent = await sendSms({
    to: phone,
    body: buildBody(otp, ttlMinutes),
    dedupeKey: `${dedupeKeyPrefix}:${record._id}`,
  });
  if (!sent.ok) {
    record.consumedAt = new Date();
    await record.save();
  }
  return { ok: sent.ok, sent, record, ttlMinutes, resendCooldownSeconds };
}

async function confirmPhoneOtpCode({ phone, purpose, otp, consume = true }) {
  return verifyOtpCode({ phone, purpose, otp, consume });
}

async function handleRegisterPhoneOtpRequest(req, res) {
  const rawEmail = String(req.body?.email || '').toLowerCase().trim();
  const cleanEmail = rawEmail && isEmail(rawEmail) ? rawEmail : '';
  const cleanedPhone = cleanPhone(req.body?.phone, effectiveLang(req));
  if (!cleanedPhone) throw badRequest(reqMsg(req, 'auth.phoneRequiredForSms'));

  const normalizedPhone = normalizePhoneToE164(cleanedPhone);
  if (!normalizedPhone) {
    throw badRequest(reqMsg(req, 'authExtra.enterMobileCountryCode'));
  }

  if (cleanEmail && await User.exists({ email: cleanEmail })) {
    throw badRequest(reqMsg(req, 'auth.emailExists'));
  }

  const smsErr = otpSmsConfigError(req, 'auth.smsNotConfiguredVerify');
  if (smsErr) return res.status(503).json(smsErr);

  if (cleanEmail) {
    const activePending = await PendingRegistration.findOne({
      email: cleanEmail,
      consumedAt: null,
      expiresAt: { $gt: new Date() },
    });
    if (activePending) {
      activePending.phone = cleanedPhone;
      activePending.phoneDigits = normalizePhoneDigits(cleanedPhone);
      activePending.phoneVerified = false;
      activePending.phoneVerifiedAt = null;
      activePending.phoneVerificationRequired = true;
      await activePending.save();
    }
  }

  const lang = effectiveLang(req);
  const delivery = await sendPhoneOtpCode({
    phone: normalizedPhone,
    purpose: 'register_phone',
    buildBody: (otp, ttlMinutes) => msg(lang, 'authExtra.regPhoneOtpSmsBody', { otp, ttlMinutes }),
    dedupeKeyPrefix: 'reg-phone',
  });

  if (!delivery.ok) {
    return res.status(delivery.sent.rateLimited ? 429 : 502).json({
      success: false,
      code: delivery.sent.rateLimited ? 'SMS_RATE_LIMITED' : 'SMS_SEND_FAILED',
      message: delivery.sent.error || reqMsg(req, 'auth.smsSendFailed'),
    });
  }
  const { ttlMinutes, resendCooldownSeconds } = delivery;

  recordAudit({
    action: 'user.register_phone_otp_sent',
    targetType: 'user',
    summary: `Registration SMS OTP sent for ${cleanEmail || normalizedPhone}`,
    req,
  });

  return res.json({
    success: true,
    data: {
      message: reqMsg(req, 'authExtra.mobileVerifyOtpSent'),
      phone: cleanedPhone,
      ttlMinutes,
      resendCooldownSeconds,
    },
  });
}

router.post('/register/phone/request-otp', registerLimiter, otpLimiter, asyncHandler(handleRegisterPhoneOtpRequest));
router.post('/register/phone/resend-otp', otpLimiter, asyncHandler(handleRegisterPhoneOtpRequest));

router.post('/register/phone/verify-otp', otpLimiter, asyncHandler(async (req, res) => {
  const rawEmail = String(req.body?.email || '').toLowerCase().trim();
  const cleanEmail = rawEmail && isEmail(rawEmail) ? rawEmail : '';
  const cleanedPhone = cleanPhone(req.body?.phone, effectiveLang(req));
  const otp = String(req.body?.otp || '').trim();
  if (!cleanedPhone || !otp) {
    throw badRequest(reqMsg(req, 'authExtra.mobileOtpRequired'));
  }

  const normalizedPhone = normalizePhoneToE164(cleanedPhone);
  if (!normalizedPhone) {
    throw badRequest(reqMsg(req, 'authExtra.enterMobileCountryCodeShort'));
  }

  const otpRecord = await confirmPhoneOtpCode({ phone: normalizedPhone, purpose: 'register_phone', otp, consume: true });
  const phoneDigits = normalizePhoneDigits(cleanedPhone);

  if (cleanEmail) {
    const pendingDoc = await PendingRegistration.findOne({
      email: cleanEmail,
      consumedAt: null,
      expiresAt: { $gt: new Date() },
    }).select('+passwordHash');
    if (pendingDoc) {
      pendingDoc.phone = cleanedPhone;
      pendingDoc.phoneDigits = phoneDigits;
      pendingDoc.phoneVerified = true;
      pendingDoc.phoneVerifiedAt = new Date();
      pendingDoc.phoneVerificationRequired = true;
      await pendingDoc.save();

      if (pendingDoc.emailVerified) {
        otpRecord.consumedForRegAt = new Date();
        await otpRecord.save();
        const userProfile = await finalizePendingRegistration(pendingDoc, req);
        return res.status(201).json({
          success: true,
          data: {
            accountCreated: true,
            emailVerified: true,
            phoneVerified: true,
            message: reqMsg(req, 'auth.emailVerifiedCreated'),
            user: userProfile,
          },
        });
      }

      return res.json({
        success: true,
        data: {
          accountCreated: false,
          emailVerified: false,
          phoneVerified: true,
          phone: cleanedPhone,
          message: 'Mobile OTP verified. Enter your email OTP to finish creating your account.',
        },
      });
    }
  }

  const phoneVerificationToken = jwt.sign(
    {
      typ: 'reg_phone_verified',
      rid: String(otpRecord._id),
      email: cleanEmail,
      phoneDigits,
    },
    process.env.JWT_SECRET,
    { expiresIn: '30m' }
  );

  return res.json({
    success: true,
    data: {
      accountCreated: false,
      phoneVerified: true,
      phone: cleanedPhone,
      phoneVerificationToken,
      message: 'Mobile number verified via SMS OTP.',
    },
  });
}));

router.post('/register/phone/clear', otpLimiter, asyncHandler(async (req, res) => {
  const cleanEmail = String(req.body?.email || '').toLowerCase().trim();
  if (!isEmail(cleanEmail)) throw badRequest(reqMsg(req, 'auth.emailInvalid'));
  const pendingDoc = await PendingRegistration.findOne({
    email: cleanEmail,
    consumedAt: null,
    expiresAt: { $gt: new Date() },
  }).select('+passwordHash');
  if (!pendingDoc) throw badRequest(reqMsg(req, 'auth.noPendingRegistration'));

  pendingDoc.phone = null;
  pendingDoc.phoneDigits = null;
  pendingDoc.phoneVerified = false;
  pendingDoc.phoneVerifiedAt = null;
  pendingDoc.phoneVerificationRequired = false;
  await pendingDoc.save();

  if (pendingDoc.emailVerified) {
    const userProfile = await finalizePendingRegistration(pendingDoc, req);
    return res.status(201).json({
      success: true,
      data: {
        accountCreated: true,
        emailVerified: true,
        phoneVerified: false,
        message: reqMsg(req, 'auth.emailVerifiedCreated'),
        user: userProfile,
      },
    });
  }

  return res.json({
    success: true,
    data: {
      accountCreated: false,
      phoneVerificationRequired: false,
      message: 'Optional mobile verification removed. Complete email OTP verification to create your account.',
    },
  });
}));

router.post('/register', registerLimiter, asyncHandler(async (req, res) => {
  const { name, username, email, password, phone, approvalToken } = req.body || {};
  const rawRole = String(req.body?.role || '').toLowerCase();
  const role = (rawRole === 'operator' || rawRole === 'organizer') ? 'operator' : 'traveler';
  const preferredLanguage = resolveRequestedLanguage(req);

  const nameCheck = validateName(name);
  if (!nameCheck.ok) throw badRequest(reqVal(req, nameCheck));
  const usernameCheck = validateUsername(username);
  if (!usernameCheck.ok) throw badRequest(reqVal(req, usernameCheck));
  const emailCheck = await verifyEmailDomainMx(email);
  if (!emailCheck.ok) throw badRequest(reqVal(req, emailCheck));
  const passCheck = validatePasswordStrength(password);
  if (!passCheck.ok) throw badRequest(reqVal(req, passCheck));
  const cleanedPhone = cleanPhone(phone, resolveRequestedLanguage(req));

  if (await User.exists({ email: emailCheck.value })) throw badRequest(reqMsg(req, 'auth.emailExists'));
  if (usernameCheck.value && await User.exists({ username: usernameCheck.value })) {
    throw badRequest(reqMsg(req, 'auth.usernameTaken'));
  }

  let verifiedOrgMeta = null;
  let claimedOrgRequest = null;
  let newUserId = null;
  if (role === 'operator') {
    verifiedOrgMeta = await assertOrganizerRegistrationAllowed({ email: emailCheck.value, approvalToken });
    newUserId = new mongoose.Types.ObjectId();
    claimedOrgRequest = await consumeApprovedRequestAtomic({
      requestId: verifiedOrgMeta.doc._id,
      tokenHash: verifiedOrgMeta.tokenHash,
      userId: newUserId,
      actorEmail: emailCheck.value,
    });
    if (!claimedOrgRequest) {
      throw conflict('Approval token has already been used or expired.');
    }
  }

  let user;
  try {
    user = await User.create({
      ...(newUserId ? { _id: newUserId } : {}),
      name: nameCheck.value,
      username: usernameCheck.value,
      email: emailCheck.value,
      passwordHash: passCheck.value,
      role,
      phone: cleanedPhone,
      emailVerified: Boolean(claimedOrgRequest),
      emailVerifiedAt: claimedOrgRequest ? new Date() : null,
      ...(claimedOrgRequest
        ? {
          organizerApprovalStatus: 'approved',
          organizerVerificationRequest: claimedOrgRequest._id,
        }
        : {}),
      preferences: {
        preferredLanguage,
      },
    });
  } catch (err) {
    if (claimedOrgRequest && newUserId) {
      await OrganizerVerificationRequest.updateOne(
        { _id: claimedOrgRequest._id, accountCreatedUser: newUserId },
        { $set: { approvalTokenUsedAt: null, accountCreatedUser: null, accountCreatedAt: null } },
      ).catch(() => {});
    }
    throw err;
  }
  res.cookie('token', sign(user), cookieOpts(req));
  ensureCsrfToken(req, res, { rotate: true });
  dispatchWelcomeEmail(user, { req, method: 'password' }).catch(() => { });
  recordAudit({ actor: user, action: 'user.register', targetType: 'user', targetId: user._id, summary: `${user.email} registered as ${role}`, req });
  res.status(201).json({ success: true, data: await profile(user) });
}));

router.post('/login', loginLimiter, asyncHandler(async (req, res) => {
  const rawIdentifier = String(req.body?.identifier || req.body?.email || '').trim();
  const { password } = req.body || {};
  if (!rawIdentifier || !password) throw badRequest(reqMsg(req, 'auth.loginFieldsRequired'));

  let user = null;
  let lookupLabel = rawIdentifier.toLowerCase();

  if (rawIdentifier.includes('@')) {
    const cleanEmail = rawIdentifier.toLowerCase();
    if (!isValidLoginEmail(cleanEmail)) throw badRequest(reqMsg(req, 'auth.emailInvalid'));
    lookupLabel = cleanEmail;
    user = await User.findOne({ email: cleanEmail }).select('+passwordHash');
  } else {
    const digits = normalizePhoneDigits(rawIdentifier);
    const looksLikePhone = isPhone(rawIdentifier) || (/^[\d+\s()-]+$/.test(rawIdentifier) && digits.length >= 8);
    if (looksLikePhone) {
      user = await findUserByPhoneInput(req, rawIdentifier, '+passwordHash');
    } else {
      const uname = validateUsername(rawIdentifier);
      if (!uname.ok || !uname.value) {
        throw badRequest(reqMsg(req, 'auth.invalidLoginIdentifier'));
      }
      lookupLabel = uname.value;
      user = await User.findOne({ username: uname.value }).select('+passwordHash');
    }
  }

  if (!user || !(await user.comparePassword(String(password)))) {
    recordAudit({ action: 'user.login_failed', targetType: 'user', summary: `Failed login attempt for ${lookupLabel}`, req });
    return res.status(401).json({ success: false, message: reqMsg(req, 'auth.incorrectCredentials') });
  }
  if (!assertAccountNotBlocked(user, req, res)) return null;
  res.cookie('token', sign(user), cookieOpts(req));
  ensureCsrfToken(req, res, { rotate: true });
  notifyOnLogin(user, { method: 'password', identifier: lookupLabel, req });
  res.setHeader('Content-Language', getBcp47(user.preferences?.preferredLanguage || effectiveLang(req)));
  return res.json({ success: true, data: await profile(user) });
}));

router.post('/google', loginLimiter, asyncHandler(async (req, res) => {
  const clientId = cleanEnv(process.env.GOOGLE_CLIENT_ID);
  if (!clientId) {
    return res.status(503).json({
      success: false,
      code: 'GOOGLE_NOT_CONFIGURED',
      message: reqMsg(req, 'auth.googleNotConfigured'),
    });
  }
  if (!isValidGoogleClientId(clientId)) {
    return res.status(503).json({
      success: false,
      code: 'GOOGLE_INVALID_CLIENT_ID',
      message: reqMsg(req, 'auth.googleInvalidClient'),
    });
  }
  const credential = String(req.body?.credential || '').trim();
  const accessToken = String(req.body?.accessToken || '').trim();
  if (!credential && !accessToken) throw badRequest(reqMsg(req, 'auth.googleTokenRequired'));

  let info;
  try {
    if (credential) {
      const verifyRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`, {
        signal: AbortSignal.timeout(8000),
      });
      info = await verifyRes.json().catch(() => ({}));
      const expSec = Number(info.exp);
      const validIssuer = info.iss === 'https://accounts.google.com' || info.iss === 'accounts.google.com';
      const validExp = Number.isFinite(expSec) && expSec * 1000 > Date.now();
      const validAzp = !info.azp || info.azp === clientId;
      if (
        !verifyRes.ok
        || !validIssuer
        || !validExp
        || info.aud !== clientId
        || !validAzp
        || String(info.email_verified) !== 'true'
        || !info.email
        || !info.sub
      ) {
        return res.status(401).json({
          success: false,
          code: 'GOOGLE_TOKEN_INVALID',
          message: reqMsg(req, 'auth.googleTokenInvalid'),
        });
      }
    } else {
      const [tokenInfoRes, userInfoRes] = await Promise.all([
        fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}`, {
          signal: AbortSignal.timeout(8000),
        }),
        fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(8000),
        }),
      ]);
      const tokenInfo = await tokenInfoRes.json().catch(() => ({}));
      const userInfo = await userInfoRes.json().catch(() => ({}));
      const expiresIn = Number(tokenInfo.expires_in);
      const tokenAud = String(tokenInfo.aud || tokenInfo.azp || '');
      const validAccessAudience = tokenAud === clientId;
      const validAccessExpiry = Number.isFinite(expiresIn) && expiresIn > 0;
      if (
        !tokenInfoRes.ok
        || !userInfoRes.ok
        || !validAccessAudience
        || !validAccessExpiry
        || String(userInfo.email_verified) !== 'true'
        || !userInfo.email
        || !userInfo.sub
      ) {
        return res.status(401).json({
          success: false,
          code: 'GOOGLE_TOKEN_INVALID',
          message: reqMsg(req, 'auth.googleTokenInvalid'),
        });
      }
      info = userInfo;
    }
  } catch {
    return res.status(502).json({ success: false, message: reqMsg(req, 'auth.googleVerifyFailed') });
  }

  const email = String(info.email).toLowerCase().trim();
  let user = await User.findOne({ email });
  const isNewUser = !user;
  if (!user) {
    const rawRole = String(req.body?.role || '').toLowerCase();
    const role = (rawRole === 'operator' || rawRole === 'organizer') ? 'operator' : 'traveler';
    let verifiedOrgMeta = null;
    let claimedOrgRequest = null;
    let newUserId = null;

    if (role === 'operator') {
      verifiedOrgMeta = await assertOrganizerRegistrationAllowed({
        email,
        approvalToken: req.body?.approvalToken,
        viaGoogle: true,
      });
      newUserId = new mongoose.Types.ObjectId();
      claimedOrgRequest = await consumeApprovedRequestAtomic({
        requestId: verifiedOrgMeta.doc._id,
        tokenHash: verifiedOrgMeta.tokenHash || null,
        userId: newUserId,
        actorEmail: email,
      });
      if (!claimedOrgRequest) {
        throw conflict('Approval token has already been used or expired.');
      }
    }

    const rawName = String(verifiedOrgMeta?.doc?.fullName || info.name || email.split('@')[0] || 'Traveller').trim();
    const nameCheck = validateName(rawName);
    const cleanName = nameCheck.ok ? nameCheck.value : 'TraveX Traveller';
    const username = await generateUniqueUsername(email.split('@')[0]);
    const preferredLanguage = resolveRequestedLanguage(req);
    try {
      user = await User.create({
        ...(newUserId ? { _id: newUserId } : {}),
        name: cleanName,
        username,
        email,
        passwordHash: crypto.randomBytes(24).toString('hex'),
        role,
        phone: claimedOrgRequest?.phone || null,
        googleId: String(info.sub || ''),
        emailVerified: true,
        emailVerifiedAt: new Date(),
        ...(claimedOrgRequest
          ? {
            organizerApprovalStatus: 'approved',
            organizerVerificationRequest: claimedOrgRequest._id,
          }
          : {}),
        preferences: {
          preferredLanguage,
        },
      });
    } catch (err) {
      if (claimedOrgRequest && newUserId) {
        await OrganizerVerificationRequest.updateOne(
          { _id: claimedOrgRequest._id, accountCreatedUser: newUserId },
          { $set: { approvalTokenUsedAt: null, accountCreatedUser: null, accountCreatedAt: null } },
        ).catch(() => {});
      }
      throw err;
    }
  } else {
    let dirty = false;
    if (!user.googleId && info.sub) { user.googleId = String(info.sub); dirty = true; }
    if (!user.emailVerified) { user.emailVerified = true; user.emailVerifiedAt = new Date(); dirty = true; }
    if (dirty) await user.save();
  }

  if (!assertAccountNotBlocked(user, req, res)) return null;

  res.cookie('token', sign(user), cookieOpts(req));
  ensureCsrfToken(req, res, { rotate: true });
  if (isNewUser) {
    dispatchWelcomeEmail(user, { req, method: 'google' }).catch(() => { });
  }
  notifyOnLogin(user, { method: 'Google', identifier: user.email, req });
  res.setHeader('Content-Language', getBcp47(user.preferences?.preferredLanguage || effectiveLang(req)));
  return res.json({ success: true, data: await profile(user) });
}));

router.post('/logout', (req, res) => {
  res.clearCookie('token', { ...cookieOpts(req), maxAge: undefined });
  ensureCsrfToken(req, res, { rotate: true });
  res.json({ success: true, data: null });
});

router.post('/logout-all', verifyToken, asyncHandler(async (req, res) => {
  const user = await User.findByIdAndUpdate(
    req.user._id,
    { $inc: { tokenVersion: 1 } },
    { returnDocument: 'after' }
  );
  res.clearCookie('token', { ...cookieOpts(req), maxAge: undefined });
  ensureCsrfToken(req, res, { rotate: true });
  if (user) {
    recordAudit({ actor: user, action: 'user.logout_all', targetType: 'user', targetId: user._id, summary: 'User signed out of all devices', req });
  }
  res.json({ success: true, data: { loggedOutAll: true } });
}));

router.post('/integrations/sms/grant', optionalAuth, asyncHandler(async (req, _res) => {
  throw forbidden(reqMsg(req, 'authExtra.smsEnvOnly'));
}));

function enforceIntegrationAdminAccess(req, res, actionLabel = 'Brevo email verification') {
  const perm = canManageIntegration(req);
  if (perm.allowed) return true;
  if (!req.user) {
    res.status(401).json({ success: false, message: reqMsg(req, 'authExtra.adminSignInRequiredAction', { action: actionLabel }) });
    return false;
  }
  throw forbidden(reqMsg(req, 'authExtra.adminOnlyAction', { action: actionLabel }));
}

router.post('/integrations/email/grant', optionalAuth, asyncHandler(async (req, _res) => {
  throw forbidden(reqMsg(req, 'authExtra.emailEnvOnly'));
}));

router.post('/integrations/email/verify', optionalAuth, asyncHandler(async (req, res) => {
  if (!enforceIntegrationAdminAccess(req, res, 'Brevo email verification')) return null;
  const result = await verifyEmailTransport();
  if (!result.ok) {
    const status = result.provider === 'unconfigured' ? 503 : 502;
    return res.status(status).json({
      success: false,
      code: result.provider === 'unconfigured' ? 'MAIL_NOT_CONFIGURED' : 'BREVO_VERIFY_FAILED',
      message: result.error || reqMsg(req, 'authExtra.emailVerifyFailed'),
      ...(result.senderVerified === false ? { senderVerified: false } : {}),
    });
  }
  return res.json({
    success: true,
    data: {
      ...result,
      verifiedAt: new Date().toISOString(),
      message: `Brevo email API verified (${result.fromAddress || result.host || 'api.brevo.com'}).`,
    },
  });
}));

router.post('/integrations/email/test', optionalAuth, asyncHandler(async (req, res) => {
  if (!enforceIntegrationAdminAccess(req, res, 'Brevo email delivery tests')) return null;
  const target = String(req.body?.to || req.user?.email || '').trim();
  const result = await sendTestEmail({ to: target });
  if (!result.ok) {
    const status = result.code === 'INVALID_RECIPIENT' ? 400 : (result.code === 'MAIL_NOT_CONFIGURED' ? 503 : 502);
    return res.status(status).json({
      success: false,
      code: result.code || 'MAIL_SEND_FAILED',
      message: result.error || 'Test email delivery failed.',
    });
  }
  recordAudit({
    actor: req.user || undefined,
    action: 'system.brevo_test_email_sent',
    targetType: 'system',
    summary: `Brevo test email sent to ${result.to}`,
    req,
  });
  return res.json({
    success: true,
    data: {
      ok: true,
      status: result.status,
      provider: 'brevo',
      messageId: result.messageId,
      to: result.to,
      host: result.host,
      fromAddress: result.fromAddress,
      message: `Brevo test email accepted for ${result.to}.`,
    },
  });
}));

router.post('/integrations/sms/verify', optionalAuth, asyncHandler(async (req, res) => {
  if (!enforceIntegrationAdminAccess(req, res, 'Brevo SMS verification')) return null;
  const { verifySmsTransport } = require('../services/brevo');
  const result = await verifySmsTransport();
  if (!result.ok) {
    const status = !result.configured || !result.enabled ? 503 : 502;
    return res.status(status).json({
      success: false,
      code: 'SMS_NOT_CONFIGURED',
      message: result.error || reqMsg(req, 'auth.smsNotConfiguredVerify'),
    });
  }
  return res.json({
    success: true,
    data: {
      ...result,
      verifiedAt: new Date().toISOString(),
      message: `Brevo Transactional SMS verified (sender: ${result.sender}).`,
    },
  });
}));

router.post('/login/phone/request-otp', otpLimiter, asyncHandler(async (req, res) => {
  const rawPhone = cleanPhone(req.body?.phone, effectiveLang(req));
  if (!rawPhone) throw badRequest(reqMsg(req, 'auth.phoneRequiredForSms'));

  const smsErr = otpSmsConfigError(req, 'auth.smsNotConfiguredVerify');
  if (smsErr) return res.status(503).json(smsErr);

  const user = await findUserByPhoneInput(req, rawPhone);
  const meta = {};

  if (user && user.status !== 'suspended' && user.phone) {
    const delivery = await sendPhoneOtpCode({
      phone: user.phone,
      purpose: 'phone_login',
      userId: user._id,
      buildBody: (otp, ttlMinutes) => `TraveX: Your mobile sign-in code is ${otp}. Valid for ${ttlMinutes} minute${ttlMinutes === 1 ? '' : 's'}. Do not share this code.`,
      dedupeKeyPrefix: `phone-login:${user._id}`,
    });
    if (!delivery.ok) {
      return res.status(delivery.sent.rateLimited ? 429 : 502).json({
        success: false,
        code: delivery.sent.rateLimited ? 'SMS_RATE_LIMITED' : 'SMS_SEND_FAILED',
        message: delivery.sent.error || reqMsg(req, 'auth.smsSendFailed'),
      });
    }
    meta.ttlMinutes = delivery.ttlMinutes;
    meta.resendCooldownSeconds = delivery.resendCooldownSeconds;
    recordAudit({ actor: user, action: 'user.phone_login_otp_sent', targetType: 'user', targetId: user._id, summary: `Mobile login OTP sent for ${user.email}`, req });
  }

  return res.json({
    success: true,
    data: {
      message: 'If an account is linked to this phone number, a sign-in OTP has been sent via SMS.',
      ...meta,
    },
  });
}));

router.post('/login/phone/verify-otp', loginLimiter, otpLimiter, asyncHandler(async (req, res) => {
  const rawPhone = cleanPhone(req.body?.phone, effectiveLang(req));
  const otp = String(req.body?.otp || '').trim();
  if (!rawPhone || !otp) throw badRequest(reqMsg(req, 'authExtra.phoneOtpRequired'));

  const user = await findUserByPhoneInput(req, rawPhone);
  if (!user || !user.phone) {
    return res.status(401).json({ success: false, message: reqMsg(req, 'authExtra.phoneAccountOrOtpNotFound') });
  }
  if (!assertAccountNotBlocked(user, req, res)) return null;

  await confirmPhoneOtpCode({ phone: user.phone, purpose: 'phone_login', otp, consume: true });
  if (!user.phoneVerified) {
    user.phoneVerified = true;
    user.phoneVerifiedAt = new Date();
    await user.save();
  }

  res.cookie('token', sign(user), cookieOpts(req));
  ensureCsrfToken(req, res, { rotate: true });
  notifyOnLogin(user, { method: 'phone_otp', identifier: user.phone, req });
  recordAudit({ actor: user, action: 'user.phone_login', targetType: 'user', targetId: user._id, summary: `${user.email} signed in with mobile OTP`, req });
  res.setHeader('Content-Language', getBcp47(user.preferences?.preferredLanguage || effectiveLang(req)));
  return res.json({ success: true, data: await profile(user) });
}));

router.post('/login/email/request-otp', otpLimiter, asyncHandler(async (req, res) => {
  const cleanEmail = String(req.body?.email || '').toLowerCase().trim();
  if (!isValidLoginEmail(cleanEmail)) throw badRequest(reqMsg(req, 'auth.emailInvalid'));

  const mailErr = otpMailConfigError(req, 'auth.mailNotConfiguredOtp');
  if (mailErr) return res.status(503).json(mailErr);

  const meta = {};
  const user = await User.findOne({ email: cleanEmail });
  if (user && user.status !== 'suspended') {
    const { record, otp, ttlMinutes, resendCooldownSeconds } = await issueOtp({
      email: user.email,
      purpose: 'email_login',
      userId: user._id,
    });
    const mail = loginOtpTemplate({
      name: user.name,
      otp,
      ttlMinutes,
      lang: user.preferences?.preferredLanguage || effectiveLang(req),
    });
    const sent = await sendEmail({ to: user.email, ...mail, dedupeKey: `email-login:${user._id}:${record._id}` });
    if (!sent.ok) {
      record.consumedAt = new Date();
      await record.save();
      return res.status(502).json({
        success: false,
        code: 'MAIL_SEND_FAILED',
        message: sent.error || reqMsg(req, 'auth.mailSendFailedOtp'),
      });
    }
    meta.ttlMinutes = ttlMinutes;
    meta.resendCooldownSeconds = resendCooldownSeconds;
    recordAudit({ actor: user, action: 'user.email_login_otp_sent', targetType: 'user', targetId: user._id, summary: `Email login OTP sent for ${user.email}`, req });
  }

  return res.json({
    success: true,
    data: {
      message: reqMsg(req, 'authExtra.emailLoginOtpSentGeneric'),
      ...meta,
    },
  });
}));

router.post('/login/email/verify-otp', loginLimiter, otpLimiter, asyncHandler(async (req, res) => {
  const cleanEmail = String(req.body?.email || '').toLowerCase().trim();
  const otp = String(req.body?.otp || '').trim();
  if (!isValidLoginEmail(cleanEmail) || !otp) {
    throw badRequest(reqMsg(req, 'authExtra.emailOtpRequired'));
  }

  const user = await User.findOne({ email: cleanEmail });
  if (!user) {
    return res.status(401).json({ success: false, message: reqMsg(req, 'authExtra.emailAccountOrOtpNotFound') });
  }
  if (!assertAccountNotBlocked(user, req, res)) return null;

  await verifyOtpCode({ email: user.email, purpose: 'email_login', otp, consume: true });
  if (!user.emailVerified) {
    user.emailVerified = true;
    user.emailVerifiedAt = new Date();
    await user.save();
  }

  res.cookie('token', sign(user), cookieOpts(req));
  ensureCsrfToken(req, res, { rotate: true });
  notifyOnLogin(user, { method: 'email_otp', identifier: user.email, req });
  recordAudit({ actor: user, action: 'user.email_login', targetType: 'user', targetId: user._id, summary: `${user.email} signed in with email OTP`, req });
  res.setHeader('Content-Language', getBcp47(user.preferences?.preferredLanguage || effectiveLang(req)));
  return res.json({ success: true, data: await profile(user) });
}));

router.post('/verify-email/request-otp', verifyToken, otpLimiter, asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id);
  if (!user) throw badRequest(reqMsg(req, 'auth.accountNotFound'));
  if (user.emailVerified) {
    return res.json({ success: true, data: { alreadyVerified: true, message: reqMsg(req, 'auth.emailAlreadyVerified') } });
  }
  const verifyMailErr = otpMailConfigError(req, 'auth.mailNotConfiguredOtp');
  if (verifyMailErr) return res.status(503).json(verifyMailErr);
  const { record, otp, ttlMinutes, resendCooldownSeconds } = await issueOtp({
    email: user.email,
    purpose: 'verify_email',
    userId: user._id,
  });
  const mail = accountVerificationOtpTemplate({
    name: user.name,
    otp,
    ttlMinutes,
    lang: user.preferences?.preferredLanguage || effectiveLang(req),
  });
  const sent = await sendEmail({ to: user.email, ...mail });
  if (!sent.ok) {
    record.consumedAt = new Date();
    await record.save();
    return res.status(502).json({
      success: false,
      code: 'MAIL_SEND_FAILED',
      message: sent.error || reqMsg(req, 'auth.mailSendFailedOtp'),
    });
  }
  return res.json({
    success: true,
    data: {
      message: reqMsg(req, 'auth.otpSent'),
      email: user.email,
      ttlMinutes,
      resendCooldownSeconds,
    },
  });
}));

router.post('/verify-email/confirm', verifyToken, otpLimiter, asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id);
  if (!user) throw badRequest(reqMsg(req, 'auth.accountNotFound'));
  if (user.emailVerified) {
    return res.json({ success: true, data: await profile(user) });
  }
  const otp = String(req.body?.otp || '').trim();
  await verifyOtpCode({ email: user.email, purpose: 'verify_email', otp, consume: true });
  user.emailVerified = true;
  user.emailVerifiedAt = new Date();
  await user.save();
  recordAudit({ actor: user, action: 'user.email_verified', targetType: 'user', targetId: user._id, summary: `${user.email} verified email`, req });
  return res.json({ success: true, data: await profile(user) });
}));

router.get('/me', optionalAuth, asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  ensureCsrfToken(req, res);
  res.json({ success: true, data: req.user ? await profile(req.user) : null });
}));

router.put('/me', verifyToken, asyncHandler(async (req, res) => {
  const { name, username, phone, preferences } = req.body || {};
  const cleanedPhone = phone === undefined ? undefined : cleanPhone(phone, effectiveLang(req));
  const user = await User.findById(req.user._id);
  if (name !== undefined) {
    const nameCheck = validateName(name);
    if (!nameCheck.ok) throw badRequest(reqVal(req, nameCheck));
    user.name = nameCheck.value;
  }
  if (username !== undefined) {
    if (username === null || String(username).trim() === '') {
      user.username = undefined;
    } else {
      const uname = validateUsername(username);
      if (!uname.ok) throw badRequest(reqVal(req, uname));
      const taken = await User.exists({ username: uname.value, _id: { $ne: user._id } });
      if (taken) throw conflict(reqMsg(req, 'auth.usernameTaken'));
      user.username = uname.value;
    }
  }
  if (cleanedPhone !== undefined) {
    if (cleanedPhone !== user.phone) {
      user.phoneVerified = false;
      user.phoneVerifiedAt = null;
    }
    user.phone = cleanedPhone;
  }
  if (preferences && typeof preferences === 'object') {
    const next = { ...(user.preferences?.toObject?.() || user.preferences || {}) };
    if (preferences.departureCity !== undefined) next.departureCity = String(preferences.departureCity || '').trim().slice(0, 60);
    if (preferences.maxBudget !== undefined) {
      const b = preferences.maxBudget === '' || preferences.maxBudget === null ? null : Number(preferences.maxBudget);
      if (b !== null && (!Number.isFinite(b) || b < 0 || b > 5000000)) {
        throw badRequest(b > 5000000 ? 'Maximum budget cannot exceed ₹50,00,000' : reqMsg(req, 'auth.budgetPositive'));
      }
      next.maxBudget = b;
    }
    if (Array.isArray(preferences.categories)) {
      next.categories = [...new Set(preferences.categories.map((c) => String(c).trim()).filter(Boolean))].slice(0, 10);
    }
    if (Array.isArray(preferences.moods)) {
      next.moods = [...new Set(preferences.moods.map((m) => String(m).trim()).filter(Boolean))].slice(0, 10);
    }
    if (preferences.preferredLanguage !== undefined) {
      const rawLang = String(preferences.preferredLanguage || '').trim();
      if (rawLang && !isSupportedLanguage(rawLang)) {
        throw badRequest(reqMsg(req, 'auth.preferredLanguageInvalid'));
      }
      next.preferredLanguage = normalizeLanguage(rawLang, 'en');
    }
    user.preferences = next;
  }
  await user.save();
  res.setHeader('Content-Language', getBcp47(user.preferences?.preferredLanguage || effectiveLang(req)));
  res.json({ success: true, data: await profile(user) });
}));

router.post('/change-password', verifyToken, resetLimiter, asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword) throw badRequest(reqMsg(req, 'auth.currentNewPasswordRequired'));
  const passCheck = validatePasswordStrength(newPassword);
  if (!passCheck.ok) throw badRequest(reqVal(req, passCheck));
  const user = await User.findById(req.user._id).select('+passwordHash');
  if (!user || !(await user.comparePassword(String(currentPassword)))) {
    throw badRequest(reqMsg(req, 'auth.currentPasswordIncorrect'));
  }
  user.passwordHash = passCheck.value;
  user.mustChangePassword = false;
  user.tokenVersion = (user.tokenVersion || 0) + 1;
  await user.save();
  res.cookie('token', sign(user), cookieOpts(req));
  ensureCsrfToken(req, res, { rotate: true });
  if (emailStatus().configured && user.email) {
    const lang = user.preferences?.preferredLanguage || effectiveLang(req);
    const conf = accountNotificationTemplate({
      name: user.name,
      title: reqMsg(req, 'authExtra.passwordChangedEmailTitle'),
      bodyText: reqMsg(req, 'authExtra.passwordChangedEmailBody'),
      lang,
    });
    sendEmail({ to: user.email, ...conf }).catch(() => { });
  }
  recordAudit({ actor: user, action: 'user.password_changed', targetType: 'user', targetId: user._id, summary: 'User changed password', req });
  res.json({ success: true, data: await profile(user) });
}));

router.post('/verify-phone/request-otp', verifyToken, otpLimiter, asyncHandler(async (req, res) => {
  const smsErr = otpSmsConfigError(req, 'auth.smsNotConfiguredVerify');
  if (smsErr) return res.status(503).json(smsErr);
  const user = await User.findById(req.user._id);
  if (!user) throw badRequest(reqMsg(req, 'auth.accountNotFound'));
  const nextPhone = req.body?.phone !== undefined ? cleanPhone(req.body.phone, effectiveLang(req)) : user.phone;
  if (!nextPhone) throw badRequest(reqMsg(req, 'auth.phoneRequiredForSms'));
  if (nextPhone !== user.phone) {
    user.phone = nextPhone;
    user.phoneVerified = false;
    user.phoneVerifiedAt = null;
    await user.save();
  }

  const delivery = await sendPhoneOtpCode({
    phone: nextPhone,
    purpose: 'phone_verify',
    userId: user._id,
    buildBody: (otp, ttlMinutes) => `TraveX: Your phone verification code is ${otp}. Valid for ${ttlMinutes} minute${ttlMinutes === 1 ? '' : 's'}. Do not share this code.`,
    dedupeKeyPrefix: `phone-verify:${user._id}`,
  });

  if (!delivery.ok) {
    return res.status(delivery.sent.rateLimited ? 429 : 502).json({
      success: false,
      code: delivery.sent.rateLimited ? 'SMS_RATE_LIMITED' : 'SMS_SEND_FAILED',
      message: delivery.sent.error || reqMsg(req, 'auth.smsSendFailed'),
    });
  }
  const { ttlMinutes, resendCooldownSeconds } = delivery;

  recordAudit({ actor: user, action: 'user.phone_otp_sent', targetType: 'user', targetId: user._id, summary: `Phone OTP requested for user ${user.email}`, req });
  return res.json({
    success: true,
    data: {
      message: reqMsg(req, 'auth.smsOtpSent'),
      ttlMinutes,
      resendCooldownSeconds,
    },
  });
}));

router.post('/verify-phone/confirm', verifyToken, otpLimiter, asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id);
  if (!user || !user.phone) throw badRequest(reqMsg(req, 'auth.phoneNotSet'));
  const otp = String(req.body?.otp || '').trim();
  await confirmPhoneOtpCode({ phone: user.phone, purpose: 'phone_verify', otp, consume: true });
  user.phoneVerified = true;
  user.phoneVerifiedAt = new Date();
  await user.save();
  recordAudit({ actor: user, action: 'user.phone_verified', targetType: 'user', targetId: user._id, summary: `${user.email} verified phone via SMS OTP`, req });
  return res.json({ success: true, data: await profile(user) });
}));

async function handleForgotPasswordRequest(req, res) {
  const email = String(req.body?.email || '').toLowerCase().trim();
  const channel = String(req.body?.channel || 'email').toLowerCase() === 'sms' ? 'sms' : 'email';
  if (!isEmail(email)) throw badRequest(reqMsg(req, 'auth.emailInvalid'));

  if (channel === 'sms') {
    const smsErr = otpSmsConfigError(req, 'auth.smsNotConfiguredReset');
    if (smsErr) return res.status(503).json(smsErr);
  } else {
    const mailErr = otpMailConfigError(req, 'auth.mailNotConfiguredReset');
    if (mailErr) return res.status(503).json(mailErr);
  }

  const user = await User.findOne({ email });
  if (user && user.status !== 'suspended') {
    if (channel === 'sms') {
      if (user.phone) {
        const { record, otp, ttlMinutes } = await issueOtp({
          email,
          phone: user.phone,
          purpose: 'forgot_password',
          userId: user._id,
        });
        const sent = await sendSms({
          to: user.phone,
          body: `TraveX Password Reset OTP: ${otp}. Expires in ${ttlMinutes} minute${ttlMinutes === 1 ? '' : 's'}.`,
          dedupeKey: `forgot-sms:${user._id}:${record._id}`,
        });
        if (!sent.ok) {
          record.consumedAt = new Date();
          await record.save();
          return res.status(sent.rateLimited ? 429 : 502).json({
            success: false,
            code: sent.rateLimited ? 'SMS_RATE_LIMITED' : 'SMS_SEND_FAILED',
            message: sent.error || reqMsg(req, 'auth.smsSendFailed'),
          });
        }
        recordAudit({ actor: user, action: 'user.password_reset_sms_requested', targetType: 'user', targetId: user._id, summary: `Password reset SMS OTP sent for ${user.email}`, req });
      }
    } else {
      const { record, otp, ttlMinutes } = await issueOtp({
        email,
        purpose: 'forgot_password',
        userId: user._id,
      });
      const mail = forgotPasswordOtpTemplate({
        name: user.name,
        otp,
        ttlMinutes,
        lang: user.preferences?.preferredLanguage || effectiveLang(req),
      });
      const sent = await sendEmail({ to: user.email, ...mail });
      if (!sent.ok) {
        record.consumedAt = new Date();
        await record.save();
        return res.status(502).json({
          success: false,
          code: 'MAIL_SEND_FAILED',
          message: sent.error || reqMsg(req, 'auth.mailSendFailedOtp'),
        });
      }
      recordAudit({ actor: user, action: 'user.password_reset_requested', targetType: 'user', targetId: user._id, summary: `Password reset OTP sent for ${user.email}`, req });
    }
  }
  return res.json({
    success: true,
    data: {
      message: channel === 'sms'
        ? reqMsg(req, 'auth.resetOtpSentSms')
        : reqMsg(req, 'auth.resetOtpSent'),
    },
  });
}

router.post('/forgot-password', resetLimiter, otpLimiter, asyncHandler(handleForgotPasswordRequest));
router.post('/forgot-password/request-otp', resetLimiter, otpLimiter, asyncHandler(handleForgotPasswordRequest));

router.post('/forgot-password/verify-otp', otpLimiter, asyncHandler(async (req, res) => {
  const email = String(req.body?.email || '').toLowerCase().trim();
  const otp = String(req.body?.otp || '').trim();
  if (!isEmail(email)) throw badRequest(reqMsg(req, 'auth.emailInvalid'));

  await verifyOtpCode({ email, purpose: 'forgot_password', otp, consume: true });
  const user = await User.findOne({ email }).select('+resetPasswordTokenHash +resetPasswordExpiresAt');
  if (!user || user.status === 'suspended') {
    throw badRequest(reqMsg(req, 'auth.resetOtpExpired'));
  }

  const rawToken = crypto.randomBytes(32).toString('hex');
  user.resetPasswordTokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  user.resetPasswordExpiresAt = new Date(Date.now() + 15 * 60 * 1000);
  await user.save();

  return res.json({
    success: true,
    data: {
      verified: true,
      resetToken: rawToken,
      message: reqMsg(req, 'auth.resetOtpVerified'),
    },
  });
}));

router.post('/reset-password', resetLimiter, optionalAuth, asyncHandler(async (req, res) => {
  const { token, email, otp, newPassword, keepCurrentSession } = req.body || {};
  const passCheck = validatePasswordStrength(newPassword);
  if (!passCheck.ok) throw badRequest(reqVal(req, passCheck));

  let user = null;
  if (token && typeof token === 'string') {
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    user = await User.findOneAndUpdate(
      {
        resetPasswordTokenHash: hash,
        resetPasswordExpiresAt: { $gt: new Date() },
      },
      {
        $set: {
          resetPasswordTokenHash: null,
          resetPasswordExpiresAt: null,
          mustChangePassword: false,
        },
      },
      { returnDocument: 'after' }
    ).select('+passwordHash');
    if (!user) throw badRequest(reqMsg(req, 'auth.resetTokenInvalid'));
  } else if (email && otp) {
    const cleanEmail = String(email).toLowerCase().trim();
    if (!isEmail(cleanEmail)) throw badRequest(reqMsg(req, 'auth.emailInvalid'));
    await verifyOtpCode({ email: cleanEmail, purpose: 'forgot_password', otp: String(otp), consume: true });
    user = await User.findOne({ email: cleanEmail }).select('+passwordHash +resetPasswordTokenHash +resetPasswordExpiresAt');
    if (!user) throw badRequest(reqMsg(req, 'auth.accountNotFound'));
  } else {
    throw badRequest(reqMsg(req, 'auth.resetTokenRequired'));
  }

  const preserveCallerSession = Boolean(keepCurrentSession && req.user && String(req.user._id) === String(user._id));

  user.passwordHash = passCheck.value;
  user.resetPasswordTokenHash = null;
  user.resetPasswordExpiresAt = null;
  user.mustChangePassword = false;
  user.tokenVersion = (user.tokenVersion || 0) + 1;
  await user.save();

  if (preserveCallerSession) {
    res.cookie('token', sign(user), cookieOpts(req));
    ensureCsrfToken(req, res, { rotate: true });
  } else {
    res.clearCookie('token', { ...cookieOpts(req), maxAge: undefined });
  }

  if (emailStatus().configured) {
    const conf = passwordResetConfirmationTemplate({
      name: user.name,
      lang: user.preferences?.preferredLanguage || effectiveLang(req),
    });
    sendEmail({ to: user.email, ...conf }).catch(() => { });
  }

  recordAudit({ actor: user, action: 'user.password_reset_completed', targetType: 'user', targetId: user._id, summary: 'Password reset completed via OTP', req });
  res.json({
    success: true,
    data: {
      message: reqMsg(req, 'auth.passwordUpdated'),
      ...(preserveCallerSession ? { sessionPreserved: true, user: await profile(user) } : {}),
    },
  });
}));

router.get('/dashboard', verifyToken, asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).select('+savedTrips +recentlyViewed +comparisonHistory').lean();
  const recentIds = (user?.recentlyViewed || []).map((r) => r.package);
  const recentRows = recentIds.length ? await listCards({ _id: { $in: recentIds } }) : [];
  const cardById = new Map(recentRows.map((r) => [String(r.card._id), r.card]));
  const recentlyViewed = (user?.recentlyViewed || [])
    .map((r) => ({ viewedAt: r.viewedAt, trip: cardById.get(String(r.package)) }))
    .filter((x) => x.trip);

  const [bookings, contacts, shares] = await Promise.all([
    Booking.countDocuments({ user: req.user._id }),
    TrustedContact.countDocuments({ user: req.user._id }),
    SharedTrip.countDocuments({ user: req.user._id }),
  ]);

  res.json({
    success: true,
    data: {
      profile: await profile(user),
      recentlyViewed,
      comparisonHistory: (user?.comparisonHistory || []).slice(0, 10),
      counts: {
        saved: (user?.savedTrips || []).length,
        bookings,
        contacts,
        shares,
      },
    },
  });
}));

router.post('/comparison-history', verifyToken, asyncHandler(async (req, res) => {
  const slugs = Array.isArray(req.body?.slugs) ? req.body.slugs.map((s) => String(s).trim()).filter(Boolean).slice(0, 5) : [];
  const titles = Array.isArray(req.body?.titles) ? req.body.titles.map((s) => String(s).trim()).filter(Boolean).slice(0, 5) : [];
  if (slugs.length < 2) throw badRequest(reqMsg(req, 'auth.compareMinTrips'));
  const user = await User.findById(req.user._id).select('+comparisonHistory');
  const cur = user.comparisonHistory || [];
  const key = [...slugs].sort().join(',');
  const filtered = cur.filter((entry) => [...(entry.slugs || [])].sort().join(',') !== key);
  user.comparisonHistory = [{ slugs, titles, comparedAt: new Date() }, ...filtered].slice(0, 15);
  await user.save();
  res.status(201).json({ success: true, data: user.comparisonHistory });
}));

router.get('/login-activity', verifyToken, asyncHandler(async (req, res) => {
  const limit = Math.min(30, Math.max(1, Number(req.query.limit) || 15));
  const items = await UserNotification.find({
    user: req.user._id,
    eventType: 'login_alert',
  })
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit)
    .lean();

  res.json({
    success: true,
    data: {
      lastLoginAt: req.user.lastLoginAt || null,
      lastLoginMethod: req.user.lastLoginMethod || '',
      emailConfigured: emailStatus().configured,
      smsConfigured: smsStatus().configured,
      items: items.map((n) => ({
        _id: n._id,
        title: n.title,
        message: n.message,
        method: n.details?.method || 'password',
        identifier: n.details?.identifier || req.user.email,
        device: n.details?.device || '',
        ip: n.details?.ip || '',
        loginAt: n.details?.loginAt || n.createdAt,
        emailStatus: n.channels?.email?.status || 'SKIPPED',
        emailRecipient: n.channels?.email?.recipient || '',
        emailError: n.channels?.email?.error || '',
        smsStatus: n.channels?.sms?.status || 'SKIPPED',
        smsRecipient: n.channels?.sms?.recipient || '',
        smsError: n.channels?.sms?.error || '',
      })),
    },
  });
}));

router.use(
  '/organizer-verification',
  createOrganizerVerificationRouter({
    sign,
    cookieOpts,
    profile,
    reqMsg,
    reqVal,
    resolveRequestedLanguage,
    registerLimiter,
    otpLimiter,
  }),
);

module.exports = router;
