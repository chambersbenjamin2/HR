const dayjs = require('dayjs');

/**
 * Count working days (Mon-Fri) between two ISO dates, inclusive.
 * Does not account for public holidays (add a holidays table if you need that).
 */
function countWorkingDays(startDate, endDate, halfDay) {
  let start = dayjs(startDate);
  const end = dayjs(endDate);
  if (end.isBefore(start)) return 0;

  let count = 0;
  let cursor = start;
  while (cursor.isBefore(end) || cursor.isSame(end, 'day')) {
    const dow = cursor.day(); // 0 = Sun, 6 = Sat
    if (dow !== 0 && dow !== 6) count += 1;
    cursor = cursor.add(1, 'day');
  }

  if (halfDay === 'start' || halfDay === 'end') {
    count -= 0.5;
  }

  return Math.max(count, 0);
}

function currentYear() {
  return dayjs().year();
}

function ensureBalanceRow(db, userId, leaveTypeId, year) {
  const existing = db
    .prepare('SELECT * FROM balances WHERE user_id = ? AND leave_type_id = ? AND year = ?')
    .get(userId, leaveTypeId, year);
  if (existing) return existing;

  const leaveType = db.prepare('SELECT * FROM leave_types WHERE id = ?').get(leaveTypeId);
  const allowance = leaveType ? leaveType.default_allowance_days : 0;

  db.prepare(
    'INSERT INTO balances (user_id, leave_type_id, year, allowance_days, used_days) VALUES (?, ?, ?, ?, 0)'
  ).run(userId, leaveTypeId, year, allowance);

  return db
    .prepare('SELECT * FROM balances WHERE user_id = ? AND leave_type_id = ? AND year = ?')
    .get(userId, leaveTypeId, year);
}

function serializeUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
    managerId: u.manager_id,
    active: !!u.active,
  };
}

module.exports = { countWorkingDays, currentYear, ensureBalanceRow, serializeUser };
