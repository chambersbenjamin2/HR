const passport = require('passport');
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const MicrosoftStrategy = require('passport-microsoft').Strategy;
const db = require('./db');

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';

function findOrCreateUser({ email, name, provider, ssoId }) {
  let user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);

  if (!user) {
    const isInitialAdmin =
      process.env.INITIAL_ADMIN_EMAIL &&
      email.toLowerCase() === process.env.INITIAL_ADMIN_EMAIL.toLowerCase();

    const info = db
      .prepare(
        'INSERT INTO users (email, name, role, sso_provider, sso_id) VALUES (?, ?, ?, ?, ?)'
      )
      .run(email, name, isInitialAdmin ? 'admin' : 'employee', provider, ssoId);

    user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
  } else if (!user.sso_provider) {
    // Link SSO identity to a pre-existing (e.g. admin-created) user record.
    db.prepare('UPDATE users SET sso_provider = ?, sso_id = ? WHERE id = ?').run(
      provider,
      ssoId,
      user.id
    );
    user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  }

  return user;
}

if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
  passport.use(
    new GoogleStrategy(
      {
        clientID: process.env.GOOGLE_CLIENT_ID,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET,
        callbackURL: `${BASE_URL}/auth/google/callback`,
        scope: ['profile', 'email'],
      },
      (accessToken, refreshToken, profile, done) => {
        try {
          const email = profile.emails && profile.emails[0] && profile.emails[0].value;
          if (!email) return done(new Error('No email returned from Google'));
          const user = findOrCreateUser({
            email,
            name: profile.displayName || email,
            provider: 'google',
            ssoId: profile.id,
          });
          done(null, user);
        } catch (err) {
          done(err);
        }
      }
    )
  );
}

if (process.env.MICROSOFT_CLIENT_ID && process.env.MICROSOFT_CLIENT_SECRET) {
  passport.use(
    new MicrosoftStrategy(
      {
        clientID: process.env.MICROSOFT_CLIENT_ID,
        clientSecret: process.env.MICROSOFT_CLIENT_SECRET,
        callbackURL: `${BASE_URL}/auth/microsoft/callback`,
        tenant: process.env.MICROSOFT_TENANT || 'common',
        scope: ['user.read'],
      },
      (accessToken, refreshToken, profile, done) => {
        try {
          const email =
            profile.emails && profile.emails[0] && profile.emails[0].value
              ? profile.emails[0].value
              : profile._json && profile._json.mail;
          if (!email) return done(new Error('No email returned from Microsoft'));
          const user = findOrCreateUser({
            email,
            name: profile.displayName || email,
            provider: 'microsoft',
            ssoId: profile.id,
          });
          done(null, user);
        } catch (err) {
          done(err);
        }
      }
    )
  );
}

passport.serializeUser((user, done) => done(null, user.id));
passport.deserializeUser((id, done) => {
  try {
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    done(null, user || false);
  } catch (err) {
    done(err);
  }
});

function requireAuth(req, res, next) {
  if (req.isAuthenticated && req.isAuthenticated()) return next();
  return res.status(401).json({ error: 'Not authenticated' });
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.isAuthenticated || !req.isAuthenticated()) {
      return res.status(401).json({ error: 'Not authenticated' });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    next();
  };
}

module.exports = { passport, requireAuth, requireRole };
