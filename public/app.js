/* ── State ─────────────────────────────────────────────────────────────────── */
const state = {
  user: null,
  channels: [],
  goals: {},       // { channelId: numberGoal }
  analytics: null,
  period: null,
};

/* ── DOM refs ──────────────────────────────────────────────────────────────── */
const $header      = document.getElementById('app-header');
const $loading     = document.getElementById('loading-overlay');
const $error       = document.getElementById('error-banner');
const $authView    = document.getElementById('auth-view');
const $goalsView   = document.getElementById('goals-view');
const $dashView    = document.getElementById('dashboard-view');
const $headerUser  = document.getElementById('header-user');
const $userAvatar  = document.getElementById('user-avatar');
const $userName    = document.getElementById('user-name');
const $channelsGrid = document.getElementById('channels-grid');
const $tbody       = document.getElementById('dashboard-tbody');
const $periodLabel = document.getElementById('period-label');
const $summaryStrip = document.getElementById('summary-strip');

/* ── Utility: escape HTML ──────────────────────────────────────────────────── */
function esc(str) {
  const d = document.createElement('div');
  d.textContent = String(str ?? '');
  return d.innerHTML;
}

/* ── Number formatting ─────────────────────────────────────────────────────── */
const fmtInt     = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const fmtCompact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

function fmt(n) {
  if (n == null) return '—';
  return Math.abs(n) >= 1_000_000 ? fmtCompact.format(n) : fmtInt.format(n);
}

function fmtSubs(n) {
  return fmtCompact.format(n) + ' subscribers';
}

/* ── Loading / error helpers ───────────────────────────────────────────────── */
function showLoading()  { $loading.classList.remove('hidden'); }
function hideLoading()  { $loading.classList.add('hidden'); }

function showError(msg) {
  $error.textContent = msg + '  ✕ (click to dismiss)';
  $error.classList.remove('hidden');
}
function clearError()   { $error.classList.add('hidden'); }

$error.addEventListener('click', clearError);

/* ── View switching ────────────────────────────────────────────────────────── */
function showView(name) {
  $authView.classList.add('hidden');
  $goalsView.classList.add('hidden');
  $dashView.classList.add('hidden');

  if (name === 'auth') {
    $header.classList.add('hidden');
    $authView.classList.remove('hidden');
  } else if (name === 'goals') {
    $header.classList.remove('hidden');
    $goalsView.classList.remove('hidden');
  } else if (name === 'dashboard') {
    $header.classList.remove('hidden');
    $dashView.classList.remove('hidden');
  }
}

/* ── Load persisted goals from localStorage ────────────────────────────────── */
function loadGoals() {
  try {
    state.goals = JSON.parse(localStorage.getItem('yt-tracker-goals') || '{}');
  } catch {
    state.goals = {};
  }
}

function persistGoals() {
  localStorage.setItem('yt-tracker-goals', JSON.stringify(state.goals));
}

/* ── Render: goals form ────────────────────────────────────────────────────── */
function renderGoalsForm() {
  $channelsGrid.innerHTML = state.channels
    .map((ch) => {
      const goal = state.goals[ch.id] ?? '';
      const thumb = ch.thumbnail
        ? `<img class="channel-thumb" src="${esc(ch.thumbnail)}" alt="${esc(ch.title)}" loading="lazy" />`
        : `<div class="channel-thumb-placeholder" aria-hidden="true">📺</div>`;

      return `
        <div class="channel-card">
          <div class="channel-card-top">
            ${thumb}
            <div class="channel-meta">
              <h3>${esc(ch.title)}</h3>
              <p class="channel-subs">${fmtSubs(ch.subscriberCount)}</p>
            </div>
          </div>
          <div class="goal-field">
            <label for="goal-${esc(ch.id)}">Monthly views goal</label>
            <input
              id="goal-${esc(ch.id)}"
              class="goal-input"
              type="number"
              min="0"
              step="1000"
              placeholder="e.g. 100000"
              value="${esc(goal)}"
              data-channel-id="${esc(ch.id)}"
            />
          </div>
        </div>
      `;
    })
    .join('');

  // Attach change listeners
  $channelsGrid.querySelectorAll('.goal-input').forEach((input) => {
    input.addEventListener('input', (e) => {
      const id = e.target.dataset.channelId;
      const val = parseInt(e.target.value, 10);
      if (id) {
        if (val > 0) {
          state.goals[id] = val;
        } else {
          delete state.goals[id];
        }
        persistGoals();
      }
    });
  });
}

