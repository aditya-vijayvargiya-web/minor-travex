const mongoose = require('mongoose');
const router = require('express').Router();
const { TrustedContact } = require('../models');
const { verifyToken } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const { badRequest, notFoundErr, conflict } = require('../utils/http');
const { isEmail, isPhone } = require('../utils/text');
const { validateName } = require('../utils/authValidation');
const { recordAudit } = require('../services/audit');
const { effectiveLang } = require('../utils/locale');
const { msg, reqMsg } = require('../locales/messages');

const MAX_CONTACTS = 15;

router.use(verifyToken);

function cleanContact(body = {}, partial = false, lang = 'en') {
  const out = {};
  if (!partial || body.name !== undefined) {
    const nameCheck = validateName(body.name);
    if (!nameCheck.ok) {
      throw badRequest(nameCheck.value === undefined && String(body.name || '').trim().length < 2 ? msg(lang, 'shares.contactNameMin') : nameCheck.message);
    }
    out.name = nameCheck.value;
  }
  if (!partial || body.email !== undefined) {
    const email = String(body.email || '').toLowerCase().trim();
    if (!isEmail(email)) throw badRequest(msg(lang, 'shares.contactEmailInvalid'));
    out.email = email;
  }
  if (body.phone !== undefined) {
    const phone = String(body.phone || '').trim();
    if (phone && !isPhone(phone)) throw badRequest(msg(lang, 'shares.contactPhoneInvalid'));
    out.phone = phone;
  }
  if (body.relationship !== undefined) {
    const rel = String(body.relationship || '').toLowerCase().trim();
    if (!TrustedContact.RELATIONSHIPS.includes(rel)) throw badRequest(msg(lang, 'shares.relationshipInvalid'));
    out.relationship = rel;
  }
  if (body.notes !== undefined) {
    out.notes = String(body.notes || '').trim().slice(0, 300);
  }
  if (body.isPrimary !== undefined) {
    out.isPrimary = Boolean(body.isPrimary);
  }
  return out;
}

router.get('/', asyncHandler(async (req, res) => {
  const items = await TrustedContact.find({ user: req.user._id }).sort({ isPrimary: -1, createdAt: -1 }).lean();
  res.json({ success: true, data: items });
}));

router.post('/', asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  const count = await TrustedContact.countDocuments({ user: req.user._id });
  if (count >= MAX_CONTACTS) throw conflict(msg(lang, 'shares.maxContacts', { max: MAX_CONTACTS }));
  const data = cleanContact(req.body || {}, false, lang);
  if (await TrustedContact.exists({ user: req.user._id, email: data.email })) {
    throw conflict(msg(lang, 'shares.duplicateContactEmail'));
  }
  if (data.isPrimary) {
    await TrustedContact.updateMany({ user: req.user._id }, { $set: { isPrimary: false } });
  }
  const contact = await TrustedContact.create({ ...data, user: req.user._id });
  recordAudit({ actor: req.user, action: 'trusted_contact.create', targetType: 'trusted_contact', targetId: contact._id, summary: `Added trusted contact ${contact.name}`, req });
  res.status(201).json({ success: true, data: contact });
}));

router.put('/:id', asyncHandler(async (req, res) => {
  const lang = effectiveLang(req);
  if (!mongoose.isValidObjectId(req.params.id)) throw notFoundErr(msg(lang, 'shares.contactNotFound'));
  const existing = await TrustedContact.findOne({ _id: req.params.id, user: req.user._id });
  if (!existing) throw notFoundErr(msg(lang, 'shares.contactNotFound'));
  const data = cleanContact(req.body || {}, true, lang);
  if (data.email && data.email !== existing.email) {
    if (await TrustedContact.exists({ user: req.user._id, email: data.email, _id: { $ne: existing._id } })) {
      throw conflict(msg(lang, 'shares.anotherContactEmail'));
    }
  }
  if (data.isPrimary) {
    await TrustedContact.updateMany({ user: req.user._id, _id: { $ne: existing._id } }, { $set: { isPrimary: false } });
  }
  Object.assign(existing, data);
  await existing.save();
  res.json({ success: true, data: existing });
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw notFoundErr(reqMsg(req, 'shares.contactNotFound'));
  const deleted = await TrustedContact.findOneAndDelete({ _id: req.params.id, user: req.user._id });
  if (!deleted) throw notFoundErr(reqMsg(req, 'shares.contactNotFound'));
  recordAudit({ actor: req.user, action: 'trusted_contact.delete', targetType: 'trusted_contact', targetId: deleted._id, summary: `Deleted trusted contact ${deleted.name}`, req });
  res.json({ success: true, data: { deleted: true } });
}));

module.exports = router;
