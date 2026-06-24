'use strict';

// ===================== State =====================
const state = {
  user: null,
  view: 'play',
  authMode: 'login', // 'login' | 'register'
  game: null,        // { id, color, board, turn, status, isBotGame, moveList, opponent }
  selectedSquare: null,
  legalDestinations: [],
  ws: null,
  searching: false,
  analytics: null,
  tournaments: null,
  plans: null,
  points: null,
  cosmetics: null,   // { boardThemes, bling, equipped }
  friends: null,     // { friends, incoming, outgoing }
  profileOpen: false,
};

const PIECE_GLYPH = {
  wK: '♔', wQ: '♕', wR: '♖', wB: '♗', wN: '♘', wP: '♙',
  bK: '♚', bQ: '♛', bR: '♜', bB: '♝', bN: '♞', bP: '♟',
};
const FILES = 'abcdefgh';
function sqName(row, col) { return FILES[col] + (8 - row); }

// Adds chess.com-style file/rank coordinate labels to edge squares of a board.
// isBottomRow/isLeftCol describe the square's *visual* position (post-flip).
function addCoordLabels(sq, r, c, isBottomRow, isLeftCol) {
  if (isBottomRow) {
    const f = document.createElement('span');
    f.className = 'coord-label coord-file';
    f.textContent = FILES[c];
    sq.appendChild(f);
  }
  if (isLeftCol) {
    const rk = document.createElement('span');
    rk.className = 'coord-label coord-rank';
    rk.textContent = String(8 - r);
    sq.appendChild(rk);
  }
}

const TEACHERS = [
  { id: 'coach-tia', name: 'Coach Tia', emoji: '🌻', tagline: "Patient & encouraging — great if you're just starting out." },
  { id: 'prof-voss', name: 'Professor Voss', emoji: '🦉', tagline: 'Deep opening theory, precise and academic.' },
  { id: 'sgt-hawke', name: 'Sergeant Hawke', emoji: '🦅', tagline: 'Aggressive attacking chess. No mercy.' },
  { id: 'lady-rosalind', name: 'Lady Rosalind', emoji: '🌹', tagline: 'Elegant, positional, strategic play.' },
  { id: 'ziggy', name: 'Ziggy', emoji: '⚡', tagline: 'Fast, fun, blitz energy — keep it moving!' },
  { id: 'old-kestrel', name: 'Old Kestrel', emoji: '🧓', tagline: 'Wise classical principles from decades at the board.' },
];
function getTeacherInfo(id) { return TEACHERS.find((t) => t.id === id) || TEACHERS[0]; }

// ===================== Cosmetics (board theme + bling) — server-backed =====================
async function loadCosmetics() {
  try {
    state.cosmetics = await apiGet('/api/cosmetics');
  } catch (e) { state.cosmetics = null; }
  applyTheme();
}
function applyTheme() {
  const light = '#ebecd0', dark = '#779556'; // classic defaults until cosmetics load
  const themes = state.cosmetics ? state.cosmetics.boardThemes : null;
  const equippedId = state.user ? state.user.boardTheme : 'classic';
  const t = (themes && themes.find((x) => x.id === equippedId))
    || (state.user && state.user.boardSkin)
    || { light, dark };
  document.documentElement.style.setProperty('--board-light', t.light);
  document.documentElement.style.setProperty('--board-dark', t.dark);
}
function pieceSetClass() {
  return state.user && state.user.pieceSet && state.user.pieceSet !== 'classic' ? ' pieceset-' + state.user.pieceSet : '';
}
async function equipCosmetic(type, id) {
  try {
    const payload = type === 'boardTheme' ? { boardTheme: id } : { bling: id };
    const data = await apiPut('/api/me/cosmetics', payload);
    state.user = data.user;
    applyTheme();
    render();
  } catch (e) { showToast(e.message, 'error'); }
}
async function unlockCosmetic(type, id, costPoints) {
  if (!confirm(`Unlock for ${costPoints} points?`)) return;
  try {
    await apiPost('/api/cosmetics/unlock', { type, id });
    state.cosmetics = await apiGet('/api/cosmetics');
    const fresh = await apiGet('/api/me');
    state.user = fresh.user;
    await equipCosmetic(type, id);
  } catch (e) { showToast(e.message, 'error'); }
}

// ===================== API helpers =====================
async function api(path, options) {
  const res = await fetch(path, Object.assign({
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
  }, options));
  let body = {};
  try { body = await res.json(); } catch (e) {}
  if (!res.ok) throw new Error(body.error || 'Request failed');
  return body;
}
function apiGet(path) { return api(path); }
function apiPost(path, data) { return api(path, { method: 'POST', body: JSON.stringify(data || {}) }); }
function apiPut(path, data) { return api(path, { method: 'PUT', body: JSON.stringify(data || {}) }); }
function apiDelete(path) { return api(path, { method: 'DELETE' }); }