/* ── Render: dashboard table ───────────────────────────────────────────────── */
function renderDashboard() {
  const { results, period } = { results: state.analytics, period: state.period };

  $periodLabel.textContent =
    `${period.monthName} ${period.year}  ·  Day ${period.daysElapsed} of ${period.totalDays}  ·  ${period.remainingDays} day${period.remainingDays !== 1 ? 's' : ''} remaining`;

  // Summary chips
  const total     = results.length;
  const onTrack   = results.filter((r) => !r.error && r.status === 'On Track').length;
  const behind    = results.filter((r) => !r.error && r.status === 'Behind').length;
  const totalMTD  = results.reduce((s, r) => s + (r.views ?? 0), 0);
  const totalGoal = results.reduce((s, r) => s + (r.goal ?? 0), 0);

  $summaryStrip.innerHTML = `
    <span class="summary-chip"><strong>${total}</strong> channel${total !== 1 ? 's' : ''}</span>
    <span class="summary-chip" style="color:var(--green);border-color:rgba(63,185,80,.25)"><strong>${onTrack}</strong> on track</span>
    <span class="summary-chip" style="color:var(--red);border-color:rgba(248,81,73,.25)"><strong>${behind}</strong> behind</span>
    <span class="summary-chip">Combined MTD: <strong>${fmt(totalMTD)}</strong> / <strong>${fmt(totalGoal)}</strong></span>
  `;

  // Table rows
  $tbody.innerHTML = results
    .map((r) => {
      // Lookup thumbnail from the channels list (keyed by id)
      const ch = state.channels.find((c) => c.id === r.channelId);
      const thumb = ch?.thumbnail
        ? `<img class="table-thumb" src="${esc(ch.thumbnail)}" alt="" loading="lazy" />`
        : `<div class="table-thumb-ph" aria-hidden="true">📺</div>`;

      if (r.error) {
        return `
          <tr>
            <td>
              <div class="channel-cell">
                ${thumb}
                <span class="channel-name">${esc(r.channelName)}</span>
              </div>
            </td>
            <td colspan="8" class="td-error">⚠ ${esc(r.error)}</td>
          </tr>
        `;
      }

      const deltaClass = r.delta >= 0 ? 'positive' : 'negative';
      const deltaSign  = r.delta >= 0 ? '+' : '';
      const dpSign     = r.deltaPercent >= 0 ? '+' : '';
      const reqRate    = r.requiredRunRate !== null ? `${fmt(r.requiredRunRate)}/day` : 'N/A';
      const badgeClass = r.status === 'On Track' ? 'badge-on-track' : 'badge-behind';

      return `
        <tr>
          <td>
            <div class="channel-cell">
              ${thumb}
              <span class="channel-name">${esc(r.channelName)}</span>
            </div>
          </td>
          <td class="td-num">${fmt(r.views)}</td>
          <td class="td-num">${fmt(r.goal)}</td>
          <td class="td-num">${fmt(r.currentRunRate)}/day</td>
          <td class="td-num">${reqRate}</td>
          <td class="td-num">${fmt(r.projection)}</td>
          <td class="td-num ${deltaClass}">${deltaSign}${fmt(r.delta)}</td>
          <td class="td-num ${deltaClass}">${dpSign}${r.deltaPercent}%</td>
          <td class="td-center">
            <span class="badge ${badgeClass}">${esc(r.status)}</span>
          </td>
        </tr>
      `;
    })
    .join('');
}

