const express = require('express');
const { google } = require('googleapis');

const router = express.Router();

function createOAuth2Client(tokens, req) {
  const client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
  client.setCredentials(tokens);

  // Persist any refreshed tokens back into the cookie session
  client.on('tokens', (refreshed) => {
    req.session.tokens = { ...req.session.tokens, ...refreshed };
  });

  return client;
}

function requireAuth(req, res, next) {
  if (!req.session?.tokens) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  next();
}

// GET /api/channels — list all YouTube channels the user owns
router.get('/channels', requireAuth, async (req, res) => {
  const auth = createOAuth2Client(req.session.tokens, req);
  const youtube = google.youtube({ version: 'v3', auth });

  try {
    const response = await youtube.channels.list({
      part: ['snippet', 'statistics'],
      mine: true,
      maxResults: 50,
    });

    const items = response.data.items ?? [];

    const channels = items.map((ch) => ({
      id: ch.id,
      title: ch.snippet.title,
      thumbnail: ch.snippet.thumbnails?.default?.url ?? null,
      subscriberCount: parseInt(ch.statistics?.subscriberCount ?? 0, 10),
    }));

    res.json({ channels });
  } catch (err) {
    console.error('channels.list error:', err.message);
    const status = err.status === 401 || err.code === 401 ? 401 : 500;
    res.status(status).json({ error: err.message ?? 'Failed to fetch channels' });
  }
});

// POST /api/analytics — compute MTD metrics for the supplied channels + goals
router.post('/analytics', requireAuth, async (req, res) => {
  const { channels } = req.body;

  if (!Array.isArray(channels) || channels.length === 0) {
    return res.status(400).json({ error: 'channels array is required' });
  }

  const auth = createOAuth2Client(req.session.tokens, req);
  const ytAnalytics = google.youtubeAnalytics({ version: 'v2', auth });

  // Date math — all times treated as calendar days in the server's timezone.
  // For accurate per-timezone results set TZ env var or adjust to user locale.
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth(); // 0-indexed
  const daysElapsed = now.getDate(); // day-of-month = days elapsed so far (incl. today)
  const totalDays = new Date(year, month + 1, 0).getDate();
  const remainingDays = totalDays - daysElapsed; // days remaining after today

  const startDate = `${year}-${String(month + 1).padStart(2, '0')}-01`;
  const endDate = now.toISOString().split('T')[0];

  const settled = await Promise.allSettled(
    channels.map(async ({ id, title, goal }) => {
      const goalNum = Math.max(0, parseInt(goal, 10) || 0);

      const response = await ytAnalytics.reports.query({
        ids: `channel==${id}`,
        startDate,
        endDate,
        metrics: 'views',
      });

      const mtdViews = response.data.rows?.[0]?.[0] ?? 0;

      const currentRunRate = daysElapsed > 0 ? mtdViews / daysElapsed : 0;

      let requiredRunRate;
      if (remainingDays > 0) {
        requiredRunRate = (goalNum - mtdViews) / remainingDays;
      } else {
        // Last day of month — goal is either met or missed
        requiredRunRate = mtdViews >= goalNum ? 0 : null;
      }

      const projection = Math.round(currentRunRate * totalDays);
      const delta = Math.round(mtdViews - goalNum);
      const deltaPercent =
        goalNum > 0 ? Math.round((delta / goalNum) * 1000) / 10 : 0;

      let status;
      if (remainingDays === 0) {
        status = mtdViews >= goalNum ? 'On Track' : 'Behind';
      } else {
        status = currentRunRate >= requiredRunRate ? 'On Track' : 'Behind';
      }

      return {
        id,
        title,
        mtdViews: Math.round(mtdViews),
        goal: goalNum,
        currentRunRate: Math.round(currentRunRate),
        requiredRunRate: requiredRunRate !== null ? Math.round(requiredRunRate) : null,
        projection,
        delta,
        deltaPercent,
        status,
      };
    })
  );

  const results = settled.map((outcome, i) => {
    if (outcome.status === 'fulfilled') return outcome.value;
    console.error(`Analytics error [${channels[i]?.id}]:`, outcome.reason?.message);
    return {
      id: channels[i]?.id,
      title: channels[i]?.title,
      error: outcome.reason?.message ?? 'Failed to fetch analytics',
    };
  });

  res.json({
    results,
    period: {
      startDate,
      endDate,
      daysElapsed,
      totalDays,
      remainingDays,
      monthName: now.toLocaleString('en-US', { month: 'long' }),
      year,
    },
  });
});

module.exports = router;
