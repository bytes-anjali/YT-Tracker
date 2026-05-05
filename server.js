require('dotenv').config();
const express = require('express');
const cookieSession = require('cookie-session');
const path = require('path');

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
