const router = require('express').Router();
const { Operator, OperatorVerification } = require('../../models');
const { loadOperator } = require('../../middleware/roleGuard');
const { asyncHandler } = require('../../middleware/errorHandler');
const { badRequest, conflict } = require('../../utils/http');
const { uniqueSlug, isEmail, isPhone } = require('../../utils/text');
const { pick, cleanHttpUrl, cleanMediaUrl } = require('./shared');
const { effectiveLang } = require('../../utils/locale');
const { msg, reqMsg } = require('../../locales/messages');

const PROFILE_FIELDS = ['businessName', 'organiserType', 'description', 'contactEmail', 'contactPhone', 'location', 'instagram', 'website', 'logoUrl', 'foundedYear'];
const ORGANISER_TYPES = ['independent', 'company', 'community', 'creator'];

function validateProfile(data, creating, lang = 'en') {
  if (creating || data.businessName !== undefined) {
    if (!data.businessName || String(data.businessName).trim().length < 2) throw badRequest(msg(lang, 'operator.businessNameRequired'));
  }
  if (data.organiserType !== undefined && data.organiserType !== null && !ORGANISER_TYPES.includes(data.organiserType)) {
    throw badRequest(msg(lang, 'operator.chooseOrganiserType'));
  }
  if (creating && !data.organiserType) throw badRequest(msg(lang, 'operator.chooseOrganiserType'));
  if (creating) {
    if (!data.description || String(data.description).trim().length < 30) throw badRequest(msg(lang, 'operator.businessDescMin'));
    if (!data.contactPhone || !isPhone(data.contactPhone)) throw badRequest(msg(lang, 'operator.validContactPhoneRequired'));
    if (!data.contactEmail || !isEmail(data.contactEmail)) throw badRequest(msg(lang, 'operator.validContactEmailRequired'));
    if (!data.location) throw badRequest(msg(lang, 'operator.locationRequired'));
  } else {
    if (data.contactPhone !== undefined && data.contactPhone !== '' && !isPhone(data.contactPhone)) {
      throw badRequest(msg(lang, 'operator.contactPhoneInvalid'));
    }
    if (data.contactEmail !== undefined && !isEmail(data.contactEmail)) {
      throw badRequest(msg(lang, 'operator.validContactEmailRequired'));
    }
  }
  if (data.website !== undefined) data.website = cleanHttpUrl(data.website, 'Website', lang);
  if (data.logoUrl !== undefined) data.logoUrl = cleanMediaUrl(data.logoUrl, 'Logo URL', lang);
  if (data.foundedYear !== undefined && data.foundedYear !== null && data.foundedYear !== '') {
    const y = Number(data.foundedYear);
    if (!Number.isInteger(y) || y < 1950 || y > new Date().getFullYear()) throw badRequest(msg(lang, 'operator.foundedYearInvalid'));
    data.foundedYear = y;
  } else if (data.foundedYear === '') {
    data.foundedYear = null;
  }
}

router.get('/profile', loadOperator({ required: false }), asyncHandler(async (req, res) => {
  const verification = req.operator
    ? await OperatorVerification.findOne({ operator: req.operator._id }).sort({ createdAt: -1 }).lean()
    : null;
  res.json({ success: true, data: { operator: req.operator, verification } });
}));

router.post('/profile', loadOperator({ required: false }), asyncHandler(async (req, res) => {
  if (req.operator) throw conflict(reqMsg(req, 'operator.profileExists'));
  const data = pick(req.body || {}, PROFILE_FIELDS);
  validateProfile(data, true, effectiveLang(req));
  const op = await Operator.create({ ...data, owner: req.user._id, slug: await uniqueSlug(Operator, data.businessName), status: 'pending' });
  res.status(201).json({ success: true, data: op });
}));

router.put('/profile', loadOperator({ lean: false }), asyncHandler(async (req, res) => {
  const data = pick(req.body || {}, PROFILE_FIELDS);
  validateProfile(data, false, effectiveLang(req));
  Object.assign(req.operator, data);
  // A rejected operator who edits their profile goes back into the review queue.
  if (req.operator.status === 'rejected') req.operator.status = 'pending';
  await req.operator.save();
  res.json({ success: true, data: req.operator });
}));

router.post('/verification', loadOperator(), asyncHandler(async (req, res) => {
  const { registrationType, registrationNumber, legalName, documentUrl, notes } = req.body || {};
  const ALLOWED_REG_TYPES = ['gst', 'msme', 'company', 'tourism_license', 'other'];
  const cleanType = String(registrationType || '').trim();
  const cleanRegNum = String(registrationNumber || '').trim();
  if (!ALLOWED_REG_TYPES.includes(cleanType)) {
    throw badRequest('Choose a valid registration type');
  }
  if (cleanRegNum.length < 3 || cleanRegNum.length > 60) {
    throw badRequest('Registration number must be between 3 and 60 characters');
  }
  const cleanDocUrl = cleanHttpUrl(documentUrl ?? '', 'Document link');
  const v = await OperatorVerification.create({
    operator: req.operator._id,
    registrationType: cleanType,
    registrationNumber: cleanRegNum,
    legalName: String(legalName || '').trim().slice(0, 160),
    documentUrl: cleanDocUrl,
    notes: String(notes || '').trim().slice(0, 1000),
  });
  res.status(201).json({ success: true, data: v });
}));

module.exports = router;
