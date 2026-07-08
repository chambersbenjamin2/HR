require('dotenv').config();
const path = require('path');
const express = require('express');
const session = require('express-session');
const SQLiteStore = require('connect-sqlite3')(session);
const dayjs = require('dayjs');

const db = require('./db');
const { passport, requireAuth, requireRole } = require('./auth');
const { countWorkingDays, currentYear, ensureBalanceRow, serializeUser } = require('./helpers');
const { notifyManagerNewRequest, notifyEmployeeDecision } = require('./email');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.use(
  session({
    store: new SQLiteStore({ db: 'sessions.sqlite3', dir: path.join(__dirname, 'data') }),
    secret: process.env.SESSION_SECRET || 'dev-secret-change-me',
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 1000 * 60 * 60 * 24 * 7 },
  })
);
app.use(passport.initialize());
app.use(passport.session());

// ---------- Auth routes ----------

const DEV_LOGIN_ENABLED =
  process.env.DEV_LOGIN === 'true' || process.env.NODE_ENV !== 'production';

if (process.env.GOOGLE_CLIENT_ID) {
  app.get('/auth/google', passport.authenticate('google'));
  app.get(
    '/auth/google/callback',
    passport.authenticate('google', { failureRedirect: '/login.html' }),
    (req, res) => res.redirect('/')
  );
}

if (process.env.MICROSOFT_CLIENT_ID) {
  app.get('/auth/microsoft', passport.authenticate('microsoft'));
  app.get(
    '/auth/microsoft/callback',
    passport.authenticate('microsoft', { failureRedirect: '/login.html' }),
    (req, res) => res.redirect('/')
  );
}

// Dev-only login so the app can be tried before OAuth credentials exist.
// Disable in production by setting DEV_LOGIN=false (or NODE_ENV=production).
if (DEV_LOGIN_ENABLED) {
  app.post('/auth/dev-login', (req, res) => {
    const { email, name } = req.body;
    if (!email) return res.status(400).json({ error: 'email required' });

    let user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user) {
      const isInitialAdmin =
        process.env.INITIAL_ADMIN_EMAIL &&
        email.toLowerCase() === process.env.INITIAL_ADMIN_EMAIL.toLowerCase();
      const info = db
        .prepare('INSERT INTO users (email, name, role, sso_provider) VALUES (?, ?, ?, ?)')
        .run(email, name || email, isInitialAdmin ? 'admin' : 'employee', 'dev');
      user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
    }

    req.login(user, (err) => {
      if (err) return res.status(500).json({ error: 'login failed' });
      res.json({ ok: true, user: serializeUser(user) });
    });
  });
}

app.post('/auth/logout', (req, res) => {
  req.logout(() => res.json({ ok: true }));
});

app.get('/api/me', requireAuth, (req, res) => {
  res.json({ user: serializeUser(req.user), devLoginEnabled: DEV_LOGIN_ENABLED });
});

app.get('/api/config', (req, res) => {
  res.json({
    devLoginEnabled: DEV_LOGIN_ENABLED,
    googleEnabled: !!process.env.GOOGLE_CLIENT_ID,
    microsoftEnabled: !!process.env.MICROSOFT_CLIENT_ID,
  });
});

// ---------- Leave types ----------

app.get('/api/leave-types', requireAuth, (req, res) => {
  const types = db.prepare('SELECT * FROM leave_types WHERE active = 1 ORDER BY id').all();
  res.json({ leaveTypes: types });
});

// ---------- Balances ----------

app.get('/api/balances', requireAuth, (req, res) => {
  const year = Number(req.query.year) || currentYear();
  const types = db.prepare('SELECT * FROM leave_types WHERE active = 1').all();
  const balances = types.map((lt) => {
    const row = ensureBalanceRow(db, req.user.id, lt.id, year);
    return {
      leaveTypeId: lt.id,
      leaveTypeName: lt.name,
      color: lt.color,
      allowanceDays: row.allowance_days,
      usedDays: row.used_days,
      remainingDays: lt.default_allowance_days > 0 ? row.allowance_days - row.used_days : null,
    };
  });
  res.json({ year, balances });
});

// ---------- Leave requests ----------

app.get('/api/requests', requireAuth, (req, res) => {
  const scope = req.query.scope || 'mine';

  if (scope === 'team' && ['manager', 'admin'].includes(req.user.role)) {
    const rows = db
      .prepare(
        `SELECT lr.*, u.name as employee_name, u.email as employee_email, lt.name as leave_type_name, lt.color
         FROM leave_requests lr
         JOIN users u ON u.id = lr.user_id
         JOIN leave_types lt ON lt.id = lr.leave_type_id
         WHERE u.manager_id = ?
         ORDER BY lr.created_at DESC`
      )
      .all(req.user.id);
    return res.json({ requests: rows });
  }

  const rows = db
    .prepare(
      `SELECT lr.*, lt.name as leave_type_name, lt.color
       FROM leave_requests lr
       JOIN leave_types lt ON lt.id = lr.leave_type_id
       WHERE lr.user_id = ?
       ORDER BY lr.created_at DESC`
    )
    .all(req.user.id);
  res.json({ requests: rows });
});

