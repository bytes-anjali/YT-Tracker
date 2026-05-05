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

// POST /api/analytics — auto-discover all accessible channels, then fetch
// MTD analytics for each one concurrently.
//
// Body (all optional):
//   goals: { [channelId]: number }  — monthly views targets for dashboard metrics
//
// Response:
//   results: [{ channelId, channelName, views, ...dashboardMetrics }]
//   period:  { startDate, endDate, daysElapsed, totalDays, remainingDays, ... }
router.post('/analytics', requireAuth, async (req, res) => {
  const goals = (req.body && typeof req.body.goals === 'object') ? req.body.goals : {};

  const auth = createOAuth2Client(req.session.tokens, req);
  const youtube = google.youtube({ version: 'v3', auth });
  const ytAnalytics = google.youtubeAnalytics({ version: 'v2', auth });

  // ── Step 1: discover all channels the authenticated user can access ─────────
  let channelItems = [];

  try {
    const primary = await youtube.channels.list({
      part: ['snippet'],
      mine: true,
      maxResults: 50,
    });
    channelItems = primary.data.items ?? [];
  } catch (err) {
    console.error('channels.list(mine=true) error:', err.message);
  }

  // Fallback for Content ID / brand-account managers
  if (channelItems.length === 0) {
    try {
      const managed = await youtube.channels.list({
        part: ['snippet'],
        managedByMe: true,
        maxResults: 50,
      });
      channelItems = managed.data.items ?? [];
    } catch (err) {
      console.error('channels.list(managedByMe=true) error:', err.message);
    }
  }

  if (channelItems.length === 0) {
    return res.status(404).json({ error: 'No accessible YouTube channels found for this account.' });
  }

  // ── Step 2: date math (MTD window) ──────────────────────────────────────────
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth(); // 0-indexed
  const daysElapsed = now.getDate();
  const totalDays = new Date(year, month + 1, 0).getDate();
  const remainingDays = totalDays - daysElapsed;

  const startDate = `${year}-${String(month + 1).padStart(2, '0')}-01`;
  const endDate = now.toISOString().split('T')[0];

  // ── Step 3: fetch analytics for every channel concurrently ──────────────────
  const settled = await Promise.allSettled(
    channelItems.map(async (ch) => {
      const channelId = ch.id;
      const channelName = ch.snippet.title;
      const goalNum = Math.max(0, parseInt(goals[channelId] ?? 0, 10));

      const response = await ytAnalytics.reports.query({
        ids: `channel==${channelId}`,
        startDate,
        endDate,
        metrics: 'views',
      });

      const views = response.data.rows?.[0]?.[0] ?? 0;

      const currentRunRate = daysElapsed > 0 ? views / daysElapsed : 0;

      let requiredRunRate;
      if (remainingDays > 0) {
        requiredRunRate = (goalNum - views) / remainingDays;
      } else {
        requiredRunRate = views >= goalNum ? 0 : null; // last day of month
      }

      const projection = Math.round(currentRunRate * totalDays);
      const delta = Math.round(views - goalNum);
      const deltaPercent = goalNum > 0 ? Math.round((delta / goalNum) * 1000) / 10 : 0;

      let status;
      if (remainingDays === 0) {
        status = views >= goalNum ? 'On Track' : 'Behind';
      } else {
        status = currentRunRate >= requiredRunRate ? 'On Track' : 'Behind';
      }

      return {
        channelId,
        channelName,
        views: Math.round(views),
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
    console.error(`Analytics error [${channelItems[i]?.id}]:`, outcome.reason?.message);
    return {
      channelId: channelItems[i]?.id,
      channelName: channelItems[i]?.snippet?.title,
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
