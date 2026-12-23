const crypto = require('crypto');
const express = require('express');
const mongoose = require('mongoose');
const multer = require('multer');
const { OrganizerVerificationRequest, User } = require('../models');
const { ORGANIZER_ROLES, ID_PROOF_TYPES } = OrganizerVerificationRequest;
const { asyncHandler } = require('../middleware/errorHandler');
const { ensureCsrfToken } = require('../middleware/csrf');
const { badRequest, HttpError } = require('../utils/http');
const { isEmail, isPhone } = require('../utils/text');
const { validateName, validateUsername, verifyEmailDomainMx, validatePasswordStrength } = require('../utils/authValidation');
const { getBcp47 } = require('../utils/locale');
const { sanitizeAndOptimizeImage } = require('../services/media/imageProcessor');
const { getStorage } = require('../services/storage');
const { sendEmail } = require('../services/brevo');
const { organizerRequestSubmittedTemplate } = require('../services/email.templates');
const { dispatchWelcomeEmail } = require('../services/accountNotifications');
const { recordAudit } = require('../services/audit');
const {
  verifyApprovalTokenForEmail,
  consumeApprovedRequestAtomic,
} = require('../services/organizerVerification');

const ALLOWED_DOC_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'application/pdf']);

const uploadDocs = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 3 },
  fileFilter: (req, file, cb) => {
    if (ALLOWED_DOC_MIMES.has(file.mimetype)) return cb(null, true);
    return cb(Object.assign(new Error('Supporting documents must be PNG, JPEG, WebP, AVIF, or PDF files (max 5 MB).'), { statusCode: 400 }));
  },
});

function parseMultipartDocuments(req, res, next) {
  const ct = String(req.headers['content-type'] || '').toLowerCase();
  if (!ct.startsWith('multipart/form-data')) return next();
  return uploadDocs.array('documents', 3)(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      const msgText = err.code === 'LIMIT_FILE_SIZE'
        ? 'Each supporting document must be 5 MB or smaller.'
        : err.code === 'LIMIT_FILE_COUNT'
          ? 'Upload at most 3 supporting documents.'
          : err.message;
      return res.status(400).json({ success: false, message: msgText });
    }
    return res.status(err.statusCode || 400).json({ success: false, message: err.message || 'Invalid supporting document upload.' });
  });
}

function isValidPdfBuffer(buffer) {
  return Buffer.isBuffer(buffer) && buffer.length >= 8 && buffer.subarray(0, 5).toString('ascii') === '%PDF-';
}

function cleanOptionalHttpUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) {
    throw badRequest('Document URL must start with https:// or http://');
  }
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('bad protocol');
    }
    return parsed.toString().slice(0, 500);
  } catch {
    throw badRequest('Enter a valid supporting document URL');
  }
}

function toSafeRequestSummary(doc, { accountCreated = false } = {}) {
  const now = new Date();
  const tokenExpired = doc.status === 'approved'
    && !doc.accountCreatedUser
    && !doc.approvalTokenUsedAt
    && (!doc.approvalTokenExpiresAt || new Date(doc.approvalTokenExpiresAt) <= now);
  const statusLabel = doc.status === 'approved'
    ? 'Approved'
    : doc.status === 'rejected'
      ? 'Rejected'
      : 'Pending Approval';

  return {
    requestId: String(doc._id),
    fullName: doc.fullName,
    email: doc.email,
    phone: doc.phone,
    organizationName: doc.organizationName,
    organizerRole: doc.organizerRole,
    organizerRoleLabel: doc.organizerRoleLabel || '',
    idProofType: doc.idProofType || '',
    idProofNumber: doc.idProofNumber || '',
    documentUrl: doc.documentUrl || '',
    documentsCount: Array.isArray(doc.supportingDocuments) ? doc.supportingDocuments.length : 0,
    status: doc.status,
    statusLabel,
    rejectionReason: doc.status === 'rejected' ? (doc.rejectionReason || '') : '',
    submittedAt: doc.submittedAt || doc.createdAt,
    reviewedAt: doc.reviewedAt || null,
    approvedAt: doc.approvedAt || null,
    rejectedAt: doc.rejectedAt || null,
    accountCreated: Boolean(accountCreated || doc.accountCreatedUser),
    tokenExpired,
    canCompleteAccount: Boolean(
      doc.status === 'approved'
      && !accountCreated
      && !doc.accountCreatedUser
      && !doc.approvalTokenUsedAt
      && doc.approvalTokenExpiresAt
      && new Date(doc.approvalTokenExpiresAt) > now
    ),
  };
}

