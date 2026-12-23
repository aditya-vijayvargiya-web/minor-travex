const crypto = require('crypto');
const { OrganizerVerificationRequest } = require('../models');
const { HttpError } = require('../utils/http');

const DEFAULT_APPROVAL_TTL_HOURS = 72;

function getApprovalTokenTtlHours() {
  const n = Number(process.env.ORGANIZER_APPROVAL_TOKEN_TTL_HOURS);
  return Number.isFinite(n) && n >= 1 && n <= 720 ? Math.round(n) : DEFAULT_APPROVAL_TTL_HOURS;
}

function hashApprovalToken(rawToken) {
  const clean = String(rawToken || '').trim();
  if (!clean) return '';
  return crypto.createHash('sha256').update(clean).digest('hex');
}

function issueApprovalToken(now = new Date()) {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashApprovalToken(rawToken);
  const expiresHours = getApprovalTokenTtlHours();
  const expiresAt = new Date(now.getTime() + expiresHours * 3600 * 1000);
  return { rawToken, tokenHash, expiresAt, expiresHours };
}

async function verifyApprovalTokenForEmail({ token, email = '' } = {}) {
  const rawToken = String(token || '').trim();
  if (!rawToken || rawToken.length < 16) {
    throw new HttpError(403, 'A valid admin approval token is required to create an organizer account.', {
      code: 'ORGANIZER_APPROVAL_TOKEN_INVALID',
    });
  }
  const tokenHash = hashApprovalToken(rawToken);
  const cleanEmail = String(email || '').toLowerCase().trim();
  const doc = await OrganizerVerificationRequest.findOne({ approvalTokenHash: tokenHash }).select('+approvalTokenHash');
  if (!doc) {
    throw new HttpError(403, 'Invalid or unrecognized organizer approval token.', {
      code: 'ORGANIZER_APPROVAL_TOKEN_INVALID',
    });
  }
  if (cleanEmail && doc.email !== cleanEmail) {
    throw new HttpError(403, 'Organizer account creation must use the verified email address approved by the admin.', {
      code: 'ORGANIZER_EMAIL_MISMATCH',
    });
  }
  if (doc.status === 'pending') {
    throw new HttpError(403, 'Your organizer verification request is still pending admin approval.', {
      code: 'ORGANIZER_REQUEST_PENDING',
    });
  }
  if (doc.status === 'rejected') {
    throw new HttpError(403, `Your organizer verification request was rejected.${doc.rejectionReason ? ` Reason: ${doc.rejectionReason}` : ''}`, {
      code: 'ORGANIZER_REQUEST_REJECTED',
      rejectionReason: doc.rejectionReason || '',
    });
  }
  if (doc.approvalTokenUsedAt || doc.accountCreatedUser) {
    throw new HttpError(409, 'This approval token has already been used to create an organizer account.', {
      code: 'ORGANIZER_TOKEN_ALREADY_USED',
    });
  }
  if (!doc.approvalTokenExpiresAt || new Date(doc.approvalTokenExpiresAt) <= new Date()) {
    throw new HttpError(403, 'Your approval token has expired. Contact an admin or submit a new verification request.', {
      code: 'ORGANIZER_APPROVAL_TOKEN_EXPIRED',
    });
  }
  return { doc, tokenHash };
}

