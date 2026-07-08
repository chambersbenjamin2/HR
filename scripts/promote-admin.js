// Promote an existing user (who has already logged in at least once) to admin.
// Usage: node scripts/promote-admin.js someone@company.com
require('dotenv').config();
const db = require('../db');

const email = process.argv[2];
if (!email) {
  console.error('Usage: node scripts/promote-admin.js <email>');
  process.exit(1);
}

const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
if (!user) {
  console.error(`No user found with email ${email}. They need to sign in at least once first.`);
  process.exit(1);
}

db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(user.id);
console.log(`${email} is now an admin.`);