app.post('/api/requests', requireAuth, async (req, res) => {
  const { leaveTypeId, startDate, endDate, halfDay, reason } = req.body;
  if (!leaveTypeId || !startDate || !endDate) {
    return res.status(400).json({ error: 'leaveTypeId, startDate, endDate are required' });
  }
  if (dayjs(endDate).isBefore(dayjs(startDate))) {
    return res.status(400).json({ error: 'endDate cannot be before startDate' });
  }

  const leaveType = db.prepare('SELECT * FROM leave_types WHERE id = ?').get(leaveTypeId);
  if (!leaveType) return res.status(400).json({ error: 'Invalid leave type' });

  const daysRequested = countWorkingDays(startDate, endDate, halfDay);
  if (daysRequested <= 0) {
    return res.status(400).json({ error: 'Date range contains no working days' });
  }

  const year = dayjs(startDate).year();
  if (leaveType.default_allowance_days > 0) {
    const balance = ensureBalanceRow(db, req.user.id, leaveType.id, year);
    const remaining = balance.allowance_days - balance.used_days;
    if (daysRequested > remaining) {
      return res.status(400).json({
        error: `Insufficient balance: requesting ${daysRequested} day(s), only ${remaining} remaining`,
      });
    }
  }

  const status = leaveType.requires_approval ? 'pending' : 'approved';

  const info = db
    .prepare(
      `INSERT INTO leave_requests (user_id, leave_type_id, start_date, end_date, days_requested, half_day, reason, status, decided_at, decided_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      req.user.id,
      leaveType.id,
      startDate,
      endDate,
      daysRequested,
      halfDay || null,
      reason || null,
      status,
      status === 'approved' ? dayjs().toISOString() : null,
      status === 'approved' ? req.user.id : null
    );

  if (status === 'approved' && leaveType.default_allowance_days > 0) {
    db.prepare(
      'UPDATE balances SET used_days = used_days + ? WHERE user_id = ? AND leave_type_id = ? AND year = ?'
    ).run(daysRequested, req.user.id, leaveType.id, year);
  }

  const request = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(info.lastInsertRowid);

  if (status === 'pending' && req.user.manager_id) {
    const manager = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.manager_id);
    notifyManagerNewRequest(manager, req.user, request, leaveType.name).catch(() => {});
  }

  res.status(201).json({ request });
});

app.post('/api/requests/:id/cancel', requireAuth, (req, res) => {
  const request = db
    .prepare('SELECT * FROM leave_requests WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user.id);
  if (!request) return res.status(404).json({ error: 'Not found' });
  if (!['pending', 'approved'].includes(request.status)) {
    return res.status(400).json({ error: 'Cannot cancel this request' });
  }

  if (request.status === 'approved') {
    const leaveType = db.prepare('SELECT * FROM leave_types WHERE id = ?').get(request.leave_type_id);
    if (leaveType.default_allowance_days > 0) {
      const year = dayjs(request.start_date).year();
      db.prepare(
        'UPDATE balances SET used_days = used_days - ? WHERE user_id = ? AND leave_type_id = ? AND year = ?'
      ).run(request.days_requested, req.user.id, leaveType.id, year);
    }
  }

  db.prepare("UPDATE leave_requests SET status = 'cancelled' WHERE id = ?").run(request.id);
  res.json({ ok: true });
});

function decideRequest(req, res, decision) {
  const request = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(req.params.id);
  if (!request) return res.status(404).json({ error: 'Not found' });

  const employee = db.prepare('SELECT * FROM users WHERE id = ?').get(request.user_id);
  const isEmployeesManager = employee && employee.manager_id === req.user.id;
  if (!isEmployeesManager && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Only the employee\'s manager (or an admin) can decide this request' });
  }
  if (request.status !== 'pending') {
    return res.status(400).json({ error: 'Request has already been decided' });
  }

  const { comment } = req.body || {};
  const status = decision === 'approve' ? 'approved' : 'rejected';

  db.prepare(
    "UPDATE leave_requests SET status = ?, manager_comment = ?, decided_by = ?, decided_at = datetime('now') WHERE id = ?"
  ).run(status, comment || null, req.user.id, request.id);

  if (status === 'approved') {
    const leaveType = db.prepare('SELECT * FROM leave_types WHERE id = ?').get(request.leave_type_id);
    if (leaveType.default_allowance_days > 0) {
      const year = dayjs(request.start_date).year();
      ensureBalanceRow(db, request.user_id, leaveType.id, year);
      db.prepare(
        'UPDATE balances SET used_days = used_days + ? WHERE user_id = ? AND leave_type_id = ? AND year = ?'
      ).run(request.days_requested, request.user_id, leaveType.id, year);
    }
  }

  const leaveType = db.prepare('SELECT * FROM leave_types WHERE id = ?').get(request.leave_type_id);
  notifyEmployeeDecision(employee, request, leaveType.name, status, comment).catch(() => {});

  res.json({ ok: true, status });
}

app.post('/api/requests/:id/approve', requireAuth, (req, res) => decideRequest(req, res, 'approve'));
app.post('/api/requests/:id/reject', requireAuth, (req, res) => decideRequest(req, res, 'reject'));

// ---------- Team calendar ----------

app.get('/api/calendar', requireAuth, (req, res) => {
  const month = req.query.month || dayjs().format('YYYY-MM');
  const start = dayjs(`${month}-01`).startOf('month').format('YYYY-MM-DD');
  const end = dayjs(`${month}-01`).endOf('month').format('YYYY-MM-DD');

  // Employees see their team (peers under the same manager); managers/admins see direct reports.
  let teamUserIds;
  if (req.user.role === 'admin') {
    teamUserIds = db.prepare('SELECT id FROM users WHERE active = 1').all().map((r) => r.id);
  } else if (req.user.role === 'manager') {
    teamUserIds = db
      .prepare('SELECT id FROM users WHERE manager_id = ? OR id = ?')
      .all(req.user.id, req.user.id)
      .map((r) => r.id);
  } else {
    teamUserIds = db
      .prepare(
        'SELECT id FROM users WHERE manager_id = (SELECT manager_id FROM users WHERE id = ?) OR id = ?'
      )
      .all(req.user.id, req.user.id)
      .map((r) => r.id);
  }

  if (teamUserIds.length === 0) return res.json({ month, events: [] });

  const placeholders = teamUserIds.map(() => '?').join(',');
  const rows = db
    .prepare(
      `SELECT lr.*, u.name as employee_name, lt.name as leave_type_name, lt.color
       FROM leave_requests lr
       JOIN users u ON u.id = lr.user_id
       JOIN leave_types lt ON lt.id = lr.leave_type_id
       WHERE lr.status = 'approved'
         AND lr.user_id IN (${placeholders})
         AND lr.start_date <= ? AND lr.end_date >= ?`
    )
    .all(...teamUserIds, end, start);

  res.json({ month, events: rows });
});

// ---------- Admin ----------

app.get('/api/admin/users', requireRole('admin', 'manager'), (req, res) => {
  const rows = db
    .prepare(
      `SELECT u.*, m.name as manager_name FROM users u LEFT JOIN users m ON m.id = u.manager_id ORDER BY u.name`
    )
    .all();
  res.json({ users: rows.map(serializeUser).map((u, i) => ({ ...u, managerName: rows[i].manager_name })) });
});

app.post('/api/admin/users/:id', requireRole('admin'), (req, res) => {
  const { role, managerId, active } = req.body;
  const fields = [];
  const values = [];
  if (role !== undefined) {
    fields.push('role = ?');
    values.push(role);
  }
  if (managerId !== undefined) {
    fields.push('manager_id = ?');
    values.push(managerId || null);
  }
  if (active !== undefined) {
    fields.push('active = ?');
    values.push(active ? 1 : 0);
  }
  if (fields.length === 0) return res.status(400).json({ error: 'No fields to update' });

  values.push(req.params.id);
  db.prepare(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`).run(...values);
  res.json({ ok: true });
});