// Enforces mandatory admin approval before any organizer User can be created via HTTP endpoints.
async function assertOrganizerRegistrationAllowed({ email, approvalToken = '', viaGoogle = false } = {}) {
  const cleanEmail = String(email || '').toLowerCase().trim();
  if (!cleanEmail) {
    throw new HttpError(400, 'A valid email address is required.', { code: 'EMAIL_REQUIRED' });
  }

  const trimmedToken = String(approvalToken || '').trim();
  if (trimmedToken) {
    return verifyApprovalTokenForEmail({ token: trimmedToken, email: cleanEmail });
  }

  // Non-Google registration paths MUST present an approval token from the approval email/flow.
  if (!viaGoogle) {
    const latest = await OrganizerVerificationRequest.findOne({ email: cleanEmail }).sort({ createdAt: -1 }).lean();
    if (latest?.status === 'pending') {
      throw new HttpError(403, 'Your organizer verification request is pending admin approval. You cannot create an account until an admin approves it.', {
        code: 'ORGANIZER_REQUEST_PENDING',
      });
    }
    if (latest?.status === 'rejected') {
      throw new HttpError(403, `Your organizer verification request was rejected.${latest.rejectionReason ? ` Reason: ${latest.rejectionReason}` : ''} Submit a new verification request to reapply.`, {
        code: 'ORGANIZER_REQUEST_REJECTED',
        rejectionReason: latest.rejectionReason || '',
      });
    }
    throw new HttpError(403, 'Organizer registration requires admin verification approval first. Please submit an organizer verification request.', {
      code: 'ORGANIZER_VERIFICATION_REQUIRED',
    });
  }

  // Verified Google email path: check for an active, unexpired, unconsumed approved verification request.
  const latest = await OrganizerVerificationRequest.findOne({ email: cleanEmail }).select('+approvalTokenHash').sort({ createdAt: -1 });
  if (!latest) {
    throw new HttpError(403, 'Organizer registration requires admin verification approval first. Submit an organizer verification request with your organization details.', {
      code: 'ORGANIZER_VERIFICATION_REQUIRED',
    });
  }
  if (latest.status === 'pending') {
    throw new HttpError(403, 'Your organizer verification request is pending admin approval.', {
      code: 'ORGANIZER_REQUEST_PENDING',
    });
  }
  if (latest.status === 'rejected') {
    throw new HttpError(403, `Your organizer verification request was rejected.${latest.rejectionReason ? ` Reason: ${latest.rejectionReason}` : ''}`, {
      code: 'ORGANIZER_REQUEST_REJECTED',
      rejectionReason: latest.rejectionReason || '',
    });
  }
  if (latest.accountCreatedUser || latest.approvalTokenUsedAt) {
    throw new HttpError(409, 'An organizer account has already been activated for this verification request.', {
      code: 'ORGANIZER_TOKEN_ALREADY_USED',
    });
  }
  if (!latest.approvalTokenExpiresAt || new Date(latest.approvalTokenExpiresAt) <= new Date()) {
    throw new HttpError(403, 'Your organizer verification approval has expired. Please request re-approval or submit a new verification request.', {
      code: 'ORGANIZER_APPROVAL_TOKEN_EXPIRED',
    });
  }
  return { doc: latest, tokenHash: latest.approvalTokenHash || '' };
}

async function consumeApprovedRequestAtomic({ requestId, tokenHash = null, userId, actorEmail = '' }) {
  const now = new Date();
  const filter = {
    _id: requestId,
    status: 'approved',
    approvalTokenUsedAt: null,
    accountCreatedUser: null,
    approvalTokenExpiresAt: { $gt: now },
    ...(tokenHash ? { approvalTokenHash: tokenHash } : {}),
  };
  const updated = await OrganizerVerificationRequest.findOneAndUpdate(
    filter,
    {
      $set: {
        approvalTokenUsedAt: now,
        accountCreatedUser: userId,
        accountCreatedAt: now,
      },
      $push: {
        auditHistory: {
          action: 'account.created',
          status: 'approved',
          actor: userId,
          actorEmail: String(actorEmail || '').toLowerCase().trim(),
          note: 'Approved organizer completed account creation',
          at: now,
        },
      },
    },
    { returnDocument: 'after' },
  );
  return updated;
}

module.exports = {
  getApprovalTokenTtlHours,
  hashApprovalToken,
  issueApprovalToken,
  verifyApprovalTokenForEmail,
  assertOrganizerRegistrationAllowed,
  consumeApprovedRequestAtomic,
};
