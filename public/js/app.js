let currentUser = null;
let leaveTypes = [];
let calendarMonth = new Date().toISOString().slice(0, 7); // YYYY-MM

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  if (res.status === 401) {
    window.location.href = '/login.html';
    throw new Error('not authenticated');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function badge(status) {
  return `<span class="badge badge-${status}">${status}</span>`;
}

function fmtDate(d) {
  return new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

// ---------- Tabs ----------

document.getElementById('tabs').addEventListener('click', (e) => {
  const btn = e.target.closest('.tab');
  if (!btn) return;
  document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
  document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
  btn.classList.add('active');
  document.getElementById(`panel-${btn.dataset.tab}`).classList.add('active');

  if (btn.dataset.tab === 'calendar') loadCalendar();
  if (btn.dataset.tab === 'approvals') loadApprovals();
  if (btn.dataset.tab === 'admin') loadAdmin();
});

// ---------- Bootstrap ----------

async function init() {
  const me = await api('/api/me');
  currentUser = me.user;

  document.getElementById('user-box').innerHTML = `
    <span>${currentUser.name} (${currentUser.role})</span>
    <button id="logout-btn">Sign out</button>
  `;
  document.getElementById('logout-btn').addEventListener('click', async () => {
    await api('/auth/logout', { method: 'POST' });
    window.location.href = '/login.html';
  });

  if (['manager', 'admin'].includes(currentUser.role)) {
    document.getElementById('tab-approvals').classList.remove('hidden');
  }
  if (currentUser.role === 'admin') {
    document.getElementById('tab-admin').classList.remove('hidden');
  }

  const lt = await api('/api/leave-types');
  leaveTypes = lt.leaveTypes;
  const select = document.getElementById('leave-type');
  select.innerHTML = leaveTypes.map((t) => `<option value="${t.id}">${t.name}</option>`).join('');

  await loadBalances();
  await loadRequests();
}

// ---------- My requests ----------

async function loadBalances() {
  const data = await api('/api/balances');
  document.getElementById('balance-year').textContent = data.year;
  const box = document.getElementById('balances-list');
  box.innerHTML = data.balances
    .map(
      (b) => `
      <div class="balance-row">
        <span><span class="cal-dot" style="background:${b.color};display:inline-block"></span> ${b.leaveTypeName}</span>
        <span>${b.remainingDays === null ? 'Unlimited' : `${b.remainingDays} / ${b.allowanceDays} days left`}</span>
      </div>`
    )
    .join('');
}

async function loadRequests() {
  const data = await api('/api/requests?scope=mine');
  const tbody = document.querySelector('#requests-table tbody');
  tbody.innerHTML = data.requests
    .map(
      (r) => `
      <tr>
        <td>${r.leave_type_name}</td>
        <td>${fmtDate(r.start_date)} → ${fmtDate(r.end_date)}</td>
        <td>${r.days_requested}</td>
        <td>${badge(r.status)}</td>
        <td>${r.reason || ''}</td>
        <td>${
          ['pending', 'approved'].includes(r.status)
            ? `<button class="small-btn" onclick="cancelRequest(${r.id})">Cancel</button>`
            : ''
        }</td>
      </tr>`
    )
    .join('');
}

async function cancelRequest(id) {
  if (!confirm('Cancel this request?')) return;
  await api(`/api/requests/${id}/cancel`, { method: 'POST' });
  await Promise.all([loadRequests(), loadBalances()]);
}

document.getElementById('request-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errorEl = document.getElementById('request-error');
  errorEl.textContent = '';

  const body = {
    leaveTypeId: Number(document.getElementById('leave-type').value),
    startDate: document.getElementById('start-date').value,
    endDate: document.getElementById('end-date').value,
    halfDay: document.getElementById('half-day').value || null,
    reason: document.getElementById('reason').value,
  };

  try {
    await api('/api/requests', { method: 'POST', body: JSON.stringify(body) });
    e.target.reset();
    await Promise.all([loadRequests(), loadBalances()]);
  } catch (err) {
    errorEl.textContent = err.message;
  }
});

// ---------- Calendar ----------

function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return d.toISOString().slice(0, 7);
}

