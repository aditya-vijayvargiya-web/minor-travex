/* Centralized OTP policy configuration read from backend/.env. */

function getOtpConfig(env = process.env) {
  const length = Math.min(Math.max(Number(env.OTP_LENGTH) || 6, 4), 8);
  const ttlMinutes = Math.min(Math.max(Number(env.OTP_TTL_MINUTES) || 3, 1), 60);
  const maxAttempts = Math.min(Math.max(Number(env.OTP_MAX_ATTEMPTS) || 5, 1), 10);
  const rawCooldown = env.OTP_RESEND_COOLDOWN_SECONDS;
  const parsedCooldown = rawCooldown !== undefined && rawCooldown !== '' ? Number(rawCooldown) : 60;
  const resendCooldownSeconds = Math.min(Math.max(Number.isFinite(parsedCooldown) ? parsedCooldown : 60, 0), 600);
  return { length, ttlMinutes, maxAttempts, resendCooldownSeconds };
}

module.exports = { getOtpConfig };
