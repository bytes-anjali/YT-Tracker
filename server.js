require('dotenv').config();
const express = require('express');
const cookieSession = require('cookie-session');
const path = require('path');

// ── Startup env-var validation ────────────────────────────────────────────────
const REQUIRED_ENV = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'SESSION_SECRET'];
const missingEnv = REQUIRED_ENV.filter((k) => !process.env[k]);
if (missingEnv.length) {
  console.error(`[startup] Missing required environment variables: ${missingEnv.join(', ')}`);
  console.error('[startup] Copy .env.example → .env and fill in the values.');
  process.exit(1);
}
if (!process.env.GOOGLE_REDIRECT_URI) {
  console.warn('[startup] GOOGLE_REDIRECT_URI is not set — will be derived from each incoming request.');
  console.warn('[startup] Make sure your deployed URL is registered in Google Cloud Console → Authorized redirect URIs.');
}

const authRoutes = require('./routes/auth');
const analyticsRoutes = require('./routes/analytics');

const app = express();

// Trust reverse-proxy headers (Render, Vercel, etc.)
app.set('trust proxy', 1);

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.use(
  cookieSession({
    name: 'yt_session',
    keys: [process.env.SESSION_SECRET || 'dev-secret-change-in-production'],
    maxAge: 24 * 60 * 60 * 1000, // 24 h
    secure: process.env.NODE_ENV === 'production',
    httpOnly: true,
    sameSite: 'lax',
  })
);

app.use('/auth', authRoutes);
app.use('/api', analyticsRoutes);

// Serve the SPA for all other routes
app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`YT Tracker → http://localhost:${PORT}`);
});

module.exports = app; // Required for Vercel serverless entry
