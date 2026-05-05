const express = require('express');
const { google } = require('googleapis');

const router = express.Router();

const SCOPES = [
  'https://www.googleapis.com/auth/youtube.readonly',
  'https://www.googleapis.com/auth/yt-analytics.readonly',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/userinfo.email',
];

function createOAuth2Client() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
}

// Step 1 — redirect user to Google's consent screen
router.get('/google', (_req, res) => {
  const client = createOAuth2Client();
  const url = client.generateAuthUrl({
    access_type: 'offline',
    scope: SCOPES,
    prompt: 'consent', // force refresh_token on every auth
  });
  res.redirect(url);
});

// Step 2 — Google redirects here with an auth code
router.get('/google/callback', async (req, res) => {
  const { code, error } = req.query;

  if (error) {
    return res.redirect(`/?auth_error=${encodeURIComponent(error)}`);
  }
  if (!code) {
    return res.redirect('/?auth_error=missing_code');
  }

  const client = createOAuth2Client();

  try {
    const { tokens } = await client.getToken(code);
    client.setCredentials(tokens);

    // Fetch basic user profile
    const oauth2 = google.oauth2({ version: 'v2', auth: client });
    const { data: profile } = await oauth2.userinfo.get();

    // Store tokens + user info in the signed cookie session (server-side only)
    req.session.tokens = tokens;
    req.session.user = {
      name: profile.name,
      email: profile.email,
      picture: profile.picture,
    };

    res.redirect('/');
  } catch (err) {
    console.error('OAuth callback error:', err.message);
    res.redirect('/?auth_error=token_exchange_failed');
  }
});

// Returns auth state to the frontend — never exposes tokens
router.get('/status', (req, res) => {
  res.json({
    authenticated: !!(req.session && req.session.tokens),
    user: req.session?.user ?? null,
  });
});

// Logout — clear cookie session
router.post('/logout', (req, res) => {
  req.session = null;
  res.json({ success: true });
});

module.exports = router;
