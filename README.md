# HR Holiday Tracker

A self-hosted web app for tracking employee holiday/leave, letting employees submit requests, and routing them to their manager for approval.

## Features

- **Sign in with Google or Microsoft** (your company SSO) — no separate passwords to manage.
- **Leave requests** — employees pick a leave type and date range; working days are calculated automatically (weekends excluded, half-days supported).
- **Manager approval** — each employee has a manager on file; requests go to that manager's Approvals tab. Admins can approve/reject anyone's request too.
- **Balance tracking** — per leave type, per year, with automatic deduction on approval and restoration on cancellation.
- **Team calendar** — a month view of everyone's approved leave (managers see their reports, employees see their peers, admins see everyone).
- **Multiple leave types** — Holiday, Sick, Unpaid, and Other ship by default; admins can add more and mark whether each needs approval.
- **Email notifications** — managers are emailed when a request comes in; employees are emailed when it's approved or rejected.

## 1. Install and run locally

Requires Node.js 18+.

```bash
cd hr-holiday-tracker
npm install
cp .env.example .env
npm start
```

The app runs at `http://localhost:3000`. Data is stored in a local SQLite file at `data/hr.sqlite3` — no external database needed.

### Try it before setting up SSO

Until you add OAuth credentials, the login page shows a **dev login** (email + name, no password) so you can click around, submit requests, and test approvals as different users. Set `DEV_LOGIN=false` in `.env` (or `NODE_ENV=production`) to disable it once real SSO is working — leave it enabled and anyone could sign in as anyone.

## 2. Set the first admin

In `.env`, set `INITIAL_ADMIN_EMAIL` to your own work email. The first time that email signs in (via dev login or real SSO), it's automatically made an admin. Admins can then use the **Admin** tab to:
- Set everyone's manager (this is what routes approvals to the right person)
- Promote other users to manager/admin
- Add or edit leave types and allowances

If you forget to set `INITIAL_ADMIN_EMAIL` before someone signs in, promote them afterward from the command line:

```bash
npm run promote-admin -- someone@company.com
```

## 3. Set up Google Sign-In

1. Go to the [Google Cloud Console](https://console.cloud.google.com/apis/credentials) and create (or pick) a project.
2. Configure the OAuth consent screen (internal, if this is only for your Google Workspace org).
3. Create an **OAuth client ID** of type "Web application".
4. Add an authorized redirect URI: `https://your-domain.com/auth/google/callback` (use `http://localhost:3000/auth/google/callback` for local testing).
5. Copy the Client ID and Client Secret into `.env`:
   ```
   GOOGLE_CLIENT_ID=...
   GOOGLE_CLIENT_SECRET=...
   ```
6. Restart the app. A "Continue with Google" button appears on the login page automatically.

## 4. Set up Microsoft Sign-In (Azure AD / Entra ID)

1. Go to the [Azure Portal](https://portal.azure.com) → **App registrations** → **New registration**.
2. Set the redirect URI (platform: Web) to `https://your-domain.com/auth/microsoft/callback` (or the localhost equivalent).
3. Under **Certificates & secrets**, create a new client secret.
4. Under **API permissions**, ensure `User.Read` (delegated) is granted.
5. Copy values into `.env`:
   ```
   MICROSOFT_CLIENT_ID=...
   MICROSOFT_CLIENT_SECRET=...
   MICROSOFT_TENANT=your-tenant-id   # or "common" for any org/personal account
   ```
6. Restart the app. A "Continue with Microsoft" button appears automatically.

## 5. Set up email notifications

Fill in the SMTP block in `.env` with your provider's details (Google Workspace, Microsoft 365, SendGrid, Postmark, etc. all work):

```
SMTP_HOST=smtp.yourprovider.com
SMTP_PORT=587
SMTP_USER=hr@yourcompany.com
SMTP_PASS=...
SMTP_FROM="HR Holidays <hr@yourcompany.com>"
```

If `SMTP_HOST` is left blank, the app logs what it would have sent to the console instead of failing.

## 6. Deploying

This is a standard Node.js + Express app, so it runs on any host that supports Node (a VM, Render, Railway, Fly.io, an internal server, etc.):

1. Set all the `.env` values as real environment variables on the host (don't commit `.env`).
2. Set `BASE_URL` to your real HTTPS domain — this is used to build the OAuth callback URLs, so it must match what you registered with Google/Microsoft.
3. Set `NODE_ENV=production` so the dev login is disabled.
4. Put the app behind HTTPS (a reverse proxy like nginx/Caddy, or your host's built-in TLS) — required for OAuth and for cookies to work correctly in production.
5. Run `npm install --production && npm start`, or use a process manager (pm2, systemd, or your host's equivalent) to keep it running.
6. The SQLite file in `data/` is your entire database — back it up regularly, or swap in a hosted Postgres/MySQL later if you outgrow SQLite (the `db.js` file is the only place that would need to change).

## How roles work

- **employee** — can submit/cancel their own requests, see their balances, and see their team's calendar.
- **manager** — everything an employee can do, plus an Approvals tab showing requests from anyone whose "Manager" (set in Admin) is them.
- **admin** — everything a manager can do, plus the Admin tab: assign managers, change roles, adjust balances, and manage leave types.

A user becomes a manager simply by having at least one other employee's "Manager" field point to them (set this in the Admin tab) — no separate manager account type is required, though you can also explicitly set someone's role to "manager" for clarity.

## Limitations to know about

- Working-day calculation excludes weekends but does not know your company's public holiday calendar — extend `helpers.js` (`countWorkingDays`) if you want that.
- SQLite is great for a single server; if you need multiple app instances behind a load balancer, move to Postgres.
- The session store is also SQLite-backed (`data/sessions.sqlite3`), so sessions survive restarts on the same host.