module.exports = function createOrganizerVerificationRouter({
  sign,
  cookieOpts,
  profile,
  reqMsg,
  reqVal,
  resolveRequestedLanguage,
  registerLimiter,
  otpLimiter,
}) {
  const router = express.Router();

  router.post('/request', registerLimiter, parseMultipartDocuments, asyncHandler(async (req, res) => {
    const body = req.body || {};
    const preferredLanguage = resolveRequestedLanguage(req);

    const nameCheck = validateName(body.fullName ?? body.name);
    if (!nameCheck.ok) throw badRequest(reqVal(req, nameCheck));

    const emailCheck = await verifyEmailDomainMx(body.email);
    if (!emailCheck.ok) throw badRequest(reqVal(req, emailCheck));
    const cleanEmail = emailCheck.value;

    const rawPhone = String(body.phone || '').trim();
    if (!rawPhone || !isPhone(rawPhone)) {
      throw badRequest('A valid contact phone number is required.');
    }

    const organizationName = String(body.organizationName || body.businessName || '').replace(/\s+/g, ' ').trim();
    if (organizationName.length < 2 || organizationName.length > 140) {
      throw badRequest('Organization or club name must be between 2 and 140 characters.');
    }

    const organizerRole = String(body.organizerRole || '').trim();
    if (!ORGANIZER_ROLES.includes(organizerRole)) {
      throw badRequest('Choose a valid organizer role.');
    }
    const organizerRoleLabel = String(body.organizerRoleLabel || '').trim().slice(0, 80);

    const idProofType = String(body.idProofType || '').trim();
    if (!ID_PROOF_TYPES.includes(idProofType)) {
      throw badRequest('Invalid ID proof type.');
    }
    const idProofNumber = String(body.idProofNumber || '').trim().slice(0, 60);
    const documentUrl = cleanOptionalHttpUrl(body.documentUrl);
    const notes = String(body.notes || '').trim().slice(0, 1000);

    if (await User.exists({ email: cleanEmail })) {
      throw new HttpError(409, 'An account with this email address already exists.', { code: 'EMAIL_EXISTS' });
    }

    const activeExisting = await OrganizerVerificationRequest.findOne({
      email: cleanEmail,
      status: { $in: ['pending', 'approved'] },
    }).sort({ createdAt: -1 });

    if (activeExisting) {
      if (activeExisting.status === 'pending') {
        throw new HttpError(409, 'A verification request for this email is already Pending Approval.', {
          code: 'DUPLICATE_REQUEST',
        });
      }
      const now = new Date();
      if (
        !activeExisting.accountCreatedUser
        && !activeExisting.approvalTokenUsedAt
        && activeExisting.approvalTokenExpiresAt
        && new Date(activeExisting.approvalTokenExpiresAt) <= now
      ) {
        // Retire expired unused approval so the applicant may cleanly submit a fresh request.
        activeExisting.status = 'rejected';
        activeExisting.rejectionReason = 'Previous approval token expired before account creation.';
        activeExisting.rejectedAt = now;
        activeExisting.reviewedAt = now;
        activeExisting.approvalTokenHash = null;
        activeExisting.auditHistory.push({
          action: 'request.expired',
          status: 'rejected',
          actorEmail: cleanEmail,
          note: 'Expired unused approval retired upon new request submission',
          at: now,
        });
        await activeExisting.save();
      } else {
        throw new HttpError(409, 'This email has already been approved. Use your approval link or token to finish creating your organizer account.', {
          code: 'REQUEST_ALREADY_APPROVED',
        });
      }
    }

    const files = Array.isArray(req.files) ? req.files : [];
    const savedKeys = [];
    const supportingDocuments = [];
    try {
      for (let i = 0; i < files.length; i += 1) {
        const f = files[i];
        let bufferToStore = f.buffer;
        let contentType = f.mimetype;
        let ext = '.pdf';

        if (f.mimetype === 'application/pdf') {
          if (!isValidPdfBuffer(f.buffer)) {
            throw badRequest('Invalid PDF document file.');
          }
        } else {
          // eslint-disable-next-line no-await-in-loop -- sequential sharp sanitization per uploaded proof
          const processed = await sanitizeAndOptimizeImage(f.buffer, f.mimetype);
          bufferToStore = processed.buffer;
          contentType = processed.contentType;
          ext = processed.ext;
        }

        const storageKey = `orgdoc-${Date.now().toString(36)}-${crypto.randomBytes(10).toString('hex')}${ext}`;
        // eslint-disable-next-line no-await-in-loop -- ordered document persistence to storage adapter
        await getStorage().save({ buffer: bufferToStore, filename: storageKey, contentType });
        savedKeys.push(storageKey);
        supportingDocuments.push({
          label: String(f.originalname || `Document ${i + 1}`).slice(0, 120),
          storageKey,
          fileName: String(f.originalname || storageKey).slice(0, 180),
          mimeType: contentType,
          sizeBytes: bufferToStore.length,
        });
      }

      const now = new Date();
      const doc = await OrganizerVerificationRequest.create({
        fullName: nameCheck.value,
        email: cleanEmail,
        phone: rawPhone,
        organizationName,
        organizerRole,
        organizerRoleLabel,
        idProofType,
        idProofNumber,
        documentUrl,
        supportingDocuments,
        notes,
        preferredLanguage,
        status: 'pending',
        submittedAt: now,
        auditHistory: [
          {
            action: 'request.submitted',
            status: 'pending',
            actorEmail: cleanEmail,
            note: `Verification request submitted for ${organizationName} (${organizerRole})`,
            at: now,
          },
        ],
      });

      const mail = organizerRequestSubmittedTemplate({
        fullName: doc.fullName,
        organizationName: doc.organizationName,
        organizerRole: doc.organizerRole,
        email: doc.email,
        lang: preferredLanguage,
      });
      const mailRes = await sendEmail({ to: doc.email, ...mail, tags: ['organizer-verification-submitted'] }).catch((e) => ({ ok: false, error: e?.message }));

      recordAudit({
        action: 'organizer_verification.submitted',
        targetType: 'system',
        targetId: doc._id,
        summary: `Organizer verification request submitted by ${doc.email} (${doc.organizationName})`,
        req,
      });

      return res.status(201).json({
        success: true,
        data: {
          ...toSafeRequestSummary(doc),
          emailNotificationSent: Boolean(mailRes?.ok),
          message: 'Verification request submitted and is now Pending Approval. An admin will review your details before account activation.',
        },
      });
    } catch (err) {
      await Promise.allSettled(savedKeys.map((k) => getStorage().remove(k).catch(() => {})));
      if (err?.code === 11000) {
        throw new HttpError(409, 'A verification request for this email already exists.', { code: 'DUPLICATE_REQUEST' });
      }
      throw err;
    }
  }));

  router.get('/status', otpLimiter, asyncHandler(async (req, res) => {
    const cleanEmail = String(req.query?.email || '').toLowerCase().trim();
    if (!isEmail(cleanEmail)) {
      throw badRequest(reqMsg(req, 'auth.emailInvalid'));
    }

    const [latest, existingUser] = await Promise.all([
      OrganizerVerificationRequest.findOne({ email: cleanEmail }).sort({ createdAt: -1 }).lean(),
      User.findOne({ email: cleanEmail }).select('_id role organizerApprovalStatus').lean(),
    ]);

    if (!latest) {
      return res.json({
        success: true,
        data: {
          exists: false,
          email: cleanEmail,
          accountCreated: Boolean(existingUser),
          status: null,
        },
      });
    }

    return res.json({
      success: true,
      data: {
        exists: true,
        ...toSafeRequestSummary(latest, { accountCreated: Boolean(existingUser) }),
      },
    });
  }));

  router.post('/validate-token', otpLimiter, asyncHandler(async (req, res) => {
    const token = String(req.body?.token || '').trim();
    const email = String(req.body?.email || '').toLowerCase().trim();
    const { doc } = await verifyApprovalTokenForEmail({ token, email });

    if (await User.exists({ email: doc.email })) {
      throw new HttpError(409, 'An organizer account already exists for this email address.', { code: 'EMAIL_EXISTS' });
    }

    return res.json({
      success: true,
      data: {
        valid: true,
        ...toSafeRequestSummary(doc),
        approvalTokenExpiresAt: doc.approvalTokenExpiresAt,
      },
    });
  }));

  router.post('/complete', registerLimiter, asyncHandler(async (req, res) => {
    const { token, password, username, name, phone } = req.body || {};
    const preferredLanguage = resolveRequestedLanguage(req);

    const { doc, tokenHash } = await verifyApprovalTokenForEmail({
      token,
      email: req.body?.email || '',
    });

    if (await User.exists({ email: doc.email })) {
      throw new HttpError(409, 'An account with this email address already exists.', { code: 'EMAIL_EXISTS' });
    }

    const nameCheck = validateName(name ?? doc.fullName);
    if (!nameCheck.ok) throw badRequest(reqVal(req, nameCheck));

    const usernameCheck = validateUsername(username);
    if (!usernameCheck.ok) throw badRequest(reqVal(req, usernameCheck));
    if (usernameCheck.value && await User.exists({ username: usernameCheck.value })) {
      throw badRequest(reqMsg(req, 'auth.usernameTaken'));
    }

    const passCheck = validatePasswordStrength(password);
    if (!passCheck.ok) throw badRequest(reqVal(req, passCheck));

    const resolvedPhone = phone !== undefined && String(phone).trim() !== '' ? String(phone).trim() : doc.phone;
    if (resolvedPhone && !isPhone(resolvedPhone)) {
      throw badRequest(reqMsg(req, 'authExtra.phoneInvalidFormat'));
    }

    const newUserId = new mongoose.Types.ObjectId();
    const now = new Date();
    const claimed = await consumeApprovedRequestAtomic({
      requestId: doc._id,
      tokenHash,
      userId: newUserId,
      actorEmail: doc.email,
    });
    if (!claimed) {
      throw new HttpError(409, 'This approval token has already been used or expired.', {
        code: 'ORGANIZER_TOKEN_ALREADY_USED',
      });
    }

    let user;
    try {
      user = await User.create({
        _id: newUserId,
        name: nameCheck.value,
        username: usernameCheck.value,
        email: doc.email,
        passwordHash: passCheck.value,
        role: 'operator',
        phone: resolvedPhone || null,
        emailVerified: true,
        emailVerifiedAt: now,
        organizerApprovalStatus: 'approved',
        organizerVerificationRequest: doc._id,
        preferences: {
          preferredLanguage: preferredLanguage || doc.preferredLanguage || 'en',
        },
      });
    } catch (err) {
      await OrganizerVerificationRequest.updateOne(
        { _id: doc._id, accountCreatedUser: newUserId },
        { $set: { approvalTokenUsedAt: null, accountCreatedUser: null, accountCreatedAt: null } },
      ).catch(() => {});
      throw err;
    }

    res.cookie('token', sign(user), cookieOpts(req));
    ensureCsrfToken(req, res, { rotate: true });
    dispatchWelcomeEmail(user, { req, method: 'verified_organizer' }).catch(() => {});
    recordAudit({
      actor: user,
      action: 'organizer_verification.account_created',
      targetType: 'user',
      targetId: user._id,
      summary: `Approved organizer ${user.email} (${doc.organizationName}) completed account creation`,
      req,
    });
    res.setHeader('Content-Language', getBcp47(user.preferences?.preferredLanguage || 'en'));
    return res.status(201).json({
      success: true,
      data: {
        user: await profile(user),
        request: toSafeRequestSummary(claimed, { accountCreated: true }),
      },
    });
  }));

  return router;
};
