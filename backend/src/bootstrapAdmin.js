const { connectDB, disconnectDB } = require('./config/db');
const { User } = require('./models');
const { isEmail } = require('./utils/text');
const { recordAudit } = require('./services/audit');
const { dispatchWelcomeEmail } = require('./services/accountNotifications');

// Idempotent admin bootstrap: creates or promotes an admin from env vars or CLI arguments.
// Never creates a hardcoded public demo password.
async function bootstrapAdmin({ email, password, name = 'TraveX Administrator' } = {}) {
  if (!email || !password) return null;
  if (!isEmail(email)) throw new Error('Admin bootstrap email is invalid');
  if (String(password).length < 10) throw new Error('Admin bootstrap password must be at least 10 characters');

  const normalized = String(email).toLowerCase().trim();
  let user = await User.findOne({ email: normalized }).select('+passwordHash');
  const isNewAdmin = !user;
  if (user) {
    const passMatches = user.passwordHash
      ? await user.comparePassword(String(password)).catch(() => false)
      : false;
    const needsSave = user.role !== 'admin' || user.status !== 'active' || user.isDemo !== false || !passMatches;
    if (!needsSave) return user;
    user.role = 'admin';
    user.status = 'active';
    user.isDemo = false;
    if (!passMatches) user.passwordHash = String(password);
    await user.save();
  } else {
    user = await User.create({
      name: String(name).trim() || 'TraveX Administrator',
      email: normalized,
      passwordHash: String(password),
      role: 'admin',
      isDemo: false,
    });
  }
  await recordAudit({
    actor: user,
    action: 'admin.bootstrap',
    targetType: 'user',
    targetId: user._id,
    summary: `Bootstrapped administrator account ${user.email}`,
  });
  if (isNewAdmin) {
    await dispatchWelcomeEmail(user, { method: 'admin_bootstrap' }).catch(() => {});
  }
  return user;
}

async function bootstrapAdminFromEnv({ log = console.log } = {}) {
  const email = process.env.ADMIN_BOOTSTRAP_EMAIL;
  const password = process.env.ADMIN_BOOTSTRAP_PASSWORD;
  if (!email || !password) return null;
  const user = await bootstrapAdmin({
    email,
    password,
    name: process.env.ADMIN_BOOTSTRAP_NAME || 'TraveX Administrator',
  });
  if (user) log(`[admin] bootstrapped ${user.email}`);
  return user;
}

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true });
  const [email, password, ...rest] = process.argv.slice(2);
  const name = rest.join(' ') || process.env.ADMIN_BOOTSTRAP_NAME || 'TraveX Administrator';
  const targetEmail = email || process.env.ADMIN_BOOTSTRAP_EMAIL;
  const targetPassword = password || process.env.ADMIN_BOOTSTRAP_PASSWORD;

  if (!targetEmail || !targetPassword) {
    console.error('Usage: npm run bootstrap-admin --prefix backend -- <email> <password> [name]');
    console.error('Or set ADMIN_BOOTSTRAP_EMAIL and ADMIN_BOOTSTRAP_PASSWORD in backend/.env');
    process.exit(1);
  }

  connectDB()
    .then(() => bootstrapAdmin({ email: targetEmail, password: targetPassword, name }))
    .then((u) => {
      console.log(`[admin] ready: ${u.email} (role: ${u.role})`);
      return disconnectDB();
    })
    .catch((err) => {
      console.error(`[admin] bootstrap failed: ${err.message}`);
      process.exit(1);
    });
}

module.exports = { bootstrapAdmin, bootstrapAdminFromEnv };