app.post('/api/admin/users/:id/balances', requireRole('admin'), (req, res) => {
  const { leaveTypeId, year, allowanceDays } = req.body;
  const y = year || currentYear();
  ensureBalanceRow(db, req.params.id, leaveTypeId, y);
  db.prepare(
    'UPDATE balances SET allowance_days = ? WHERE user_id = ? AND leave_type_id = ? AND year = ?'
  ).run(allowanceDays, req.params.id, leaveTypeId, y);
  res.json({ ok: true });
});

app.get('/api/admin/leave-types', requireRole('admin'), (req, res) => {
  res.json({ leaveTypes: db.prepare('SELECT * FROM leave_types ORDER BY id').all() });
});

app.post('/api/admin/leave-types', requireRole('admin'), (req, res) => {
  const { name, color, defaultAllowanceDays, requiresApproval } = req.body;
  if (!name) return res.status(400).json({ error: 'name is required' });
  const info = db
    .prepare(
      'INSERT INTO leave_types (name, color, default_allowance_days, requires_approval) VALUES (?, ?, ?, ?)'
    )
    .run(name, color || '#4f7cff', defaultAllowanceDays || 0, requiresApproval ? 1 : 0);
  res.status(201).json({ id: info.lastInsertRowid });
});

app.listen(PORT, () => {
  console.log(`HR Holiday Tracker running at ${process.env.BASE_URL || `http://localhost:${PORT}`}`);
});