/* ── API helpers ───────────────────────────────────────────────────────────── */
async function fetchChannels() {
  const res = await fetch('/api/channels');
  if (res.status === 401) throw new Error('session_expired');
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || 'Failed to fetch channels');
  }
  const { channels } = await res.json();
  return channels;
}

// goals: { [channelId]: number } — backend auto-discovers channels
async function fetchAnalytics(goals) {
  const res = await fetch('/api/analytics', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ goals }),
  });
  if (res.status === 401) throw new Error('session_expired');
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || 'Failed to fetch analytics');
  }
  return res.json();
}

/* ── Action: calculate dashboard ───────────────────────────────────────────── */
async function calculateDashboard() {
  clearError();

  // Validate that all known channels have a goal before submitting
  const missing = state.channels.filter((ch) => !state.goals[ch.id]);
  if (missing.length) {
    showError(`Please set a monthly goal for: ${missing.map((c) => c.title).join(', ')}`);
    return;
  }

  showLoading();
  try {
    // Pass goals only — backend discovers channels itself via YouTube Data API
    const { results, period } = await fetchAnalytics(state.goals);
    state.analytics = results;
    state.period = period;
    showView('dashboard');
    renderDashboard();
  } catch (err) {
    if (err.message === 'session_expired') {
      showView('auth');
      showError('Session expired — please sign in again.');
    } else {
      showError(err.message);
    }
  } finally {
    hideLoading();
  }
}

/* ── Action: logout ────────────────────────────────────────────────────────── */
async function logout() {
  await fetch('/auth/logout', { method: 'POST' }).catch(() => {});
  state.user = null;
  state.channels = [];
  state.analytics = null;
  showView('auth');
}

/* ── Initialise app ────────────────────────────────────────────────────────── */
async function init() {
  loadGoals();

  // Check for OAuth error redirected back from the server
  const params = new URLSearchParams(window.location.search);
  const authErr = params.get('auth_error');
  if (authErr) {
    window.history.replaceState({}, '', '/');
    showError(`Sign-in failed: ${authErr.replace(/_/g, ' ')}`);
  }

  showLoading();
  try {
    const res = await fetch('/auth/status');
    const { authenticated, user } = await res.json();

    if (!authenticated) {
      showView('auth');
      return;
    }

    state.user = user;

    // Populate header
    if (user.picture) {
      $userAvatar.src = user.picture;
      $userAvatar.style.display = 'block';
    }
    $userName.textContent = user.name || user.email || '';

    // Fetch channels
    const channels = await fetchChannels();
    state.channels = channels;

    if (channels.length === 0) {
      showView('goals');
      $channelsGrid.innerHTML =
        '<p style="color:var(--text-muted);padding:16px 0">No YouTube channels found for this account.</p>';
      return;
    }

    // If all channels already have goals saved → go straight to dashboard
    const allHaveGoals = channels.every((ch) => state.goals[ch.id] > 0);
    if (allHaveGoals) {
      await calculateDashboard();
    } else {
      showView('goals');
      renderGoalsForm();
    }
  } catch (err) {
    if (err.message === 'session_expired') {
      showView('auth');
    } else {
      showView('auth');
      showError(err.message || 'Unexpected error');
    }
  } finally {
    hideLoading();
  }
}

/* ── Event listeners ───────────────────────────────────────────────────────── */
document.getElementById('logout-btn').addEventListener('click', logout);

document.getElementById('calculate-btn').addEventListener('click', calculateDashboard);

document.getElementById('refresh-btn').addEventListener('click', calculateDashboard);

document.getElementById('edit-goals-btn').addEventListener('click', () => {
  clearError();
  showView('goals');
  renderGoalsForm();
});

/* ── Boot ───────────────────────────────────────────────────────────────────── */
init();