async function loadCalendar() {
  const data = await api(`/api/calendar?month=${calendarMonth}`);
  const [y, m] = calendarMonth.split('-').map(Number);
  document.getElementById('cal-month-label').textContent = new Date(y, m - 1, 1).toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
  });

  const list = document.getElementById('calendar-list');
  if (data.events.length === 0) {
    list.innerHTML = `<p class="muted">No approved leave this month.</p>`;
    return;
  }
  list.innerHTML = data.events
    .map(
      (ev) => `
      <div class="cal-event">
        <span class="cal-dot" style="background:${ev.color}"></span>
        <strong>${ev.employee_name}</strong>
        <span class="muted">${ev.leave_type_name}, ${fmtDate(ev.start_date)} → ${fmtDate(ev.end_date)}</span>
      </div>`
    )
    .join('');
}

document.getElementById('cal-prev').addEventListener('click', () => {
  calendarMonth = shiftMonth(calendarMonth, -1);
  loadCalendar();
});
document.getElementById('cal-next').addEventListener('click', () => {
  calendarMonth = shiftMonth(calendarMonth, 1);
  loadCalendar();
});

// ---------- Approvals ----------

async function loadApprovals() {
  const data = await api('/api/requests?scope=team');
  const tbody = document.querySelector('#approvals-table tbody');
  tbody.innerHTML = data.requests
    .map(
      (r) => `
      <tr>
        <td>${r.employee_name}</td>
        <td>${r.leave_type_name}</td>
        <td>${fmtDate(r.start_date)} → ${fmtDate(r.end_date)}</td>
        <td>${r.days_requested}</td>
        <td>${r.reason || ''}</td>
        <td>${badge(r.status)}</td>
        <td>${
          r.status === 'pending'
            ? `<button class="small-btn approve" onclick="decide(${r.id}, 'approve')">Approve</button>
               <button class="small-btn reject" onclick="decide(${r.id}, 'reject')">Reject</button>`
            : ''
        }</td>
      </tr>`
    )
    .join('');
}

async function decide(id, action) {
  let comment = '';
  if (action === 'reject') {
    comment = prompt('Optional comment for the employee:') || '';
  }
  await api(`/api/requests/${id}/${action}`, { method: 'POST', body: JSON.stringify({ comment }) });
  await loadApprovals();
}

// ---------- Admin ----------

async function loadAdmin() {
  const [usersData, typesData] = await Promise.all([
    api('/api/admin/users'),
    api('/api/admin/leave-types'),
  ]);

  document.querySelector('#admin-users-table tbody').innerHTML = usersData.users
    .map(
      (u) => `
      <tr>
        <td>${u.name}</td>
        <td>${u.email}</td>
        <td>
          <select onchange="updateUser(${u.id}, {role: this.value})">
            ${['employee', 'manager', 'admin']
              .map((r) => `<option value="${r}" ${r === u.role ? 'selected' : ''}>${r}</option>`)
              .join('')}
          </select>
        </td>
        <td>
          <select onchange="updateUser(${u.id}, {managerId: this.value ? Number(this.value) : null})">
            <option value="">—</option>
            ${usersData.users
              .filter((m) => m.id !== u.id)
              .map(
                (m) =>
                  `<option value="${m.id}" ${m.id === u.managerId ? 'selected' : ''}>${m.name}</option>`
              )
              .join('')}
          </select>
        </td>
        <td><input type="checkbox" ${u.active ? 'checked' : ''} onchange="updateUser(${u.id}, {active: this.checked})" /></td>
      </tr>`
    )
    .join('');

  document.querySelector('#admin-leave-types-table tbody').innerHTML = typesData.leaveTypes
    .map(
      (t) => `
      <tr>
        <td><span class="cal-dot" style="background:${t.color};display:inline-block"></span> ${t.name}</td>
        <td>${t.default_allowance_days || 'Unlimited'}</td>
        <td>${t.requires_approval ? 'Yes' : 'No'}</td>
      </tr>`
    )
    .join('');
}

async function updateUser(id, patch) {
  await api(`/api/admin/users/${id}`, { method: 'POST', body: JSON.stringify(patch) });
  await loadAdmin();
}

document.getElementById('leave-type-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  await api('/api/admin/leave-types', {
    method: 'POST',
    body: JSON.stringify({
      name: document.getElementById('lt-name').value,
      defaultAllowanceDays: Number(document.getElementById('lt-allowance').value) || 0,
      requiresApproval: document.getElementById('lt-approval').checked,
    }),
  });
  e.target.reset();
  await loadAdmin();
});

init();