function showToast(message, kind) {
  const el = document.createElement('div');
  el.className = 'toast' + (kind ? ' ' + kind : '');
  el.textContent = message;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

// ===================== Bootstrap =====================
async function init() {
  // handle Stripe checkout return
  const params = new URLSearchParams(window.location.search);
  if (params.get('checkout') && params.get('session_id')) {
    try {
      await apiPost('/api/checkout/confirm', { sessionId: params.get('session_id') });
      showToast('Payment confirmed! 🎉', 'success');
    } catch (e) {
      showToast('Could not confirm payment: ' + e.message, 'error');
    }
    window.history.replaceState({}, '', '/');
  }

  try {
    const data = await apiGet('/api/me');
    state.user = data.user;
  } catch (e) {
    state.user = null;
  }
  if (state.user) await loadCosmetics();
  render();
  if (state.user && !state.user.skillLevel) showSkillOnboarding();
}

// ===================== Skill-level onboarding (first login) =====================
const SKILL_LEVELS = [
  { id: 'beginner', label: 'Beginner', desc: "I'm still learning the rules and basic tactics." },
  { id: 'intermediate', label: 'Intermediate', desc: 'I know the openings and can spot tactics.' },
  { id: 'master', label: 'Master', desc: 'I play competitively and study the game seriously.' },
  { id: 'grandmaster', label: 'Grandmaster', desc: "I'm a top-tier, highly experienced player." },
];
function showSkillOnboarding() {
  const overlay = document.createElement('div');
  overlay.className = 'win-overlay';
  overlay.innerHTML = `
    <div class="win-modal" style="max-width:440px;">
      <h2>Welcome! How would you rate yourself?</h2>
      <p>This sets your starting Elo rating. It'll adjust automatically as you play.</p>
      <div class="skill-pick-row">
        ${SKILL_LEVELS.map((s) => `
          <button class="skill-pick-btn" data-skill="${s.id}">
            <strong>${s.label}</strong><span>${s.desc}</span>
          </button>
        `).join('')}
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  overlay.querySelectorAll('[data-skill]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        const data = await apiPost('/api/me/skill', { skillLevel: btn.getAttribute('data-skill') });
        state.user = data.user;
        overlay.remove();
        render();
        showToast(`Starting Elo: ${state.user.elo}`, 'success');
      } catch (e) { showToast(e.message, 'error'); }
    });
  });
}

// ===================== Render root =====================
function render() {
  const app = document.getElementById('app');
  if (!state.user) {
    app.innerHTML = renderAuth();
    bindAuthEvents();
    return;
  }
  app.innerHTML = renderShell();
  bindShellEvents();
  renderView();
}

function renderShell() {
  const items = [
    { key: 'home', icon: '🏠', label: 'Home' },
    { key: 'play', icon: '♟️', label: 'Play' },
    { key: 'history', icon: '📜', label: 'History' },
    { key: 'analytics', icon: '📊', label: 'Analytics' },
    { key: 'tournament', icon: '🏆', label: 'Tournament' },
    { key: 'plan', icon: '💎', label: 'Plan' },
    { key: 'points', icon: '🔥', label: 'Points' },
  ];
  return `
    <div class="sidebar">
      <div class="brand"><span class="crown">♛</span> Chess Live</div>
      ${items.map((i) => `<div class="nav-item ${state.view === i.key ? 'active' : ''}" data-nav="${i.key}">
        <span class="nav-icon">${i.icon}</span> ${i.label}
      </div>`).join('')}
      <div class="sidebar-spacer"></div>
      <div class="sidebar-user">
        <div class="name ${state.user.usernameColor ? 'name-' + state.user.usernameColor : ''}">${escapeHtml(state.user.displayName || state.user.username)}${state.user.bling ? `<span class="bling-pill">${state.user.bling}</span>` : ''}</div>
        ${state.user.title ? `<div class="user-title">${escapeHtml(state.user.title)}</div>` : ''}
        <div class="meta">${planLabel(state.user.plan)} · ${state.user.points} pts · 🔥${state.user.streak}</div>
        <button class="ghost" id="logout-btn">Log out</button>
      </div>
    </div>
    <button class="profile-fab ${state.user.avatarFrame ? 'frame-' + state.user.avatarFrame : ''}" id="profile-fab" title="Profile">${state.user.bling || '👤'}</button>
    <div class="main" id="main"></div>
  `;
}

function planLabel(planId) {
  const names = { free: 'Pawn (Free)', plan_5: 'Knight', plan_10: 'Bishop', plan_20: 'Rook', plan_30: 'Queen' };
  return names[planId] || planId;
}

function bindShellEvents() {
  document.querySelectorAll('[data-nav]').forEach((el) => {
    el.addEventListener('click', () => {
      state.view = el.getAttribute('data-nav');
      state.selectedSquare = null;
      render();
    });
  });
  const logoutBtn = document.getElementById('logout-btn');
  if (logoutBtn) logoutBtn.addEventListener('click', async () => {
    await apiPost('/api/auth/logout');
    state.user = null;
    closeWs();
    render();
  });
  const fab = document.getElementById('profile-fab');
  if (fab) fab.addEventListener('click', () => {
    state.view = 'profile';
    render();
  });
}

function renderView() {
  const main = document.getElementById('main');
  if (state.view === 'home') return renderHome(main);
  if (state.view === 'history') return renderHistory(main);
  if (state.view === 'play') return renderPlay(main);
  if (state.view === 'analytics') return renderAnalytics(main);
  if (state.view === 'tournament') return renderTournament(main);
  if (state.view === 'plan') return renderPlan(main);
  if (state.view === 'points') return renderPoints(main);
  if (state.view === 'profile') return renderProfile(main);
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ===================== Home view =====================
const HOME_BOARD = [
  ['bR', 'bN', 'bB', 'bQ', 'bK', 'bB', 'bN', 'bR'],
  ['bP', 'bP', 'bP', 'bP', 'bP', 'bP', 'bP', 'bP'],
  ['', '', '', '', '', '', '', ''],
  ['', '', '', '', '', '', '', ''],
  ['', '', '', '', '', '', '', ''],
  ['', '', '', '', '', '', '', ''],
  ['wP', 'wP', 'wP', 'wP', 'wP', 'wP', 'wP', 'wP'],
  ['wR', 'wN', 'wB', 'wQ', 'wK', 'wB', 'wN', 'wR'],
];
function renderStaticBoard(boardEl) {
  boardEl.innerHTML = '';
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const sq = document.createElement('div');
      const isLight = (r + c) % 2 === 0;
      sq.className = 'sq ' + (isLight ? 'light' : 'dark');
      addCoordLabels(sq, r, c, r === 7, c === 0);
      const piece = HOME_BOARD[r][c];
      if (piece) {
        const span = document.createElement('span');
        span.className = 'piece ' + (piece[0] === 'w' ? 'white' : 'black') + pieceSetClass();
        span.textContent = PIECE_GLYPH[piece];
        sq.appendChild(span);
      }
      boardEl.appendChild(sq);
    }
  }
}

const CHESS_TIPS = [
  "Control the center early — knights and bishops developed toward d4/e4/d5/e5 cover more squares.",
  "Castle before move 15 if you can. A king stuck in the center is a magnet for tactics.",
  "Don't move the same piece twice in the opening unless you're forced to — develop a new piece each turn.",
  "A knight on the rim is dim — knights are usually strongest near the center of the board.",
  "Trade your bad bishop for their good one when you get the chance.",
  "Look for checks, captures, and threats first on every move — most blunders miss one of these.",
  "Rooks belong on open files and the 7th/2nd rank — get them active before the endgame.",
  "In the endgame, push your passed pawns and activate your king — it's a fighting piece too.",
];

async function renderHome(main) {
  if (!state.cosmetics) await loadCosmetics();
  if (state.view !== 'home') return;
  const streak = state.user.streak || 0;

  main.innerHTML = `
    <h1 class="page-title">Home</h1>
    <p class="page-subtitle">Jump into a game or check your streak.</p>

    <div class="home-layout">
      <div class="home-left">
        <div class="home-hero">
          <div class="flame">🔥</div>
          <div class="num">${streak}</div>
          <div class="lbl">day streak — keep playing daily to grow it</div>
        </div>
        <button id="home-play-bot" class="home-play-btn">🤖 Play Bot</button>
        <button id="home-play-online" class="home-play-btn secondary">🌐 Play Online</button>
      </div>
      <div class="home-right">
        <div class="board-wrap" style="justify-content:center;">
          <div class="board" id="home-board"></div>
        </div>
      </div>
    </div>

    <div class="grid grid-4" id="home-widgets" style="margin-top:24px;">
      <div class="card stat-card"><div class="value">${state.user.elo ?? '—'}</div><div class="label">Elo Rating</div></div>
      <div class="card stat-card"><div class="value">${state.user.points ?? 0}</div><div class="label">Points</div></div>
      <div class="card stat-card"><div class="value">${planLabel(state.user.plan)}</div><div class="label">Plan</div></div>
      <div class="card stat-card"><div class="value" id="home-winrate">—</div><div class="label">Win Rate</div></div>
    </div>

    <div class="grid grid-2" style="margin-top:16px;">
      <div class="card" id="home-last-game">
        <div class="home-section-title">Last game</div>
        <div class="muted">Loading…</div>
      </div>
      <div class="card" id="home-next-tournament">
        <div class="home-section-title">Next tournament</div>
        <div class="muted">Loading…</div>
      </div>
    </div>

    <div class="grid grid-2" style="margin-top:16px;">
      <div class="card" id="home-friends">
        <div class="home-section-title">Friends</div>
        <div class="muted">Loading…</div>
      </div>
      <div class="card">
        <div class="home-section-title">💡 Tip of the day</div>
        <p style="color:var(--muted); font-size:14px; line-height:1.5; margin:8px 0 0;">${CHESS_TIPS[new Date().getDate() % CHESS_TIPS.length]}</p>
      </div>
    </div>
  `;

  renderStaticBoard(document.getElementById('home-board'));

  document.getElementById('home-play-bot').addEventListener('click', () => {
    state.view = 'play';
    render();
    const panel = document.getElementById('bot-options');
    if (panel) panel.style.display = 'block';
  });
  document.getElementById('home-play-online').addEventListener('click', () => {
    state.view = 'play';
    render();
    startOnlineSearch();
  });

  loadHomeWidgets();
}

async function loadHomeWidgets() {
  // Win rate
  try {
    const a = await apiGet('/api/analytics');
    const el = document.getElementById('home-winrate');
    if (el) el.textContent = a.gamesPlayed ? `${a.winRate}%` : '—';
  } catch (e) { /* ignore */ }

  // Last game
  try {
    const data = await apiGet('/api/games/history');
    const el = document.getElementById('home-last-game');
    if (el) {
      const g = (data.games || [])[0];
      if (!g) {
        el.innerHTML = `<div class="home-section-title">Last game</div><p class="muted" style="margin:8px 0 0;">No games yet — play one to get started.</p>`;
      } else {
        const o = outcomeLabel(g.outcome);
        el.innerHTML = `
          <div class="home-section-title">Last game</div>
          <div style="display:flex; align-items:center; justify-content:space-between; margin-top:8px;">
            <div>
              <div style="font-weight:700; color:var(--warm-brown);">vs ${escapeHtml(g.opponent)}</div>
              <div class="muted" style="font-size:13px;">${g.yourColor === 'w' ? 'White' : 'Black'} · ${g.moveCount} moves · ${formatTime(g.playedAt)}</div>
            </div>
            <span class="status-pill ${o.cls}">${o.text}</span>
          </div>
          <button class="secondary" style="width:100%; margin-top:12px;" id="home-replay-btn">Watch replay</button>
        `;
        document.getElementById('home-replay-btn').addEventListener('click', () => openReplay(g.id));
      }
    }
  } catch (e) {
    const el = document.getElementById('home-last-game');
    if (el) el.innerHTML = `<div class="home-section-title">Last game</div><p class="muted" style="margin:8px 0 0;">Could not load recent games.</p>`;
  }

  // Next tournament
  try {
    const data = await apiGet('/api/tournaments');
    const el = document.getElementById('home-next-tournament');
    if (el) {
      const upcoming = (data.tournaments || []).slice().sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt))[0];
      if (!upcoming) {
        el.innerHTML = `<div class="home-section-title">Next tournament</div><p class="muted" style="margin:8px 0 0;">No tournaments scheduled.</p>`;
      } else {
        const date = new Date(upcoming.startsAt);
        const fee = upcoming.entryFeeCents === 0 ? 'Free entry' : `$${(upcoming.entryFeeCents / 100).toFixed(2)} entry`;
        el.innerHTML = `
          <div class="home-section-title">Next tournament</div>
          <div style="font-weight:700; color:var(--warm-brown); margin-top:8px;">${escapeHtml(upcoming.name)}</div>
          <div class="muted" style="font-size:13px;">${date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} · ${formatDuration(upcoming.durationMinutes)} · ${fee}</div>
          <button class="secondary" style="width:100%; margin-top:12px;" id="home-tournament-btn">View tournaments</button>
        `;
        document.getElementById('home-tournament-btn').addEventListener('click', () => { state.view = 'tournament'; render(); });
      }
    }
  } catch (e) {
    const el = document.getElementById('home-next-tournament');
    if (el) el.innerHTML = `<div class="home-section-title">Next tournament</div><p class="muted" style="margin:8px 0 0;">Could not load tournaments.</p>`;
  }

  // Friends
  try {
    const data = await apiGet('/api/friends');
    const el = document.getElementById('home-friends');
    if (el) {
      const friends = data.friends || [];
      const incoming = data.incoming || [];
      el.innerHTML = `
        <div class="home-section-title">Friends</div>
        <div style="display:flex; align-items:center; justify-content:space-between; margin-top:8px;">
          <div><span style="font-size:22px; font-weight:800; color:var(--warm-brown);">${friends.length}</span> <span class="muted">friend${friends.length === 1 ? '' : 's'}</span></div>
          ${incoming.length ? `<span class="badge paid">${incoming.length} pending request${incoming.length === 1 ? '' : 's'}</span>` : ''}
        </div>
        <button class="secondary" style="width:100%; margin-top:12px;" id="home-friends-btn">${incoming.length ? 'Review requests' : 'Manage friends'}</button>
      `;
      document.getElementById('home-friends-btn').addEventListener('click', () => { state.view = 'profile'; render(); });
    }
  } catch (e) {
    const el = document.getElementById('home-friends');
    if (el) el.innerHTML = `<div class="home-section-title">Friends</div><p class="muted" style="margin:8px 0 0;">Could not load friends.</p>`;
  }
}

// ===================== Profile view (top-right button) =====================
const SKILL_LABELS = { beginner: 'Beginner', intermediate: 'Intermediate', master: 'Master', grandmaster: 'Grandmaster' };

async function renderProfile(main) {
  main.innerHTML = `<div class="card">Loading…</div>`;
  if (!state.cosmetics) await loadCosmetics();
  let friendsData;
  try { friendsData = await apiGet('/api/friends'); } catch (e) { friendsData = { friends: [], incoming: [], outgoing: [] }; }
  state.friends = friendsData;
  let pointsData;
  try { pointsData = await apiGet('/api/points'); } catch (e) { pointsData = { rewards: [] }; }
  const ownedRewards = (pointsData.rewards || []).filter((r) => r.redeemed);
  if (state.view !== 'profile') return;

  const u = state.user;
  const themes = state.cosmetics.boardThemes;
  const bling = state.cosmetics.bling;
  const equippedThemeId = u.boardTheme || 'classic';
  const equippedBlingItem = bling.find((b) => b.emoji === (u.bling || '')) || bling[0];
  const lockNote = (item) => item.unlocked ? '' :
    `<div class="lock-note">🔒 ${planLabel(item.tier)}+ or ${item.pointsCost} pts</div>`;

  main.innerHTML = `
    <h1 class="page-title">Profile</h1>
    <p class="page-subtitle">Manage your identity, rating, board look, and friends.</p>

    <div class="card">
      <div class="home-section-title">Identity</div>
      <div class="profile-name-preview ${u.avatarFrame ? 'frame-' + u.avatarFrame : ''}">
        <span class="profile-fab-preview">${u.bling || '👤'}</span>
        <div>
          <div class="name ${u.usernameColor ? 'name-' + u.usernameColor : ''}" style="font-size:18px;">${escapeHtml(u.displayName || u.username)}</div>
          ${u.title ? `<div class="user-title">${escapeHtml(u.title)}</div>` : ''}
        </div>
      </div>
      <div class="profile-grid">
        <label>Display name
          <input type="text" id="profile-display-name" value="${escapeHtml(u.displayName || u.username)}" maxlength="30" />
        </label>
        <div class="profile-stat"><span class="profile-stat-label">Elo rating</span><span class="profile-stat-value">${u.elo}</span></div>
        <div class="profile-stat"><span class="profile-stat-label">Skill level</span><span class="profile-stat-value">${SKILL_LABELS[u.skillLevel] || '—'}</span></div>
        <div class="profile-stat"><span class="profile-stat-label">Plan</span><span class="profile-stat-value">${planLabel(u.plan)}</span></div>
      </div>
      <button id="save-profile" style="margin-top:14px;">Save changes</button>
    </div>

    <div class="card" style="margin-top:20px;">
      <div class="home-section-title">Edit board</div>
      <div class="home-section-sub">Pick a color theme for your board. Locked themes unlock with a higher plan or points.</div>
      <div class="swatch-row">
        ${themes.map((t) => `
          <div class="cosmetic-item">
            <div class="theme-swatch ${equippedThemeId === t.id ? 'selected' : ''} ${t.unlocked ? '' : 'locked'}" data-theme="${t.id}" data-cost="${t.pointsCost}" data-locked="${t.unlocked ? '0' : '1'}" title="${t.label}"
              style="background: linear-gradient(135deg, ${t.light} 50%, ${t.dark} 50%);">${t.unlocked ? '' : '🔒'}</div>
            <div class="cosmetic-label">${t.label}</div>
            ${lockNote(t)}
          </div>
        `).join('')}
      </div>
    </div>

    <div class="card" style="margin-top:20px;">
      <div class="home-section-title">Username bling</div>
      <div class="home-section-sub">Add a badge that shows next to your name. Locked badges unlock with a higher plan or points.</div>
      <div class="bling-row">
        ${bling.map((b) => `
          <div class="cosmetic-item">
            <div class="bling-btn ${equippedBlingItem.id === b.id ? 'selected' : ''} ${b.unlocked ? '' : 'locked'}" data-bling="${b.id}" data-cost="${b.pointsCost}" data-locked="${b.unlocked ? '0' : '1'}">${b.unlocked ? (b.emoji || '🚫') : '🔒'}</div>
            ${lockNote(b)}
          </div>
        `).join('')}
      </div>
    </div>

    <div class="card" style="margin-top:20px;">
      <div class="home-section-title">Rewards you've unlocked</div>
      <div class="home-section-sub">Everything you've redeemed with points (${ownedRewards.length} owned). Spend more points on the <a href="#" id="profile-points-link">Points &amp; Rewards</a> page.</div>
      ${ownedRewards.length === 0 ? '<p class="muted" style="margin-top:10px;">No rewards redeemed yet — earn points by playing and redeem them for badges, board skins, and more.</p>' : `
        <div class="grid grid-4" style="margin-top:12px;">
          ${ownedRewards.map((r) => `
            <div class="card reward-card redeemed ${r.equipped ? 'equipped' : ''}" title="${escapeHtml(r.description || '')}">
              <div class="icon">${r.icon || '🎁'}</div>
              <div class="name">${escapeHtml(r.name)}</div>
              <div class="cost">${r.costPoints} pts</div>
              ${rewardActionHtml(r)}
            </div>
          `).join('')}
        </div>
      `}
    </div>

    <div class="card" style="margin-top:20px;">
      <div class="home-section-title">Friends</div>
      <div class="home-section-sub">Send a request, then they'll need to accept it.</div>
      <div class="friend-add-row">
        <input type="text" id="friend-username" placeholder="Friend's username" />
        <button id="send-friend-request">Add Friend</button>
      </div>

      ${friendsData.incoming.length ? `
        <div class="friend-section-title">Pending requests for you</div>
        <div class="friends-list">
          ${friendsData.incoming.map((f) => `
            <div class="friend-row">
              <span>${escapeHtml(f.displayName || f.username)} <span class="muted">(${f.elo} elo)</span></span>
              <div class="friend-actions">
                <button data-accept="${f.id}">Accept</button>
                <button class="ghost" data-decline="${f.id}">Decline</button>
              </div>
            </div>
          `).join('')}
        </div>
      ` : ''}

      ${friendsData.outgoing.length ? `
        <div class="friend-section-title">Requests you sent</div>
        <div class="friends-list">
          ${friendsData.outgoing.map((f) => `
            <div class="friend-row">
              <span>${escapeHtml(f.displayName || f.username)} <span class="muted">— pending</span></span>
              <div class="friend-actions"><button class="ghost" data-cancel="${f.id}">Cancel</button></div>
            </div>
          `).join('')}
        </div>
      ` : ''}

      <div class="friend-section-title">Your friends (${friendsData.friends.length})</div>
      <div class="friends-list">
        ${friendsData.friends.length === 0 ? '<p class="muted">No friends yet — send a request above.</p>' : friendsData.friends.map((f) => `
          <div class="friend-row">
            <span>${f.bling ? `<span class="bling-pill">${f.bling}</span>` : ''} ${escapeHtml(f.displayName || f.username)} <span class="muted">(${f.elo} elo)</span></span>
            <div class="friend-actions"><button class="ghost danger" data-remove="${f.id}">Remove</button></div>
          </div>
        `).join('')}
      </div>
    </div>
  `;

  main.querySelectorAll('[data-theme]').forEach((el) => {
    el.addEventListener('click', () => {
      const id = el.getAttribute('data-theme');
      const locked = el.getAttribute('data-locked') === '1';
      const cost = Number(el.getAttribute('data-cost'));
      if (locked) unlockCosmetic('boardTheme', id, cost);
      else equipCosmetic('boardTheme', id);
    });
  });
  main.querySelectorAll('[data-bling]').forEach((el) => {
    el.addEventListener('click', () => {
      const id = el.getAttribute('data-bling');
      const locked = el.getAttribute('data-locked') === '1';
      const cost = Number(el.getAttribute('data-cost'));
      if (locked) unlockCosmetic('bling', id, cost);
      else equipCosmetic('bling', id);
    });
  });
  const pointsLink = document.getElementById('profile-points-link');
  if (pointsLink) pointsLink.addEventListener('click', (e) => {
    e.preventDefault();
    state.view = 'points';
    render();
  });
  main.querySelectorAll('[data-equip]').forEach((btn) => {
    btn.addEventListener('click', () => equipReward(btn.getAttribute('data-equip'), false));
  });
  main.querySelectorAll('[data-unequip]').forEach((btn) => {
    btn.addEventListener('click', () => equipReward(btn.getAttribute('data-unequip'), true));
  });
  document.getElementById('save-profile').addEventListener('click', async () => {
    try {
      const name = document.getElementById('profile-display-name').value.trim();
      const data = await apiPut('/api/me/profile', { displayName: name });
      state.user = data.user;
      showToast('Profile updated', 'success');
      render();
    } catch (e) { showToast(e.message, 'error'); }
  });
  document.getElementById('send-friend-request').addEventListener('click', async () => {
    const username = document.getElementById('friend-username').value.trim();
    if (!username) return;
    try {
      await apiPost('/api/friends/request', { username });
      showToast('Friend request sent!', 'success');
      renderProfile(main);
    } catch (e) { showToast(e.message, 'error'); }
  });
  main.querySelectorAll('[data-accept]').forEach((el) => el.addEventListener('click', async () => {
    try { await apiPost(`/api/friends/${el.getAttribute('data-accept')}/accept`); renderProfile(main); }
    catch (e) { showToast(e.message, 'error'); }
  }));
  main.querySelectorAll('[data-decline]').forEach((el) => el.addEventListener('click', async () => {
    try { await apiPost(`/api/friends/${el.getAttribute('data-decline')}/decline`); renderProfile(main); }
    catch (e) { showToast(e.message, 'error'); }
  }));
  main.querySelectorAll('[data-cancel]').forEach((el) => el.addEventListener('click', async () => {
    try { await apiDelete(`/api/friends/${el.getAttribute('data-cancel')}`); renderProfile(main); }
    catch (e) { showToast(e.message, 'error'); }
  }));
  main.querySelectorAll('[data-remove]').forEach((el) => el.addEventListener('click', async () => {
    if (!confirm('Remove this friend?')) return;
    try { await apiDelete(`/api/friends/${el.getAttribute('data-remove')}`); renderProfile(main); }
    catch (e) { showToast(e.message, 'error'); }
  }));
}

// ===================== History / Replay view =====================
function outcomeLabel(outcome) {
  if (outcome === 'win') return { text: 'Won', cls: 'win' };
  if (outcome === 'loss') return { text: 'Lost', cls: 'lose' };
  return { text: 'Draw', cls: 'draw' };
}
function formatDate(iso) {
  try {
    const d = new Date(iso.replace(' ', 'T') + 'Z');
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  } catch (e) { return iso; }
}
function parseUtc(iso) { return new Date(iso.replace(' ', 'T') + 'Z'); }
function dayKey(iso) {
  const d = parseUtc(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}
function dayHeader(iso) {
  const d = parseUtc(iso);
  const now = new Date();
  const startOfDay = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate());
  const diffDays = Math.round((startOfDay(now) - startOfDay(d)) / 86400000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' });
}
function formatTime(iso) {
  try { return parseUtc(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); }
  catch (e) { return ''; }
}

async function renderHistory(main) {
  main.innerHTML = `
    <h1 class="page-title">History</h1>
    <p class="page-subtitle">Browse and replay your past games.</p>
    <div id="history-list"><div class="card">Loading…</div></div>
  `;
  let games = [];
  try {
    const data = await apiGet('/api/games/history');
    games = data.games || [];
  } catch (e) {
    document.getElementById('history-list').innerHTML = `<div class="card">Could not load history: ${escapeHtml(e.message)}</div>`;
    return;
  }
  const listEl = document.getElementById('history-list');
  if (!listEl) return; // user navigated away
  if (games.length === 0) {
    listEl.innerHTML = `<div class="card"><p style="margin:0; color: var(--ink-soft, #777);">No finished games yet — play one to see it here.</p></div>`;
    return;
  }

  // Group games (already sorted newest-first) under day headers.
  const groups = [];
  let current = null;
  for (const g of games) {
    const key = dayKey(g.playedAt);
    if (!current || current.key !== key) {
      current = { key, label: dayHeader(g.playedAt), games: [] };
      groups.push(current);
    }
    current.games.push(g);
  }

  listEl.innerHTML = groups.map((group, idx) => {
    const w = group.games.filter((g) => g.outcome === 'win').length;
    const l = group.games.filter((g) => g.outcome === 'loss').length;
    const d = group.games.filter((g) => g.outcome === 'draw').length;
    return `
    <div class="card history-day-card${idx === 0 ? ' expanded' : ''}" data-day-key="${group.key}">
      <div class="history-day-header" data-day-toggle="${group.key}">
        <div class="history-day-header-left">
          <span class="history-day-chevron">▶</span>
          <h3>${escapeHtml(group.label)}</h3>
        </div>
        <div class="history-day-header-right">
          <span class="history-day-record"><span class="w">${w}W</span><span class="l">${l}L</span><span class="d">${d}D</span></span>
          <span class="history-day-count">${group.games.length} game${group.games.length === 1 ? '' : 's'}</span>
        </div>
      </div>
      <div class="history-day-body">
        <div class="history-day-body-inner">
          <table class="history-table">
            <thead><tr><th>Time</th><th>Opponent</th><th>Color</th><th>Result</th><th>Moves</th><th></th></tr></thead>
            <tbody>
              ${group.games.map((g) => {
                const o = outcomeLabel(g.outcome);
                return `<tr data-game-id="${g.id}">
                  <td>${formatTime(g.playedAt)}</td>
                  <td>${escapeHtml(g.opponent)}</td>
                  <td>${g.yourColor === 'w' ? 'White' : 'Black'}</td>
                  <td><span class="status-pill ${o.cls}">${o.text}</span></td>
                  <td>${g.moveCount}</td>
                  <td><button class="secondary replay-btn" data-game-id="${g.id}">Replay</button></td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
  }).join('');

  listEl.querySelectorAll('[data-day-toggle]').forEach((header) => {
    header.addEventListener('click', () => {
      const card = header.closest('.history-day-card');
      card.classList.toggle('expanded');
    });
  });
  listEl.querySelectorAll('.replay-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openReplay(btn.getAttribute('data-game-id'));
    });
  });
}

async function openReplay(gameId) {
  let data;
  try {
    data = await apiGet(`/api/games/${gameId}/replay`);
  } catch (e) {
    showToast('Could not load replay: ' + e.message, 'error');
    return;
  }
  const snapshots = data.snapshots;
  const flipped = data.yourColor === 'b';
  let idx = snapshots.length - 1;

  const overlay = document.createElement('div');
  overlay.className = 'win-overlay replay-overlay';
  overlay.innerHTML = `
    <div class="win-modal replay-modal">
      <h2 style="margin-top:0;">Replay</h2>
      <div class="board-wrap" style="justify-content:center;">
        <div class="board" id="replay-board"></div>
      </div>
      <div class="replay-controls">
        <button class="secondary" id="replay-start">⏮</button>
        <button class="secondary" id="replay-prev">◀</button>
        <span id="replay-pos" class="replay-pos"></span>
        <button class="secondary" id="replay-next">▶</button>
        <button class="secondary" id="replay-end">⏭</button>
      </div>
      <button class="secondary" id="replay-close" style="margin-top:14px;">Close</button>
    </div>
  `;
  document.body.appendChild(overlay);

  const boardEl = overlay.querySelector('#replay-board');
  const posEl = overlay.querySelector('#replay-pos');

  function draw() {
    const snap = snapshots[idx];
    boardEl.innerHTML = '';
    const rows = flipped ? [...Array(8).keys()].reverse() : [...Array(8).keys()];
    const cols = flipped ? [...Array(8).keys()].reverse() : [...Array(8).keys()];
    for (const r of rows) {
      for (const c of cols) {
        const sq = document.createElement('div');
        const isLight = (r + c) % 2 === 0;
        const sqn = sqName(r, c);
        sq.className = 'sq ' + (isLight ? 'light' : 'dark');
        addCoordLabels(sq, r, c, r === rows[rows.length - 1], c === cols[0]);
        if (snap.from === sqn || snap.to === sqn) sq.classList.add('last-move');
        const piece = snap.board[r][c];
        if (piece) {
          const span = document.createElement('span');
          span.className = 'piece ' + (piece[0] === 'w' ? 'white' : 'black') + pieceSetClass();
          span.textContent = PIECE_GLYPH[piece];
          sq.appendChild(span);
        }
        boardEl.appendChild(sq);
      }
    }
    posEl.textContent = `Move ${idx} / ${snapshots.length - 1}`;
  }
  draw();

  overlay.querySelector('#replay-start').addEventListener('click', () => { idx = 0; draw(); });
  overlay.querySelector('#replay-end').addEventListener('click', () => { idx = snapshots.length - 1; draw(); });
  overlay.querySelector('#replay-prev').addEventListener('click', () => { idx = Math.max(0, idx - 1); draw(); });
  overlay.querySelector('#replay-next').addEventListener('click', () => { idx = Math.min(snapshots.length - 1, idx + 1); draw(); });
  overlay.querySelector('#replay-close').addEventListener('click', () => overlay.remove());
}

// ===================== Auth view =====================
function renderAuth() {
  const isLogin = state.authMode === 'login';
  return `
    <div class="auth-wrap">
      <div class="card auth-card">
        <h1>♟️ Welcome to Chess Live</h1>
        <p class="sub">${isLogin ? 'Log in to keep your streak going.' : 'Create an account and start playing.'}</p>
        <div class="auth-error" id="auth-error"></div>
        <form id="auth-form">
          <input type="text" name="username" placeholder="Username" required minlength="3" />
          ${isLogin ? '' : '<input type="text" name="displayName" placeholder="Display name (optional)" />'}
          ${isLogin ? '' : '<input type="email" name="email" placeholder="Email (optional)" />'}
          <input type="password" name="password" placeholder="Password" required minlength="4" />
          <button type="submit" style="width:100%">${isLogin ? 'Log In' : 'Create Account'}</button>
        </form>
        <div class="auth-toggle">
          ${isLogin ? `New here? <a id="auth-toggle">Create an account</a>` : `Already have an account? <a id="auth-toggle">Log in</a>`}
        </div>
      </div>
    </div>
  `;
}

function bindAuthEvents() {
  document.getElementById('auth-toggle').addEventListener('click', () => {
    state.authMode = state.authMode === 'login' ? 'register' : 'login';
    render();
  });
  document.getElementById('auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    const submitBtn = form.querySelector('button[type="submit"]');
    if (submitBtn.disabled) return; // ignore extra clicks/submits while one is in flight
    submitBtn.disabled = true;
    const fd = new FormData(form);
    const payload = Object.fromEntries(fd.entries());
    const endpoint = state.authMode === 'login' ? '/api/auth/login' : '/api/auth/register';
    try {
      const data = await apiPost(endpoint, payload);
      state.user = data.user;
      await loadCosmetics();
      render();
      if (!state.user.skillLevel) showSkillOnboarding();
    } catch (err) {
      document.getElementById('auth-error').textContent = err.message;
      submitBtn.disabled = false;
    }
  });
}

// ===================== Play view =====================
const DIFF_DESCRIPTIONS = {
  easy: 'Great for beginners — the bot blunders often and rarely punishes mistakes.',
  medium: 'A solid challenge — thinks a couple moves ahead and rarely hands you a free win.',
  hard: 'Plays a deep search with very few mistakes — expect sharp, punishing chess.',
};

function youtubeAdHtml() {
  return `
    <div class="card youtube-ad">
      <span class="yt-badge">▶ YOUTUBE</span>
      <div class="yt-avatar">😄</div>
      <h4>AverageHappyGuy</h4>
      <div class="yt-handle">@HappyHelpsHealth</div>
      <p class="yt-desc">Wellness tips, good vibes, and the occasional chess ramble. New videos weekly.</p>
      <a class="yt-subscribe" href="https://www.youtube.com/@HappyHelpsHealth" target="_blank" rel="noopener noreferrer">Subscribe on YouTube</a>
    </div>
  `;
}

function renderPlay(main) {
  if (state.game) return renderGame(main);

  main.innerHTML = `
    <h1 class="page-title">Ready to play?</h1>
    <p class="page-subtitle">Challenge a bot or find a live opponent online.</p>
    <div class="play-layout">
      <div class="ad-panel">${youtubeAdHtml()}</div>
      <div class="play-main">
        <div class="grid grid-3 stats-strip" id="play-stats">
          <div class="card stat-mini"><div class="value">—</div><div class="label">Win rate</div></div>
          <div class="card stat-mini"><div class="value">—</div><div class="label">Points</div></div>
          <div class="card stat-mini"><div class="value">—</div><div class="label">Streak</div></div>
        </div>
        <div class="grid grid-3" style="margin-bottom:24px;">
          <div class="card mode-card" id="mode-bot">
            <div class="emoji">🤖</div>
            <h3>Play vs Bot</h3>
            <p>Pick easy, medium, or hard and sharpen your game.</p>
          </div>
          <div class="card mode-card" id="mode-online">
            <div class="emoji">🌐</div>
            <h3>Play Online</h3>
            <p>${state.searching ? 'Searching for an opponent…' : 'Get matched with another player live.'}</p>
          </div>
          <div class="card mode-card" id="mode-teacher">
            <div class="emoji">🧑‍🏫</div>
            <h3>Teacher Mode</h3>
            <p>Pick a teacher and get live hints on openings and best moves.</p>
          </div>
        </div>
        <div class="card" id="bot-options" style="display:none;">
          <h3 style="margin-top:0;">Choose difficulty</h3>
          <div class="difficulty-row">
            <button data-diff="easy" class="diff-btn">😊 Easy</button>
            <button data-diff="medium" class="diff-btn">🙂 Medium</button>
            <button data-diff="hard" class="diff-btn">😤 Hard</button>
          </div>
          <p class="diff-desc" id="diff-desc">${DIFF_DESCRIPTIONS.medium}</p>
          <h3>Choose your side</h3>
          <div class="difficulty-row">
            <button data-color="w" class="color-btn">White</button>
            <button data-color="b" class="color-btn">Black</button>
            <button data-color="random" class="color-btn selected">Random</button>
          </div>
          <button id="start-bot-game" style="margin-top:18px;">Start Game</button>
        </div>
        <div class="card" id="teacher-options" style="display:none;">
          <h3 style="margin-top:0;">Pick your teacher</h3>
          <div class="grid grid-3" id="teacher-grid">
            ${TEACHERS.map((t) => `
              <div class="card teacher-card" data-teacher="${t.id}">
                <div class="emoji">${t.emoji}</div>
                <h4>${escapeHtml(t.name)}</h4>
                <p>${escapeHtml(t.tagline)}</p>
              </div>
            `).join('')}
          </div>
        </div>
        <div class="card" id="online-info" style="margin-top:20px;">
          <h3 style="margin-top:0;">How online matchmaking works</h3>
          <p style="color:var(--muted);font-size:14px;margin:0;">Click "Play Online" and you'll be paired instantly with the next player also looking for a match. If no one's available yet, you'll wait in the queue — keep the tab open and the game starts the moment someone joins. Moves sync live, no refreshing needed.</p>
        </div>
      </div>
    </div>
  `;

  let chosenDiff = 'medium';
  let chosenColor = 'random';

  loadPlayStats();

  document.getElementById('mode-bot').addEventListener('click', () => {
    const panel = document.getElementById('bot-options');
    panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
    document.getElementById('teacher-options').style.display = 'none';
  });
  document.getElementById('mode-teacher').addEventListener('click', () => {
    const panel = document.getElementById('teacher-options');
    panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
    document.getElementById('bot-options').style.display = 'none';
  });
  document.querySelectorAll('.teacher-card').forEach((card) => card.addEventListener('click', async () => {
    const teacherId = card.getAttribute('data-teacher');
    try {
      const data = await apiPost('/api/games/bot', { difficulty: 'medium', color: 'random' });
      enterGame(data.game.id, data.game.whiteId === state.user.id ? 'w' : 'b', true, data.game, null, teacherId);
    } catch (e) { showToast(e.message, 'error'); }
  }));
  document.querySelectorAll('.diff-btn').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('.diff-btn').forEach((x) => x.classList.remove('selected'));
    b.classList.add('selected');
    chosenDiff = b.getAttribute('data-diff');
    document.getElementById('diff-desc').textContent = DIFF_DESCRIPTIONS[chosenDiff];
  }));
  document.querySelectorAll('.color-btn').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('.color-btn').forEach((x) => x.classList.remove('selected'));
    b.classList.add('selected');
    chosenColor = b.getAttribute('data-color');
  }));
  document.querySelector('.diff-btn[data-diff="medium"]').classList.add('selected');

  document.getElementById('start-bot-game').addEventListener('click', async () => {
    try {
      const data = await apiPost('/api/games/bot', { difficulty: chosenDiff, color: chosenColor });
      enterGame(data.game.id, data.game.whiteId === state.user.id ? 'w' : 'b', true, data.game);
    } catch (e) { showToast(e.message, 'error'); }
  });

  document.getElementById('mode-online').addEventListener('click', () => {
    startOnlineSearch();
  });
}

async function loadPlayStats() {
  try {
    const [a, p] = await Promise.all([apiGet('/api/analytics'), apiGet('/api/points')]);
    const el = document.getElementById('play-stats');
    if (!el) return;
    el.innerHTML = `
      <div class="card stat-mini"><div class="value">${a.winRate}%</div><div class="label">Win rate</div></div>
      <div class="card stat-mini"><div class="value">${p.points}</div><div class="label">Points</div></div>
      <div class="card stat-mini"><div class="value">🔥 ${p.streak}</div><div class="label">Streak</div></div>
    `;
  } catch (e) { /* not critical, leave placeholders */ }
}

function startOnlineSearch() {
  if (state.searching) return;
  state.searching = true;
  render();
  connectWs();
  state.ws.addEventListener('open', () => {
    state.ws.send(JSON.stringify({ type: 'find_match' }));
  }, { once: true });
  if (state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ type: 'find_match' }));
  }
}

function connectWs() {
  if (state.ws && state.ws.readyState === WebSocket.OPEN) return;
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
  state.ws = new WebSocket(`${proto}://${window.location.host}`);
  state.ws.onmessage = (evt) => {
    const msg = JSON.parse(evt.data);
    handleWsMessage(msg);
  };
  state.ws.onclose = () => { state.ws = null; };
}

function closeWs() {
  if (state.ws) { try { state.ws.close(); } catch (e) {} state.ws = null; }
}

function handleWsMessage(msg) {
  if (msg.type === 'searching') {
    state.searching = true;
  } else if (msg.type === 'match_found') {
    state.searching = false;
    enterGame(msg.gameId, msg.color, false, null, msg.opponent);
  } else if (msg.type === 'move_made') {
    if (state.game && state.game.id === msg.gameId) {
      const oldBoard = state.game.board.map((row) => row.slice());
      apiGet(`/api/games/${state.game.id}`).then((data) => {
        state.game.turn = data.game.turn;
        state.game.moveList = data.game.moveList;
        state.game.gameStatus = data.game.gameStatus;
        animateAndApplyBoard(oldBoard, data.game.board);
      });
    }
  } else if (msg.type === 'game_over') {
    refreshGameFromServer().then(render);
    refreshUser();
  } else if (msg.type === 'opponent_disconnected') {
    showToast('Your opponent disconnected.', 'error');
  } else if (msg.type === 'illegal_move') {
    showToast('That move is not legal.', 'error');
  } else if (msg.type === 'error') {
    showToast(msg.message, 'error');
  } else if (msg.type === 'emote') {
    floatEmote(msg.emote, false);
  }
}

// ===================== Emote reactions =====================
function floatEmote(text, mine) {
  const board = document.getElementById('board');
  if (!board) return;
  const el = document.createElement('div');
  el.className = 'floating-emote' + (mine ? ' mine' : '');
  el.textContent = text;
  board.appendChild(el);
  setTimeout(() => el.remove(), 1800);
}

function ownedEmotes() {
  if (!state.points || !state.points.rewards) return [];
  const owned = state.points.rewards.filter((r) => r.redeemed && (r.category || categorizeReward(r)) === 'Emote Pack');
  const packNames = owned.map((r) => r.name.slice(r.name.indexOf(':') + 1).trim());
  const PACK_EMOTES = {
    'Classic Reactions': ['👍 GG', '♟️ Nice Move', '😬 Oops'],
    'Taunts': ['😏 Too Easy', '😴 Wake Up', '🫡 Respect'],
    'Animated GG': ['🤝 GG'],
  };
  const all = [];
  packNames.forEach((p) => { (PACK_EMOTES[p] || []).forEach((e) => all.push(e)); });
  return all;
}

async function loadOwnedEmotesIfNeeded() {
  try { state.points = await apiGet('/api/points'); } catch (e) { state.points = state.points || { rewards: [] }; }
}

function sendEmote(text) {
  floatEmote(text, true);
  if (state.game && !state.game.isBotGame && state.ws) {
    try { state.ws.send(JSON.stringify({ type: 'emote', gameId: state.game.id, emote: text })); } catch (e) {}
  }
  const popover = document.getElementById('emote-popover');
  if (popover) popover.classList.remove('open');
}

async function refreshUser() {
  try {
    const data = await apiGet('/api/me');
    state.user = data.user;
  } catch (e) {}
}

async function enterGame(gameId, color, isBot, gameData, opponentName, teacherId) {
  state.searching = false;
  state.selectedSquare = null;
  state.legalDestinations = [];
  if (!gameData) {
    const data = await apiGet(`/api/games/${gameId}`);
    gameData = data.game;
  }
  state.game = {
    id: gameId, color, isBotGame: isBot,
    board: gameData.board, turn: gameData.turn, moveList: gameData.moveList,
    gameStatus: gameData.gameStatus, opponent: opponentName || null,
    botDifficulty: gameData.botDifficulty,
    teacherId: teacherId || null,
    hint: null, hintLoading: false,
    lastMoveSquares: [], celebrated: false,
  };
  render();
}

// ===================== Move animation =====================
function squareVisualPos(r, c, flipped, size) {
  const vr = flipped ? 7 - r : r;
  const vc = flipped ? 7 - c : c;
  return { x: vc * size, y: vr * size };
}

function diffMoves(oldBoard, newBoard) {
  const vacated = [];
  const landed = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const a = oldBoard[r][c];
      const b = newBoard[r][c];
      if (a !== b) {
        if (a) vacated.push({ r, c, piece: a });
        if (b) landed.push({ r, c, piece: b });
      }
    }
  }
  const slides = [];
  const used = new Set();
  for (const l of landed) {
    let idx = -1;
    for (let i = 0; i < vacated.length; i++) {
      if (used.has(i)) continue;
      if (vacated[i].piece === l.piece) { idx = i; break; }
    }
    if (idx >= 0) {
      slides.push({ from: vacated[idx], to: l });
      used.add(idx);
    }
  }
  return slides;
}

function animateAndApplyBoard(oldBoard, newBoard) {
  return new Promise((resolve) => {
    const g = state.game;
    const boardEl = document.getElementById('board');
    if (!g || !boardEl) { if (g) g.board = newBoard; render(); resolve(); return; }

    const flipped = g.color === 'b';
    const size = boardEl.clientWidth / 8;
    const slides = diffMoves(oldBoard, newBoard);
    g.lastMoveSquares = [];
    slides.forEach((s) => { g.lastMoveSquares.push(sqName(s.from.r, s.from.c), sqName(s.to.r, s.to.c)); });

    if (slides.length === 0 || !size) {
      g.board = newBoard;
      render();
      resolve();
      return;
    }

    const ghosts = [];
    for (const s of slides) {
      const fromPos = squareVisualPos(s.from.r, s.from.c, flipped, size);
      const toPos = squareVisualPos(s.to.r, s.to.c, flipped, size);
      const ghost = document.createElement('div');
      ghost.className = 'ghost-piece ' + (s.from.piece[0] === 'w' ? 'white' : 'black') + pieceSetClass();
      ghost.textContent = PIECE_GLYPH[s.from.piece];
      ghost.style.width = size + 'px';
      ghost.style.height = size + 'px';
      ghost.style.left = fromPos.x + 'px';
      ghost.style.top = fromPos.y + 'px';
      boardEl.appendChild(ghost);
      ghosts.push({ el: ghost, dx: toPos.x - fromPos.x, dy: toPos.y - fromPos.y });

      const fromPiece = boardEl.querySelector(`[data-square="${sqName(s.from.r, s.from.c)}"] .piece`);
      if (fromPiece) fromPiece.style.opacity = '0';
      const toPiece = boardEl.querySelector(`[data-square="${sqName(s.to.r, s.to.c)}"] .piece`);
      if (toPiece) toPiece.style.opacity = '0';
    }

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        ghosts.forEach((gh) => { gh.el.style.transform = `translate(${gh.dx}px, ${gh.dy}px)`; });
      });
    });

    setTimeout(() => {
      ghosts.forEach((gh) => gh.el.remove());
      g.board = newBoard;
      render();
      resolve();
    }, 280);
  });
}

