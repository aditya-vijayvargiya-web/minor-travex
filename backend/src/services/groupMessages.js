const { GroupMessage, GroupMember, User } = require('../models');
const { badRequest, forbidden } = require('../utils/http');
const { access, displayName } = require('./groups');
const { msg } = require('../locales/messages');

const MAX_LEN = 1000;
const SPAM_DUPLICATE_WINDOW_MS = 10_000;

const SENSITIVE = [
  [{ test: (t) => /(?<!\d)(?:\+?91)?[6-9]\d{9}(?!\d)/.test(t.replace(/(?<=\d)[\s-]+(?=\d)/g, '')) }, 'phone'],
  [/\b[\w.-]{2,}@(?:upi|ok(?:axis|hdfcbank|icici|sbi)|ybl|paytm|ibl|axl|apl|ybl)\b/i, 'upi'],
  [/(?<!\d)(?:\d[ -]?){15}\d(?!\d)/, 'card'],
  [/\b[\w.+-]+@[\w-]+\.[\w.]+\b/, 'email'],
];

// Defense-in-depth redactor for live broadcasts and system messages.
function redactSensitiveText(input) {
  let text = String(input || '');
  text = text.replace(/(?<!\d)(?:\+?91[\s-]?)?[6-9]\d(?:[\s-]?\d){8}(?!\d)/g, '[redacted phone]');
  text = text.replace(/\b[\w.-]{2,}@(?:upi|ok(?:axis|hdfcbank|icici|sbi)|ybl|paytm|ibl|axl|apl)\b/gi, '[redacted UPI]');
  text = text.replace(/(?<!\d)(?:\d[ -]?){15}\d(?!\d)/g, '[redacted card]');
  text = text.replace(/\b[\w.+-]+@[\w-]+\.[\w.]+\b/g, '[redacted email]');
  return text;
}

const presentMessage = (m, me, authors, lang = 'en') => ({
  _id: m._id,
  kind: m.kind,
  body: m.hidden ? msg(lang, 'groups.removedByModerators') : m.body,
  hidden: Boolean(m.hidden),
  createdAt: m.createdAt,
  mine: me ? String(m.author) === String(me) : false,
  author: {
    role: m.authorRole,
    name: authors.get(String(m.author)) || (m.authorRole === 'organiser' ? 'Organiser' : 'Traveller'),
  },
});

async function authorNames(msgs, ctx) {
  const ids = [...new Set(msgs.map((m) => String(m.author)))];
  const users = await User.find({ _id: { $in: ids } }, 'name').lean();
  const map = new Map(users.map((u) => [String(u._id), displayName(u.name)]));
  if (ctx?.operator) map.set(String(ctx.operator.owner), ctx.operator.businessName);
  return map;
}

async function fetchGroupMessages({ user, departureId, after = null, before = null, limit = 50, lang = 'en' }) {
  const ctx = await access(user, departureId, { lang });
  const q = { group: ctx.group._id };
  const afterDate = after ? new Date(after) : null;
  const beforeDate = before ? new Date(before) : null;
  if (afterDate && !Number.isNaN(afterDate.getTime())) q.createdAt = { $gt: afterDate };
  else if (beforeDate && !Number.isNaN(beforeDate.getTime())) q.createdAt = { $lt: beforeDate };
  const cap = Math.min(Math.max(1, Number(limit) || 50), 100);
  const sortAsc = Boolean(q.createdAt?.$gt);
  let msgs = await GroupMessage.find(q).sort({ createdAt: sortAsc ? 1 : -1 }).limit(cap).lean();
  if (!sortAsc) msgs = msgs.reverse();
  const names = await authorNames(msgs, ctx);
  return {
    ctx,
    items: msgs.map((m) => presentMessage(m, user._id, names, lang)),
    hasMore: !sortAsc && msgs.length === cap,
    lastReadAt: ctx.member.lastReadAt,
    serverTime: new Date(),
  };
}

async function postGroupMessage({ user, departureId, body: rawBody, kind: rawKind, clientMessageId = '', lang = 'en' }) {
  const ctx = await access(user, departureId, { lang });
  const body = String(rawBody || '').trim();
  const kind = rawKind === 'announcement' ? 'announcement' : 'message';
  if (!body) throw badRequest(msg(lang, 'groups.writeMessageFirst'));
  if (body.length > MAX_LEN) throw badRequest(msg(lang, 'groups.messageMaxLen', { max: MAX_LEN }));
  if (kind === 'announcement' && ctx.role !== 'organiser') throw forbidden(msg(lang, 'groups.onlyOrganiserAnnounce'));

  const hit = SENSITIVE.find(([rx]) => rx.test(body));
  if (hit) {
    throw badRequest(msg(lang, 'groups.privacySensitive', { kind: msg(lang, `groups.sensitiveKinds.${hit[1]}`) }));
  }

  const cleanClientId = String(clientMessageId || '').trim().slice(0, 80);
  if (cleanClientId) {
    const existing = await GroupMessage.findOne({ group: ctx.group._id, author: user._id, clientMessageId: cleanClientId }).lean();
    if (existing) {
      const names = await authorNames([existing], ctx);
      return { ctx, message: presentMessage(existing, user._id, names, lang), rawDoc: existing, duplicate: true };
    }
  }

  // Anti-spam check: reject identical repeat spam within 10s
  const recentCutoff = new Date(Date.now() - SPAM_DUPLICATE_WINDOW_MS);
  const repeatSpam = await GroupMessage.findOne({
    group: ctx.group._id,
    author: user._id,
    body,
    createdAt: { $gte: recentCutoff },
  }).select('_id').lean();
  if (repeatSpam && !cleanClientId) {
    throw badRequest(msg(lang, 'groups.repeatSpamWait'));
  }

  try {
    const created = await GroupMessage.create({
      group: ctx.group._id,
      departure: ctx.dep._id,
      author: user._id,
      authorRole: ctx.role,
      kind,
      body,
      ...(cleanClientId ? { clientMessageId: cleanClientId } : {}),
    });
    await GroupMember.updateOne({ group: ctx.group._id, user: user._id }, { $set: { lastReadAt: created.createdAt } });
    const names = await authorNames([created], ctx);
    return { ctx, message: presentMessage(created, user._id, names, lang), rawDoc: created, duplicate: false };
  } catch (err) {
    if (err?.code === 11000 && cleanClientId) {
      const existing = await GroupMessage.findOne({ group: ctx.group._id, author: user._id, clientMessageId: cleanClientId }).lean();
      if (existing) {
        const names = await authorNames([existing], ctx);
        return { ctx, message: presentMessage(existing, user._id, names, lang), rawDoc: existing, duplicate: true };
      }
    }
    throw err;
  }
}

module.exports = {
  MAX_LEN,
  SENSITIVE,
  redactSensitiveText,
  presentMessage,
  authorNames,
  fetchGroupMessages,
  postGroupMessage,
};
