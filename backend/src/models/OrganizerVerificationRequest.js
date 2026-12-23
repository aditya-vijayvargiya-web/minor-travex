const mongoose = require('mongoose');
const { PHONE_MAX_LENGTH } = require('../utils/text');

const ORGANIZER_ROLES = ['independent', 'company', 'community', 'creator', 'trip_leader', 'agency'];
const ID_PROOF_TYPES = ['', 'gov_id', 'business_reg', 'tourism_license', 'club_letter', 'other'];

const supportingDocumentSchema = new mongoose.Schema(
  {
    label: { type: String, trim: true, maxlength: 120, default: 'Supporting Document' },
    storageKey: { type: String, trim: true, required: true },
    fileName: { type: String, trim: true, maxlength: 180, required: true },
    mimeType: { type: String, trim: true, maxlength: 80, required: true },
    sizeBytes: { type: Number, min: 1, required: true },
  },
  { _id: false },
);

const auditEntrySchema = new mongoose.Schema(
  {
    action: { type: String, required: true, trim: true, maxlength: 80 },
    status: { type: String, enum: ['pending', 'approved', 'rejected'], required: true },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    actorEmail: { type: String, trim: true, lowercase: true, default: '' },
    note: { type: String, trim: true, maxlength: 1000, default: '' },
    at: { type: Date, default: Date.now },
  },
  { _id: false },
);

// Pre-registration organizer verification request reviewed by platform admins before any
// organizer account can be created or activated.
const organizerVerificationRequestSchema = new mongoose.Schema(
  {
    fullName: { type: String, required: [true, 'Full name is required'], trim: true, minlength: 2, maxlength: 100 },
    email: {
      type: String,
      required: [true, 'Email is required'],
      lowercase: true,
      trim: true,
      maxlength: [254, 'Email is too long'],
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Please provide a valid email address'],
      index: true,
    },
    phone: { type: String, required: [true, 'Phone number is required'], trim: true, maxlength: [PHONE_MAX_LENGTH, 'Phone number is too long'] },
    phoneDigits: { type: String, default: null, index: true },
    organizationName: { type: String, required: [true, 'Organization or club name is required'], trim: true, minlength: 2, maxlength: 140 },
    organizerRole: { type: String, enum: ORGANIZER_ROLES, required: [true, 'Organizer role is required'] },
    organizerRoleLabel: { type: String, trim: true, maxlength: 80, default: '' },
    idProofType: { type: String, enum: ID_PROOF_TYPES, default: '' },
    idProofNumber: { type: String, trim: true, maxlength: 60, default: '' },
    documentUrl: { type: String, trim: true, maxlength: 500, default: '' },
    supportingDocuments: { type: [supportingDocumentSchema], default: [] },
    notes: { type: String, trim: true, maxlength: 1000, default: '' },
    preferredLanguage: { type: String, enum: ['en', 'hi', 'mr', 'te', 'ml', 'gu'], default: 'en' },
    status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending', index: true },
    rejectionReason: { type: String, trim: true, maxlength: 1000, default: '' },
    adminNotes: { type: String, trim: true, maxlength: 1000, default: '' },
    approvalTokenHash: { type: String, default: null, select: false, index: true },
    approvalTokenExpiresAt: { type: Date, default: null },
    approvalTokenUsedAt: { type: Date, default: null },
    submittedAt: { type: Date, default: Date.now, index: true },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
    approvedAt: { type: Date, default: null },
    rejectedAt: { type: Date, default: null },
    accountCreatedUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    accountCreatedAt: { type: Date, default: null },
    auditHistory: { type: [auditEntrySchema], default: [] },
  },
  { timestamps: true },
);

// Prevent duplicate pending or active approved requests for the same email; rejected applicants
// may resubmit a fresh request while preserving rejected records for audit history.
organizerVerificationRequestSchema.index(
  { email: 1 },
  {
    name: 'uniq_active_org_verification_email',
    unique: true,
    partialFilterExpression: { status: { $in: ['pending', 'approved'] } },
  },
);

organizerVerificationRequestSchema.index({ status: 1, submittedAt: -1, _id: -1 });

organizerVerificationRequestSchema.pre('save', function syncDigits() {
  if (this.isModified('phone')) {
    const digits = String(this.phone || '').replace(/\D/g, '');
    this.phoneDigits = digits || null;
  }
});

organizerVerificationRequestSchema.methods.toJSON = function toJSON() {
  const obj = this.toObject();
  delete obj.approvalTokenHash;
  delete obj.__v;
  return obj;
};

const OrganizerVerificationRequest = mongoose.model('OrganizerVerificationRequest', organizerVerificationRequestSchema);
OrganizerVerificationRequest.ORGANIZER_ROLES = ORGANIZER_ROLES;
OrganizerVerificationRequest.ID_PROOF_TYPES = ID_PROOF_TYPES;

module.exports = OrganizerVerificationRequest;
