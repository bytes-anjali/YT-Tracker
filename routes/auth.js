const express = require('express');
const { google } = require('googleapis');

const router = express.Router();

const SCOPES = [
  'https://www.googleapis.com/auth/youtube.readonly',
  'https://www.googleapis.com/auth/yt-analytics.readonly',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/userinfo.email',
];

// Use the explicit env var when set; otherwise derive from the live request so
// the app works on any deployment host without extra configuration.
// The derived URI must still be registered in Google Cloud Console.
function getRedirectUri(req) {
  if (process.env.GOOGLE_REDIRECT_URI) return process.env.GOOGLE_REDIRECT_URI;
  const proto = req.headers['x-forwarded-proto'] || req.protocol;
  return `${proto}://${req.get('host')}/auth/google/callback`;
}

function createOAuth2Client(redirectUri) {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    redirectUri
  );
}

// Step 1 — redirect user to Google's consent screen
router.get('/google', (req, res) => {
  const redirectUri = getRedirectUri(req);
  const client = createOAuth2Client(redirectUri);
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

  // Must use the same redirectUri that was used to generate the auth URL
  const redirectUri = getRedirectUri(req);
  const client = createOAuth2Client(redirectUri);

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
