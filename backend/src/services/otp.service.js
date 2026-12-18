const crypto = require('crypto');
const { OtpRecord } = require('../models');
const { getOtpConfig } = require('../config/email.config');
const { badRequest, HttpError } = require('../utils/http');

function generateNumericOtp(length = 6) {
  const max = 10 ** length;
  return String(crypto.randomInt(0, max)).padStart(length, '0');
}

function hashOtp({ email = '', phone = '', purpose, otp }) {
  const secret = process.env.JWT_SECRET || 'travex-otp-fallback-secret';
  const subject = String(email || phone || '').toLowerCase().trim();
  return crypto
    .createHmac('sha256', secret)
    .update(`${subject}:${purpose}:${String(otp).trim()}`)
    .digest('hex');
}

function timingSafeHexEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

async function issueOtp({ email = '', phone = '', purpose, userId = null, pendingRegistration = null, now = new Date() }) {
  const cleanEmail = String(email || '').toLowerCase().trim();
  const cleanPhone = String(phone || '').trim();
  if (!cleanEmail && !cleanPhone) throw badRequest('Email or phone target is required for OTP');

  const cfg = getOtpConfig();
  const targetQuery = cleanEmail ? { email: cleanEmail, purpose } : { phone: cleanPhone, purpose };

  const latest = await OtpRecord.findOne({
    ...targetQuery,
    consumedAt: null,
  }).sort({ createdAt: -1 });

  if (latest && cfg.resendCooldownSeconds > 0) {
    const elapsedSec = Math.floor((now.getTime() - new Date(latest.lastSentAt).getTime()) / 1000);
    const remaining = cfg.resendCooldownSeconds - elapsedSec;
    if (remaining > 0) {
      throw new HttpError(429, `Please wait ${remaining} second${remaining === 1 ? '' : 's'} before requesting another code.`, {
        code: 'OTP_COOLDOWN',
        retryAfterSeconds: remaining,
      });
    }
  }

  await OtpRecord.updateMany(
    { ...targetQuery, consumedAt: null },
    { $set: { consumedAt: now } }
  );

  const otp = generateNumericOtp(cfg.length);
  const otpHash = hashOtp({ email: cleanEmail, phone: cleanPhone, purpose, otp });
  const expiresAt = new Date(now.getTime() + cfg.ttlMinutes * 60 * 1000);

  const record = await OtpRecord.create({
    user: userId,
    email: cleanEmail,
    phone: cleanPhone,
    purpose,
    otpHash,
    pendingRegistration,
    attempts: 0,
    maxAttempts: cfg.maxAttempts,
    expiresAt,
    lastSentAt: now,
  });

  return {
    record,
    otp,
    ttlMinutes: cfg.ttlMinutes,
    resendCooldownSeconds: cfg.resendCooldownSeconds,
  };
}

async function verifyOtpCode({ email = '', phone = '', purpose, otp, consume = true, now = new Date() }) {
  const cleanEmail = String(email || '').toLowerCase().trim();
  const cleanPhone = String(phone || '').trim();
  const cleanOtp = String(otp || '').trim();
  const cfg = getOtpConfig();

  if (!new RegExp(`^\\d{${cfg.length}}$`).test(cleanOtp)) {
    throw badRequest(`Please enter the ${cfg.length}-digit verification code.`);
  }

  const targetQuery = cleanEmail ? { email: cleanEmail, purpose } : { phone: cleanPhone, purpose };
  const record = await OtpRecord.findOne({
    ...targetQuery,
    consumedAt: null,
  })
    .select('+otpHash +pendingRegistration')
    .sort({ createdAt: -1 });

  if (!record) {
    throw badRequest('Invalid or expired verification code. Please request a new one.');
  }

  if (new Date(record.expiresAt).getTime() <= now.getTime()) {
    record.consumedAt = now;
    await record.save();
    throw badRequest('This verification code has expired. Please request a new one.');
  }

  if (record.attempts >= record.maxAttempts) {
    record.consumedAt = now;
    await record.save();
    throw new HttpError(429, 'Maximum verification attempts exceeded. Please request a new code.', {
      code: 'OTP_MAX_ATTEMPTS',
    });
  }

  const candidateHash = hashOtp({ email: cleanEmail, phone: cleanPhone, purpose, otp: cleanOtp });
  if (!timingSafeHexEqual(candidateHash, record.otpHash)) {
    record.attempts += 1;
    if (record.attempts >= record.maxAttempts) {
      record.consumedAt = now;
    }
    await record.save();
    const left = Math.max(0, record.maxAttempts - record.attempts);
    throw badRequest(
      left > 0
        ? `Invalid verification code. ${left} attempt${left === 1 ? '' : 's'} remaining.`
        : 'Maximum verification attempts exceeded. Please request a new code.'
    );
  }

  if (consume) {
    const claimed = await OtpRecord.findOneAndUpdate(
      { _id: record._id, consumedAt: null },
      { $set: { verifiedAt: now, consumedAt: now } },
      { returnDocument: 'after' }
    ).select('+otpHash +pendingRegistration');
    if (!claimed) {
      throw badRequest('This verification code has already been used. Please request a new one.');
    }
    return claimed;
  }

  record.verifiedAt = now;
  await record.save();
  return record;
}

module.exports = { generateNumericOtp, hashOtp, issueOtp, verifyOtpCode };