// ===================== Win celebration =====================
function launchConfetti() {
  const colors = ['#e08a3c', '#2f7a6b', '#d1495b', '#f6c177', '#3f9d5f'];
  const layer = document.createElement('div');
  layer.className = 'confetti-layer';
  document.body.appendChild(layer);
  for (let i = 0; i < 130; i++) {
    const piece = document.createElement('div');
    piece.className = 'confetti-piece';
    piece.style.left = Math.random() * 100 + 'vw';
    piece.style.background = colors[Math.floor(Math.random() * colors.length)];
    const sz = 6 + Math.random() * 6;
    piece.style.width = sz + 'px';
    piece.style.height = sz + 'px';
    piece.style.animationDuration = (2 + Math.random() * 1.5) + 's';
    piece.style.animationDelay = (Math.random() * 0.4) + 's';
    layer.appendChild(piece);
  }
  setTimeout(() => layer.remove(), 4200);
}

function showWinModal(text) {
  const overlay = document.createElement('div');
  overlay.className = 'win-overlay';
  overlay.innerHTML = `
    <div class="win-modal">
      <div class="win-trophy">🏆</div>
      <h2>${escapeHtml(text)}</h2>
      <p>Nice game — your stats and points have been updated.</p>
      <div style="display:flex; gap:10px; justify-content:center;">
        <button id="win-rematch">Rematch</button>
        <button id="win-close" class="secondary">Back to lobby</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  overlay.querySelector('#win-close').addEventListener('click', () => {
    overlay.remove();
    state.game = null;
    render();
  });
  overlay.querySelector('#win-rematch').addEventListener('click', () => {
    overlay.remove();
    rematch();
  });
  setTimeout(() => { if (overlay.parentNode) overlay.remove(); }, 9000);
}

async function rematch() {
  const g = state.game;
  if (!g) return;
  if (g.isBotGame) {
    try {
      const data = await apiPost('/api/games/bot', { difficulty: g.botDifficulty, color: 'random' });
      enterGame(data.game.id, data.game.whiteId === state.user.id ? 'w' : 'b', true, data.game, null, g.teacherId);
    } catch (e) { showToast(e.message, 'error'); }
  } else {
    state.game = null;
    render();
    startOnlineSearch();
  }
}

async function refreshGameFromServer() {
  if (!state.game) return;
  const data = await apiGet(`/api/games/${state.game.id}`);
  state.game.board = data.game.board;
  state.game.turn = data.game.turn;
  state.game.moveList = data.game.moveList;
  state.game.gameStatus = data.game.gameStatus;
}

function renderGame(main) {
  const g = state.game;
  const flipped = g.color === 'b';
  const rows = flipped ? [...Array(8).keys()].reverse() : [...Array(8).keys()];
  const cols = flipped ? [...Array(8).keys()].reverse() : [...Array(8).keys()];

  let statusHtml = '';
  const gs = g.gameStatus;
  const isOver = !!(gs && gs.status && gs.status !== 'ongoing' && gs.status !== 'check');
  if (gs && gs.status && gs.status !== 'ongoing' && gs.status !== 'check') {
    let cls = 'draw', text = 'Game over — draw';
    if (gs.status === 'checkmate') {
      const youWon = gs.winner === g.color;
      cls = youWon ? 'win' : 'lose';
      text = youWon ? 'Checkmate — you won! 🎉' : 'Checkmate — you lost.';
    } else if (gs.status === 'stalemate') {
      text = 'Stalemate — draw.';
    } else if (gs.status === 'resign') {
      const youWon = gs.winner === g.color;
      cls = youWon ? 'win' : 'lose';
      text = youWon ? 'Opponent resigned — you won! 🎉' : 'You resigned.';
    }
    statusHtml = `<div class="status-banner ${cls}">${text}</div>`;
    if (cls === 'win' && !g.celebrated) {
      g.celebrated = true;
      setTimeout(() => {
        launchConfetti();
        showWinModal(gs.status === 'checkmate' ? 'Checkmate — you won!' : 'You won!');
      }, 60);
    }
  } else if (gs && gs.status === 'check') {
    statusHtml = `<div class="status-banner">Check!</div>`;
  }

  const teacher = g.teacherId ? getTeacherInfo(g.teacherId) : null;
  const canAskTeacher = teacher && !isOver && g.turn === g.color;
  let teacherCard = '';
  if (teacher) {
    teacherCard = `
      <div class="card teacher-panel">
        <h3 style="margin-top:0;">${teacher.emoji} ${escapeHtml(teacher.name)}</h3>
        <button id="ask-teacher-btn" style="width:100%;" ${canAskTeacher ? '' : 'disabled'}>${g.hintLoading ? 'Thinking…' : '💡 Ask for a hint'}</button>
        ${g.hint ? `<div class="teacher-bubble">${escapeHtml(g.hint.explanation)}</div>` : ''}
      </div>
    `;
  }

  main.innerHTML = `
    <h1 class="page-title">${g.isBotGame ? `vs Bot (${capitalize(g.botDifficulty)})` : `Online Match${g.opponent ? ' vs ' + escapeHtml(g.opponent) : ''}`}</h1>
    <p class="page-subtitle">You are playing as ${g.color === 'w' ? 'White' : 'Black'}.</p>
    ${statusHtml}
    <div class="board-wrap">
      <div class="ad-panel">${youtubeAdHtml()}</div>
      <div class="board" id="board"></div>
      <div class="side-panel">
        ${teacherCard}
        <div class="card">
          <h3 style="margin-top:0;">Moves</h3>
          <div class="move-history" id="move-history">${renderMoveHistory(g.moveList)}</div>
        </div>
        <div class="card emote-card">
          <div class="emote-trigger-row">
            <button class="secondary" id="emote-trigger" style="width:100%;">😀 React</button>
          </div>
          <div class="emote-popover" id="emote-popover"></div>
        </div>
        <div class="card">
          ${isOver ? `<button id="rematch-btn" style="width:100%;">Rematch</button>` : `<button class="danger" id="resign-btn" style="width:100%;">Resign</button>`}
          <button class="secondary" id="leave-btn" style="width:100%;margin-top:10px;">Back to Lobby</button>
        </div>
      </div>
    </div>
  `;

  const boardEl = document.getElementById('board');
  for (const r of rows) {
    for (const c of cols) {
      const sq = document.createElement('div');
      const isLight = (r + c) % 2 === 0;
      sq.className = 'sq ' + (isLight ? 'light' : 'dark');
      sq.dataset.square = sqName(r, c);
      addCoordLabels(sq, r, c, r === rows[rows.length - 1], c === cols[0]);
      const piece = g.board[r][c];
      if (piece) {
        const span = document.createElement('span');
        span.className = 'piece ' + (piece[0] === 'w' ? 'white' : 'black') + pieceSetClass();
        span.textContent = PIECE_GLYPH[piece];
        sq.appendChild(span);
      }
      if (state.selectedSquare === sq.dataset.square) sq.classList.add('selected');
      const dest = state.legalDestinations.find((d) => d.to === sq.dataset.square);
      if (dest) sq.classList.add(dest.capture ? 'capture' : 'legal');
      if (g.lastMoveSquares && g.lastMoveSquares.includes(sq.dataset.square)) sq.classList.add('last-move');
      if (g.hint) {
        if (sq.dataset.square === g.hint.from) sq.classList.add('hint-from');
        if (sq.dataset.square === g.hint.to) sq.classList.add('hint-to');
      }
      sq.addEventListener('click', () => onSquareClick(sq.dataset.square));
      boardEl.appendChild(sq);
    }
  }

  if (isOver) {
    document.getElementById('rematch-btn').addEventListener('click', rematch);
  } else {
    document.getElementById('resign-btn').addEventListener('click', async () => {
      if (!confirm('Are you sure you want to resign?')) return;
      if (g.isBotGame) {
        await apiPost(`/api/games/${g.id}/resign`);
        await refreshGameFromServer();
        render();
      } else {
        state.ws.send(JSON.stringify({ type: 'resign', gameId: g.id }));
      }
    });
  }
  document.getElementById('leave-btn').addEventListener('click', () => {
    state.game = null;
    render();
  });

  const emoteTrigger = document.getElementById('emote-trigger');
  const emotePopover = document.getElementById('emote-popover');
  if (emoteTrigger && emotePopover) {
    emoteTrigger.addEventListener('click', async () => {
      const opening = !emotePopover.classList.contains('open');
      if (opening) {
        await loadOwnedEmotesIfNeeded();
        const emotes = ownedEmotes();
        emotePopover.innerHTML = emotes.length
          ? emotes.map((e) => `<button class="emote-option" data-send-emote="${escapeHtml(e)}">${escapeHtml(e)}</button>`).join('')
          : `<div class="muted" style="padding:8px;">No emotes unlocked yet — redeem an Emote Pack on the Points page.</div>`;
        emotePopover.querySelectorAll('[data-send-emote]').forEach((b) => {
          b.addEventListener('click', () => sendEmote(b.getAttribute('data-send-emote')));
        });
      }
      emotePopover.classList.toggle('open', opening);
    });
  }

  const askBtn = document.getElementById('ask-teacher-btn');
  if (askBtn) {
    askBtn.addEventListener('click', async () => {
      if (!g.teacherId) return;
      g.hintLoading = true;
      render();
      try {
        const data = await apiPost(`/api/games/${g.id}/hint`, { teacherId: g.teacherId });
        g.hint = data;
      } catch (e) {
        showToast(e.message, 'error');
      }
      g.hintLoading = false;
      render();
    });
  }
}

function capitalize(s) { return s ? s[0].toUpperCase() + s.slice(1) : s; }

function renderMoveHistory(moveList) {
  if (!moveList || moveList.length === 0) return '<em style="color:#aaa;">No moves yet</em>';
  let html = '';
  for (let i = 0; i < moveList.length; i += 2) {
    const num = i / 2 + 1;
    html += `<div>${num}. ${moveList[i] || ''} ${moveList[i + 1] || ''}</div>`;
  }
  return html;
}

async function onSquareClick(square) {
  const g = state.game;
  if (!g || (g.gameStatus && ['checkmate', 'stalemate', 'draw', 'resign'].includes(g.gameStatus.status))) return;
  if (g.turn !== g.color) { showToast("It's not your turn.", 'error'); return; }

  if (state.selectedSquare) {
    const dest = state.legalDestinations.find((d) => d.to === square);
    if (dest) {
      let promotion = dest.promotion;
      if (promotion) {
        promotion = await askPromotion();
        if (!promotion) { state.selectedSquare = null; state.legalDestinations = []; render(); return; }
      }
      await makeMove(state.selectedSquare, square, promotion);
      state.selectedSquare = null;
      state.legalDestinations = [];
      return;
    }
    // clicking elsewhere: reselect or deselect
    state.selectedSquare = null;
    state.legalDestinations = [];
  }

  const file = square.charCodeAt(0) - 97;
  const rank = 8 - parseInt(square[1], 10);
  const piece = g.board[rank][file];
  if (piece && piece[0] === g.color) {
    state.selectedSquare = square;
    try {
      const data = await apiGet(`/api/games/${g.id}/legal?square=${square}`);
      state.legalDestinations = data.destinations;
    } catch (e) { state.legalDestinations = []; }
  }
  render();
}

function askPromotion() {
  return new Promise((resolve) => {
    const choice = prompt('Promote to (Q, R, B, N):', 'Q');
    if (!choice) return resolve(null);
    const upper = choice.trim().toUpperCase();
    resolve(['Q', 'R', 'B', 'N'].includes(upper) ? upper : 'Q');
  });
}

async function makeMove(from, to, promotion) {
  const g = state.game;
  g.hint = null;
  if (g.isBotGame) {
    const oldBoard = g.board.map((row) => row.slice());
    try {
      const data = await apiPost(`/api/games/${g.id}/move`, { from, to, promotion });
      state.game.turn = data.game.turn;
      state.game.moveList = data.game.moveList;
      state.game.gameStatus = data.game.gameStatus;
      await animateAndApplyBoard(oldBoard, data.game.board);
      if (data.result) refreshUser();
    } catch (e) { showToast(e.message, 'error'); render(); }
  } else {
    connectWs();
    state.ws.send(JSON.stringify({ type: 'move', gameId: g.id, from, to, promotion }));
  }
}

// ===================== Analytics view =====================
function renderEloChartSvg(history, currentElo) {
  const W = 640, H = 220, padL = 44, padR = 16, padT = 16, padB = 28;
  const points = history.map((p) => p.elo).concat([currentElo]);
  if (points.length < 2) {
    return `<div class="chart-empty">Play a few more games to see your Elo trend.</div>`;
  }
  let min = Math.min(...points), max = Math.max(...points);
  if (min === max) { min -= 50; max += 50; }
  const span = max - min;
  const min2 = min - span * 0.12, max2 = max + span * 0.12;
  const span2 = max2 - min2 || 1;
  const innerW = W - padL - padR, innerH = H - padT - padB;
  const x = (i) => padL + (i / (points.length - 1)) * innerW;
  const y = (v) => padT + innerH - ((v - min2) / span2) * innerH;

  // Smooth catmull-rom-ish path via simple cubic bezier between points for a nicer curve.
  const coords = points.map((v, i) => [x(i), y(v)]);
  let pathD = `M ${coords[0][0]},${coords[0][1]}`;
  for (let i = 0; i < coords.length - 1; i++) {
    const [x0, y0] = coords[i];
    const [x1, y1] = coords[i + 1];
    const mx = (x0 + x1) / 2;
    pathD += ` C ${mx},${y0} ${mx},${y1} ${x1},${y1}`;
  }
  const areaD = `${pathD} L ${x(points.length - 1)},${y(min2)} L ${x(0)},${y(min2)} Z`;

  const gridLines = [];
  const steps = 4;
  for (let i = 0; i <= steps; i++) {
    const v = min2 + (span2 * i) / steps;
    const gy = y(v);
    gridLines.push(`<line x1="${padL}" y1="${gy}" x2="${W - padR}" y2="${gy}" stroke="var(--border, #e8dcc8)" stroke-width="1" stroke-dasharray="${i === 0 ? '0' : '3,4'}" />`);
    gridLines.push(`<text x="${padL - 8}" y="${gy + 4}" text-anchor="end" font-size="11" fill="var(--muted, #9a8a72)">${Math.round(v)}</text>`);
  }

  // Light vertical guides for game index, sparse so it doesn't clutter.
  const vSteps = Math.min(5, points.length - 1);
  const vGuides = [];
  if (vSteps > 0) {
    for (let i = 0; i <= vSteps; i++) {
      const idx = Math.round((i / vSteps) * (points.length - 1));
      vGuides.push(`<line x1="${x(idx)}" y1="${padT}" x2="${x(idx)}" y2="${padT + innerH}" stroke="var(--border, #e8dcc8)" stroke-width="1" opacity="0.35" />`);
    }
  }

  const dots = points.map((v, i) => {
    const isLast = i === points.length - 1;
    return `<circle cx="${x(i)}" cy="${y(v)}" r="${isLast ? 5.5 : 3}" fill="${isLast ? '#e08a3c' : '#2f7a6b'}" stroke="#fff" stroke-width="${isLast ? 2 : 1}" />`;
  }).join('');

  const lastX = x(points.length - 1), lastY = y(points[points.length - 1]);

  return `
    <svg viewBox="0 0 ${W} ${H}" class="elo-chart-svg" preserveAspectRatio="none">
      <defs>
        <linearGradient id="eloFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#e08a3c" stop-opacity="0.28" />
          <stop offset="100%" stop-color="#e08a3c" stop-opacity="0.02" />
        </linearGradient>
      </defs>
      ${vGuides.join('')}
      ${gridLines.join('')}
      <path d="${areaD}" fill="url(#eloFill)" />
      <path d="${pathD}" fill="none" stroke="#e08a3c" stroke-width="3" stroke-linecap="round" />
      ${dots}
      <circle cx="${lastX}" cy="${lastY}" r="9" fill="#e08a3c" opacity="0.18" />
    </svg>
  `;
}

function renderFormPills(form) {
  if (!form || form.length === 0) return '<span class="muted">No games yet</span>';
  const cls = { W: 'form-win', L: 'form-loss', D: 'form-draw' };
  return form.map((r) => `<span class="form-pill ${cls[r]}">${r}</span>`).join('');
}

function breakdownBar(label, stats) {
  const pct = stats.games ? stats.winRate : 0;
  return `
    <div class="breakdown-row">
      <div class="breakdown-label">${label} <span class="muted">(${stats.games} game${stats.games === 1 ? '' : 's'})</span></div>
      <div class="breakdown-track"><div class="breakdown-fill" style="width:${pct}%;"></div></div>
      <div class="breakdown-pct">${stats.games ? pct + '%' : '—'}</div>
    </div>
  `;
}

async function renderAnalytics(main) {
  main.innerHTML = `<h1 class="page-title">Analytics</h1><p class="page-subtitle">Your performance at a glance.</p><div class="spinner">Loading…</div>`;
  try {
    const data = await apiGet('/api/analytics');
    main.innerHTML = `
      <h1 class="page-title">Analytics</h1>
      <p class="page-subtitle">Your performance at a glance.</p>
      <div class="grid grid-4">
        <div class="card stat-card"><div class="value">${data.winRate}%</div><div class="label">Win Rate</div></div>
        <div class="card stat-card"><div class="value">${data.accuracy !== null ? data.accuracy + '%' : '—'}</div><div class="label">Accuracy</div></div>
        <div class="card stat-card"><div class="value">${data.gamesPlayed}</div><div class="label">Games Played</div></div>
        <div class="card stat-card"><div class="value">${data.wins}W / ${data.losses}L / ${data.draws}D</div><div class="label">Record</div></div>
      </div>

      <div class="grid grid-2" style="margin-top:16px;">
        <div class="card stat-card">
          <div class="value">🧑‍🏫 ${data.hintsUsed || 0}</div>
          <div class="label">Coach hints requested</div>
        </div>
        <div class="card stat-card">
          <div class="value" style="font-size:16px;font-weight:600;color:var(--muted);">
            ${data.hintsUsed ? "You've leaned on Teacher Mode " + data.hintsUsed + " time" + (data.hintsUsed === 1 ? '' : 's') + ". Try fewer hints next game to test your own reads." : "No hints used yet — try Teacher Mode in Play to learn openings and best moves."}
          </div>
          <div class="label">&nbsp;</div>
        </div>
      </div>

      <div class="card" style="margin-top:20px;">
        <div class="home-section-title">Elo rating over time</div>
        <div class="home-section-sub">Current: <strong>${data.currentElo}</strong> · Peak: <strong>${data.peakElo}</strong> · Lowest: <strong>${data.lowestElo}</strong></div>
        <div class="elo-chart-wrap">${renderEloChartSvg(data.eloHistory, data.currentElo)}</div>
      </div>

      <div class="grid grid-2" style="margin-top:20px;">
        <div class="card">
          <div class="home-section-title">Recent form</div>
          <div class="home-section-sub">Your last ${data.recentForm.length} finished games, oldest to newest.</div>
          <div class="form-row">${renderFormPills(data.recentForm)}</div>
        </div>
        <div class="card">
          <div class="home-section-title">Game length</div>
          <div class="home-section-sub">Average moves per game (full moves, both sides).</div>
          <div class="value" style="font-size:32px;font-weight:800;color:var(--warm-brown);">${data.avgMoves !== null ? data.avgMoves : '—'}</div>
        </div>
      </div>

      <div class="card" style="margin-top:20px;">
        <div class="home-section-title">Win rate breakdown</div>
        <div class="home-section-sub">How you perform across colors and opponent types.</div>
        ${breakdownBar('As White', data.asWhite)}
        ${breakdownBar('As Black', data.asBlack)}
        ${breakdownBar('Vs Bot', data.vsBot)}
        ${breakdownBar('Vs Online players', data.vsOnline)}
      </div>

      <div class="card" style="margin-top:20px;">
        <div class="home-section-title">Vs Bot by difficulty</div>
        ${breakdownBar('Easy', data.byDifficulty.easy)}
        ${breakdownBar('Medium', data.byDifficulty.medium)}
        ${breakdownBar('Hard', data.byDifficulty.hard)}
      </div>
    `;
  } catch (e) {
    main.innerHTML = `<h1 class="page-title">Analytics</h1><p class="page-subtitle">Could not load analytics.</p>`;
  }
}

// ===================== Tournament view =====================
async function renderTournament(main) {
  main.innerHTML = `<h1 class="page-title">Tournaments</h1><p class="page-subtitle">Join upcoming tournaments and compete for the prize pool.</p><div class="spinner">Loading…</div>`;
  try {
    const data = await apiGet('/api/tournaments');
    let vouchers = [];
    try { vouchers = (await apiGet('/api/me/vouchers')).vouchers || []; } catch (e) {}
    const sorted = data.tournaments.slice().sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
    const fun = sorted.filter((t) => t.entryFeeCents === 0);
    const paid = sorted.filter((t) => t.entryFeeCents > 0);
    const voucherFor = (t) => vouchers.find((v) => v.valueCents >= t.entryFeeCents);
    main.innerHTML = `
      <h1 class="page-title">Tournaments</h1>
      <p class="page-subtitle">Join upcoming tournaments and compete for the prize pool.</p>

      <div class="tournament-section">
        <div class="tournament-section-header">
          <span class="tournament-section-icon">🎉</span>
          <div>
            <div class="tournament-section-title">For Fun — Free Entry</div>
            <div class="tournament-section-sub">No buy-in. Just play and climb the prize pool for bragging rights.</div>
          </div>
        </div>
        <div class="tournament-list">
          ${fun.length ? fun.map(renderTournamentCard).join('') : '<p class="muted">No free tournaments scheduled right now.</p>'}
        </div>
      </div>

      <div class="tournament-section" style="margin-top:28px;">
        <div class="tournament-section-header">
          <span class="tournament-section-icon">💰</span>
          <div>
            <div class="tournament-section-title">Pay to Enter</div>
            <div class="tournament-section-sub">Buy-in events with bigger prize pools for serious players.</div>
          </div>
        </div>
        <div class="tournament-list">
          ${paid.length ? paid.map((t) => renderTournamentCard(t, voucherFor(t))).join('') : '<p class="muted">No paid tournaments scheduled right now.</p>'}
        </div>
      </div>
    `;
    document.querySelectorAll('[data-join-tournament]').forEach((btn) => {
      btn.addEventListener('click', () => joinTournament(btn.getAttribute('data-join-tournament')));
    });
    document.querySelectorAll('[data-join-voucher]').forEach((btn) => {
      btn.addEventListener('click', () => joinTournament(btn.getAttribute('data-join-voucher'), btn.getAttribute('data-voucher-reward')));
    });
    document.querySelectorAll('[data-view-tournament]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const t = sorted.find((x) => String(x.id) === btn.getAttribute('data-view-tournament'));
        if (t) openTournamentView(t);
      });
    });
  } catch (e) {
    main.innerHTML = `<h1 class="page-title">Tournaments</h1><p class="page-subtitle">Could not load tournaments.</p>`;
  }
}

function formatDuration(minutes) {
  if (!minutes) return '—';
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

function renderTournamentCard(t, voucher) {
  const date = new Date(t.startsAt);
  const fee = t.entryFeeCents === 0 ? 'Free' : `$${(t.entryFeeCents / 100).toFixed(2)}`;
  const pctFull = t.maxPlayers ? Math.min(100, Math.round((t.playersJoined / t.maxPlayers) * 100)) : 0;
  return `
    <div class="card tournament-card-v2">
      <div class="tc-top">
        <div class="tc-name">${escapeHtml(t.name)}</div>
        ${t.joined ? '<span class="badge joined">Joined ✓</span>' : (t.entryFeeCents === 0 ? '<span class="badge free">Free</span>' : `<span class="badge paid">${fee}</span>`)}
      </div>
      <div class="tc-desc">${escapeHtml(t.description || '')}</div>
      <div class="tc-stats">
        <div class="tc-stat"><span class="tc-stat-label">Starts</span><span class="tc-stat-value">${date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}</span></div>
        <div class="tc-stat"><span class="tc-stat-label">${t.entryFeeCents === 0 ? 'Format' : 'Prize Pool'}</span><span class="tc-stat-value">${t.entryFeeCents === 0 ? 'Just for Fun' : `$${(t.prizePoolCents / 100).toFixed(0)}`}</span></div>
        <div class="tc-stat"><span class="tc-stat-label">Players</span><span class="tc-stat-value">${t.playersJoined} / ${t.maxPlayers}</span></div>
      </div>
      <div class="tc-capacity-track"><div class="tc-capacity-fill" style="width:${pctFull}%;"></div></div>
      <div style="display:flex; gap:8px; margin-top:12px; flex-wrap:wrap;">
        <button class="secondary" data-view-tournament="${t.id}" style="flex:1;">View</button>
        ${t.joined ? '' : `<button data-join-tournament="${t.id}" style="flex:1;">${t.entryFeeCents === 0 ? 'Join Free' : `Pay ${fee} & Join`}</button>`}
        ${!t.joined && voucher ? `<button class="secondary" data-join-voucher="${t.id}" data-voucher-reward="${voucher.rewardId}" style="flex:1;">🎫 Use voucher &amp; join free</button>` : ''}
      </div>
    </div>
  `;
}

function openTournamentView(t) {
  const date = new Date(t.startsAt);
  const fee = t.entryFeeCents === 0 ? 'Free' : `$${(t.entryFeeCents / 100).toFixed(2)}`;
  const overlay = document.createElement('div');
  overlay.className = 'win-overlay';
  overlay.innerHTML = `
    <div class="win-modal tournament-view-modal">
      <h2 style="margin-top:0;">${escapeHtml(t.name)}</h2>
      <p style="color:var(--muted); margin-top:-6px;">${escapeHtml(t.description || '')}</p>
      <div class="tv-grid">
        <div class="tv-stat"><div class="tv-label">Starts</div><div class="tv-value">${date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} · ${date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</div></div>
        <div class="tv-stat"><div class="tv-label">Duration</div><div class="tv-value">${formatDuration(t.durationMinutes)}</div></div>
        <div class="tv-stat"><div class="tv-label">Entry Fee</div><div class="tv-value">${fee}</div></div>
        <div class="tv-stat"><div class="tv-label">Players</div><div class="tv-value">${t.playersJoined} / ${t.maxPlayers}</div></div>
      </div>
      <div class="tv-playing-for">
        <h4>What you're playing for</h4>
        ${t.entryFeeCents > 0
          ? `<div class="tv-prize-pool">💰 $${(t.prizePoolCents / 100).toFixed(0)} prize pool</div>`
          : (t.rewardTiers && t.rewardTiers.length
              ? `<ul class="tv-rewards">${t.rewardTiers.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}</ul>`
              : `<p style="color:var(--muted); font-size:13px; margin:0;">Just for fun — no stakes, just bragging rights.</p>`)}
      </div>
      <button class="secondary" id="tv-close" style="width:100%; margin-top:16px;">Close</button>
    </div>
  `;
  document.body.appendChild(overlay);
  overlay.querySelector('#tv-close').addEventListener('click', () => overlay.remove());
  overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
}

async function joinTournament(id, voucherRewardId) {
  try {
    const data = await apiPost(`/api/tournaments/${id}/join`, voucherRewardId ? { voucherRewardId } : {});
    if (data.checkoutUrl) {
      window.location.href = data.checkoutUrl;
    } else {
      showToast(voucherRewardId ? 'Joined free with your voucher! 🎫' : 'Joined! Good luck. 🏆', 'success');
      renderTournament(document.getElementById('main'));
    }
  } catch (e) { showToast(e.message, 'error'); }
}

// ===================== Plan view =====================
const PLAN_INFO = {
  free: { tagline: 'Best for casual players just getting started.', popular: false },
  plan_5: { tagline: 'Ready to sharpen your game with a few extra perks.', popular: false },
  plan_10: { tagline: 'For players who want full analytics on every game.', popular: false },
  plan_20: { tagline: 'Our best value — most players land here.', popular: true },
  plan_30: { tagline: 'Maximum perks for the ultimate Chess Live experience.', popular: false },
};

let planBillingCycle = 'monthly';

async function renderPlan(main) {
  main.innerHTML = `<h1 class="page-title">Plans</h1><p class="page-subtitle">Upgrade for perks, bonus points, and more.</p><div class="spinner">Loading…</div>`;
  try {
    const data = await apiGet('/api/plans');
    main.innerHTML = `
      <h1 class="page-title">Plans</h1>
      <p class="page-subtitle">Upgrade for perks, bonus points, and more.</p>
      <div class="billing-toggle">
        <button class="billing-btn ${planBillingCycle === 'monthly' ? 'selected' : ''}" data-cycle="monthly">Monthly</button>
        <button class="billing-btn ${planBillingCycle === 'yearly' ? 'selected' : ''}" data-cycle="yearly">Yearly <span class="billing-save">Save ~17%</span></button>
      </div>
      <div class="grid grid-5" id="plan-grid">
        ${data.plans.map(renderPlanCard).join('')}
      </div>
    `;
    document.querySelectorAll('[data-purchase-plan]').forEach((btn) => {
      btn.addEventListener('click', () => purchasePlan(btn.getAttribute('data-purchase-plan')));
    });
    document.querySelectorAll('.billing-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        planBillingCycle = btn.getAttribute('data-cycle');
        document.getElementById('plan-grid').innerHTML = data.plans.map(renderPlanCard).join('');
        document.querySelectorAll('.billing-btn').forEach((b) => b.classList.toggle('selected', b.getAttribute('data-cycle') === planBillingCycle));
        document.querySelectorAll('[data-purchase-plan]').forEach((b) => {
          b.addEventListener('click', () => purchasePlan(b.getAttribute('data-purchase-plan')));
        });
      });
    });
  } catch (e) {
    main.innerHTML = `<h1 class="page-title">Plans</h1><p class="page-subtitle">Could not load plans.</p>`;
  }
}

function renderPlanCard(p) {
  const isCurrent = state.user.plan === p.id;
  const info = PLAN_INFO[p.id] || { tagline: '', popular: false };
  const isYearly = planBillingCycle === 'yearly' && p.priceCents > 0;
  const displayPrice = isYearly ? Math.round(p.priceCents * 10 / 12) : p.priceCents;
  const price = p.priceCents === 0 ? 'Free' : `$${(displayPrice / 100).toFixed(0)}`;
  return `
    <div class="card plan-card ${isCurrent ? 'current' : ''} ${info.popular ? 'popular' : ''}">
      ${info.popular ? '<div class="plan-popular-badge">⭐ Most Popular</div>' : ''}
      <div class="plan-name">${escapeHtml(p.name)}</div>
      <p class="plan-tagline">${escapeHtml(info.tagline)}</p>
      <div class="plan-price">${price}${p.priceCents > 0 ? '<span>/mo</span>' : ''}</div>
      ${isYearly ? `<div class="plan-yearly-note">Billed $${(p.priceCents * 10 / 100).toFixed(0)}/yr — 2 months free</div>` : ''}
      <ul>${p.perks.map((perk) => `<li>${escapeHtml(perk)}</li>`).join('')}</ul>
      ${isCurrent ? '<button disabled style="width:100%;">Current Plan</button>' : `<button data-purchase-plan="${p.id}" style="width:100%;">${p.priceCents === 0 ? 'Switch to Free' : 'Purchase'}</button>`}
    </div>
  `;
}

async function purchasePlan(id) {
  try {
    const data = await apiPost(`/api/plans/${id}/purchase`, { cycle: planBillingCycle });
    if (data.checkoutUrl) {
      window.location.href = data.checkoutUrl;
    } else {
      showToast('Plan updated! 💎', 'success');
      await refreshUser();
      render();
    }
  } catch (e) { showToast(e.message, 'error'); }
}

// ===================== Points view =====================
function renderPointsScale(rewards, points) {
  const sorted = rewards.slice().sort((a, b) => a.costPoints - b.costPoints);
  const top = sorted.length ? sorted[sorted.length - 1].costPoints : 100;
  const maxScale = Math.max(top, points) * 1.05 || 100;
  const fillPct = Math.min(100, (points / maxScale) * 100);

  // Thin out marks that are too close together so the scale stays readable
  // even with a large reward catalog — always keep the first, last, and
  // the next unredeemed reward, drop close neighbors otherwise.
  const MIN_GAP = 3.2;
  let lastPos = -Infinity;
  const visible = sorted.filter((r, i) => {
    const pos = Math.min(100, (r.costPoints / maxScale) * 100);
    const isEdge = i === 0 || i === sorted.length - 1;
    const isNext = points < r.costPoints && (i === 0 || points >= sorted[i - 1].costPoints);
    if (isEdge || isNext || pos - lastPos >= MIN_GAP) {
      lastPos = pos;
      return true;
    }
    return false;
  });

  const marks = visible.map((r) => {
    const pos = Math.min(100, (r.costPoints / maxScale) * 100);
    const reached = points >= r.costPoints;
    return `
      <div class="scale-mark ${reached ? 'reached' : ''}" style="bottom:${pos}%;" title="${escapeHtml(r.icon || '')} ${escapeHtml(r.name)} — ${r.costPoints} pts">
        <span class="scale-mark-dot">${reached ? '✓' : ''}</span>
      </div>
    `;
  }).join('');

  return `
    <div class="points-scale-wrap">
      <div class="points-scale-track">
        <div class="points-scale-fill" style="height:${fillPct}%;"></div>
        ${marks}
        <div class="points-scale-you" style="bottom:${fillPct}%;">${points}</div>
      </div>
      <div class="points-scale-hint">Hover a dot for its reward</div>
    </div>
  `;
}

async function renderPoints(main) {
  main.innerHTML = `<h1 class="page-title">Points & Rewards</h1><p class="page-subtitle">Earn points by playing, redeem them for rewards.</p><div class="spinner">Loading…</div>`;
  try {
    const data = await apiGet('/api/points');
    const nextReward = data.rewards.slice().sort((a, b) => a.costPoints - b.costPoints).find((r) => !r.redeemed && r.costPoints > data.points);
    main.innerHTML = `
      <h1 class="page-title">Points & Rewards</h1>
      <p class="page-subtitle">Earn points by playing, redeem them for rewards.</p>
      <div class="grid grid-2">
        <div class="points-balance">
          <div style="font-size:34px;">⭐</div>
          <div><div class="num">${data.points}</div><div class="lbl">Total points</div></div>
        </div>
        <div class="tournament-points-flare">
          <div class="flame">🏆</div>
          <div><div class="num">${data.tournamentPoints || 0}</div><div class="lbl">Tournament points</div></div>
        </div>
      </div>

      <div class="points-layout">
        <div class="points-scale-col">
          <div class="card" style="text-align:center;">
            <div class="home-section-title">Your progress</div>
            <div class="home-section-sub">${nextReward ? `${nextReward.costPoints - data.points} pts to "${escapeHtml(nextReward.name)}"` : 'All rewards unlocked! 🎉'}</div>
            ${renderPointsScale(data.rewards, data.points)}
          </div>
        </div>
        <div class="points-rewards-col">
          ${renderRewardCategories(data.rewards, data.points)}
        </div>
      </div>
    `;
    document.querySelectorAll('[data-redeem]').forEach((btn) => {
      btn.addEventListener('click', () => redeemReward(btn.getAttribute('data-redeem')));
    });
    document.querySelectorAll('[data-equip]').forEach((btn) => {
      btn.addEventListener('click', () => equipReward(btn.getAttribute('data-equip'), false));
    });
    document.querySelectorAll('[data-unequip]').forEach((btn) => {
      btn.addEventListener('click', () => equipReward(btn.getAttribute('data-unequip'), true));
    });
    document.querySelectorAll('[data-cat-toggle]').forEach((hdr) => {
      hdr.addEventListener('click', () => {
        const body = hdr.nextElementSibling;
        const collapsed = body.classList.toggle('collapsed');
        hdr.classList.toggle('collapsed', collapsed);
      });
    });
  } catch (e) {
    main.innerHTML = `<h1 class="page-title">Points & Rewards</h1><p class="page-subtitle">Could not load points.</p>`;
  }
}

const REWARD_CATEGORY_ORDER = [
  'Profile Flair', 'Avatar Frame', 'Title', 'Username Color', 'Emote Pack',
  'Piece Set', 'Board Skin', 'Tournament Voucher', 'Other',
];
const REWARD_CATEGORY_ICON = {
  'Profile Flair': '🏷️', 'Avatar Frame': '🖼️', 'Title': '📜', 'Username Color': '🎨',
  'Emote Pack': '😀', 'Piece Set': '♟️', 'Board Skin': '🪟', 'Tournament Voucher': '🎫',
  'Other': '🎁',
};

function categorizeReward(r) {
  const idx = r.name.indexOf(':');
  const prefix = idx > -1 ? r.name.slice(0, idx).trim() : 'Other';
  return REWARD_CATEGORY_ORDER.includes(prefix) ? prefix : 'Other';
}

function renderRewardCategories(rewards, points) {
  const byCat = {};
  for (const r of rewards) {
    const cat = categorizeReward(r);
    (byCat[cat] = byCat[cat] || []).push(r);
  }
  const cats = REWARD_CATEGORY_ORDER.filter((c) => byCat[c] && byCat[c].length);
  return cats.map((cat) => {
    const items = byCat[cat].slice().sort((a, b) => a.costPoints - b.costPoints);
    const redeemedCount = items.filter((r) => r.redeemed).length;
    return `
      <div class="reward-category">
        <div class="reward-category-header" data-cat-toggle>
          <span class="reward-category-title">${REWARD_CATEGORY_ICON[cat] || '🎁'} ${escapeHtml(cat)}</span>
          <span class="reward-category-count">${redeemedCount}/${items.length} owned</span>
          <span class="reward-category-chevron">▾</span>
        </div>
        <div class="reward-category-body">
          <div class="grid grid-4">
            ${items.map((r) => renderRewardCard(r, points)).join('')}
          </div>
        </div>
      </div>
    `;
  }).join('');
}

const EQUIPPABLE_CATEGORIES = ['Profile Flair', 'Avatar Frame', 'Title', 'Username Color', 'Piece Set', 'Board Skin'];

function rewardActionHtml(r) {
  const cat = r.category || categorizeReward(r);
  if (!r.redeemed) return '';
  if (EQUIPPABLE_CATEGORIES.includes(cat)) {
    return r.equipped
      ? `<button data-unequip="${r.id}">Equipped ✓ (unequip)</button>`
      : `<button data-equip="${r.id}">Equip</button>`;
  }
  if (cat === 'Tournament Voucher') {
    return r.used
      ? '<button disabled>Used ✓</button>'
      : '<button disabled>Available — use at tournament checkout</button>';
  }
  if (cat === 'Emote Pack') {
    return '<button disabled>Owned — usable in-game 😀</button>';
  }
  return '<button disabled>Redeemed ✓</button>';
}

function renderRewardCard(r, points) {
  const locked = !r.redeemed && points < r.costPoints;
  return `
    <div class="card reward-card ${locked ? 'locked' : ''} ${r.redeemed ? 'redeemed' : ''} ${r.equipped ? 'equipped' : ''}" title="${escapeHtml(r.description || '')}">
      <div class="icon">${r.icon || '🎁'}</div>
      <div class="name">${escapeHtml(r.name)}</div>
      <div class="desc">${escapeHtml(r.description || '')}</div>
      <div class="cost">${r.costPoints} pts</div>
      ${r.redeemed ? rewardActionHtml(r) : `<button data-redeem="${r.id}" ${locked ? 'disabled' : ''}>Redeem</button>`}
    </div>
  `;
}

async function redeemReward(id) {
  try {
    await apiPost(`/api/rewards/${id}/redeem`);
    showToast('Reward redeemed! 🎁', 'success');
    await refreshUser();
    renderPoints(document.getElementById('main'));
    render();
  } catch (e) { showToast(e.message, 'error'); }
}

async function equipReward(id, unequip) {
  try {
    const data = await apiPost(`/api/rewards/${id}/equip`, unequip ? { unequip: true } : {});
    state.user = data.user;
    applyTheme();
    showToast(unequip ? 'Unequipped.' : 'Equipped! ✨', 'success');
    render();
  } catch (e) { showToast(e.message, 'error'); }
}

// ===================== Go =====================
init();
