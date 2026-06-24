'use strict';
require('./load-env')();
const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');

const db = require('./db');
const Auth = require('./auth');
const E = require('./chess/engine');
const Bot = require('./chess/bot');
const Game = require('./game');
const Stripe = require('./stripe');
const Cosmetics = require('./cosmetics');
const Friends = require('./friends');
const Teachers = require('./chess/teachers');
const Openings = require('./chess/openings');
const { attachWebSocketServer } = require('./ws');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function send(res, status, body, headers) {
  const isJson = typeof body === 'object';
  const payload = isJson ? JSON.stringify(body) : body;
  res.writeHead(status, Object.assign({
    'Content-Type': isJson ? 'application/json' : 'text/plain',
    'Content-Length': Buffer.byteLength(payload),
  }, headers || {}));
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1e6) req.destroy();
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch (e) { resolve({}); }
    });
    req.on('error', reject);
  });
}

// Raw (unparsed) body reader — required for Stripe webhook signature verification,
// which is computed over the exact bytes Stripe sent, not a re-serialized JSON object.
function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let len = 0;
    req.on('data', (chunk) => {
      chunks.push(chunk);
      len += chunk.length;
      if (len > 1e6) req.destroy();
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Applies the effects of a paid checkout session to the database. Used by both the
// client-driven confirm endpoint (fast-path UX) and the Stripe webhook (source of truth).
// Idempotent: callers should already have checked payment.status !== 'paid' before calling,
// but this re-checks under a fresh read to avoid double-granting on concurrent calls.
function fulfillPayment(paymentId) {
  const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
  if (!payment || payment.status === 'paid') return false;
  db.prepare('UPDATE payments SET status = ? WHERE id = ?').run('paid', payment.id);
  if (payment.kind === 'tournament_entry') {
    db.prepare('UPDATE tournament_entries SET paid = 1 WHERE tournament_id = ? AND user_id = ?').run(payment.reference_id, payment.user_id);
    const tournamentPoints = Math.max(50, Math.round(payment.amount_cents / 100) * 5);
    db.prepare('UPDATE users SET tournament_points = tournament_points + ? WHERE id = ?').run(tournamentPoints, payment.user_id);
  } else if (payment.kind === 'plan') {
    db.prepare('UPDATE users SET plan = ? WHERE id = ?').run(payment.reference_id, payment.user_id);
  }
  return true;
}

function requireAuth(req, res) {
  const user = Auth.getCurrentUser(req);
  if (!user) { send(res, 401, { error: 'Not authenticated' }); return null; }
  return user;
}

function publicUser(u) {
  if (!u) return null;
  const skin = Cosmetics.boardSkinForStoredTheme(u.board_theme);
  return {
    id: u.id, username: u.username, displayName: u.display_name,
    plan: u.plan, points: u.points, streak: u.streak_count,
    elo: u.elo, skillLevel: u.skill_level,
    boardTheme: u.board_theme, bling: u.bling,
    boardSkin: skin || null,
    title: u.title || null,
    usernameColor: u.username_color || null,
    avatarFrame: u.avatar_frame || null,
    pieceSet: u.piece_set || 'classic',
  };
}

const server = http.createServer(async (req, res) => {
  const parsed = url.parse(req.url, true);
  const pathname = parsed.pathname;

  try {
    if (pathname.startsWith('/api/')) {
      return await handleApi(req, res, pathname, parsed.query);
    }
    return serveStatic(req, res, pathname);
  } catch (err) {
    console.error(err);
    send(res, 500, { error: 'Internal server error' });
  }
});

function serveStatic(req, res, pathname) {
  let filePath = path.join(PUBLIC_DIR, pathname === '/' ? 'index.html' : pathname);
  if (!filePath.startsWith(PUBLIC_DIR)) { send(res, 403, 'Forbidden'); return; }
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      filePath = path.join(PUBLIC_DIR, 'index.html');
    }
    fs.readFile(filePath, (err2, data) => {
      if (err2) return send(res, 404, 'Not found');
      const ext = path.extname(filePath);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      res.end(data);
    });
  });
}

async function handleApi(req, res, pathname, query) {
  const method = req.method;

  // ---- AUTH ----
  if (pathname === '/api/auth/register' && method === 'POST') {
    const body = await readBody(req);
    const { username, email, password, displayName } = body;
    if (!username || !password || username.length < 3 || password.length < 4) {
      return send(res, 400, { error: 'Username (3+) and password (4+) are required.' });
    }
    if (Auth.getUserByUsername(username)) return send(res, 400, { error: 'Username already taken.' });
    let user;
    try {
      user = Auth.createUser({ username, email, password, displayName });
    } catch (err) {
      // Two near-simultaneous registrations for the same username can both pass
      // the check above and race to INSERT; the loser hits the UNIQUE constraint.
      // Treat that the same as "already taken" instead of a raw 500.
      if (String(err && err.message).includes('UNIQUE')) {
        return send(res, 400, { error: 'Username already taken.' });
      }
      throw err;
    }
    const session = Auth.createSession(user.id);
    Auth.setSessionCookie(res, session.token);
    Auth.touchStreak(user);
    return send(res, 200, { user: publicUser(user) });
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    const body = await readBody(req);
    const user = Auth.getUserByUsername(body.username || '');
    if (!user || !Auth.verifyPassword(user, body.password || '')) {
      return send(res, 401, { error: 'Invalid username or password.' });
    }
    const session = Auth.createSession(user.id);
    Auth.setSessionCookie(res, session.token);
    const updated = Auth.touchStreak(user);
    return send(res, 200, { user: publicUser(updated) });
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    const cookies = Auth.parseCookies(req);
    if (cookies[Auth.COOKIE_NAME]) Auth.destroySession(cookies[Auth.COOKIE_NAME]);
    Auth.clearSessionCookie(res);
    return send(res, 200, { ok: true });
  }

  if (pathname === '/api/me' && method === 'GET') {
    const user = Auth.getCurrentUser(req);
    return send(res, 200, { user: publicUser(user) });
  }

  // ---- ANALYTICS ----
  if (pathname === '/api/analytics' && method === 'GET') {
    const user = requireAuth(req, res); if (!user) return;
    return send(res, 200, Game.getUserAnalytics(user.id));
  }

  // ---- TOURNAMENTS ----
  if (pathname === '/api/tournaments' && method === 'GET') {
    const user = Auth.getCurrentUser(req);
    const rows = db.prepare(`SELECT * FROM tournaments ORDER BY starts_at ASC`).all();
    const result = rows.map((t) => {
      const entries = db.prepare('SELECT COUNT(*) c FROM tournament_entries WHERE tournament_id = ? AND paid = 1').get(t.id).c;
      const joined = user ? !!db.prepare('SELECT 1 FROM tournament_entries WHERE tournament_id = ? AND user_id = ? AND paid = 1').get(t.id, user.id) : false;
      return {
        id: t.id, name: t.name, description: t.description,
        entryFeeCents: t.entry_fee_cents, prizePoolCents: t.prize_pool_cents,
        startsAt: t.starts_at, maxPlayers: t.max_players, status: t.status,
        playersJoined: entries, joined,
        durationMinutes: t.duration_minutes || 90,
        rewardTiers: t.reward_tiers ? JSON.parse(t.reward_tiers) : null,
      };
    });
    return send(res, 200, { tournaments: result });
  }

  let m;
  if (pathname === '/api/me/vouchers' && method === 'GET') {
    const user = requireAuth(req, res); if (!user) return;
    const rows = db.prepare(`
      SELECT r.id, r.name, rr.used FROM reward_redemptions rr
      JOIN rewards r ON r.id = rr.reward_id
      WHERE rr.user_id = ?
    `).all(user.id);
    const vouchers = rows
      .filter((r) => Cosmetics.categorizeRewardName(r.name) === 'Tournament Voucher' && !r.used)
      .map((r) => ({ rewardId: r.id, name: r.name, valueCents: Cosmetics.voucherValueCents(r.name) }))
      .filter((v) => v.valueCents);
    return send(res, 200, { vouchers });
  }

  if ((m = pathname.match(/^\/api\/tournaments\/(\d+)\/join$/)) && method === 'POST') {
    const user = requireAuth(req, res); if (!user) return;
    const tournament = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(m[1]);
    if (!tournament) return send(res, 404, { error: 'Tournament not found' });
    const existing = db.prepare('SELECT * FROM tournament_entries WHERE tournament_id = ? AND user_id = ?').get(tournament.id, user.id);
    if (existing && existing.paid) return send(res, 400, { error: 'Already joined' });

    if (tournament.entry_fee_cents === 0) {
      if (existing) db.prepare('UPDATE tournament_entries SET paid = 1 WHERE id = ?').run(existing.id);
      else db.prepare('INSERT INTO tournament_entries (tournament_id, user_id, paid) VALUES (?, ?, 1)').run(tournament.id, user.id);
      db.prepare('UPDATE users SET tournament_points = tournament_points + ? WHERE id = ?').run(20, user.id);
      return send(res, 200, { joined: true });
    }

    const joinBody = await readBody(req).catch(() => ({}));
    if (joinBody && joinBody.voucherRewardId) {
      const reward = db.prepare('SELECT * FROM rewards WHERE id = ?').get(joinBody.voucherRewardId);
      if (!reward || Cosmetics.categorizeRewardName(reward.name) !== 'Tournament Voucher') {
        return send(res, 400, { error: 'Not a valid voucher' });
      }
      const redemption = db.prepare('SELECT * FROM reward_redemptions WHERE user_id = ? AND reward_id = ?').get(user.id, reward.id);
      if (!redemption) return send(res, 403, { error: 'Voucher not unlocked' });
      if (redemption.used) return send(res, 400, { error: 'Voucher already used' });
      const value = Cosmetics.voucherValueCents(reward.name);
      if (!value || value < tournament.entry_fee_cents) return send(res, 400, { error: 'Voucher does not cover this entry fee' });
      db.prepare("UPDATE reward_redemptions SET used = 1, used_at = datetime('now') WHERE id = ?").run(redemption.id);
      if (existing) db.prepare('UPDATE tournament_entries SET paid = 1 WHERE id = ?').run(existing.id);
      else db.prepare('INSERT INTO tournament_entries (tournament_id, user_id, paid) VALUES (?, ?, 1)').run(tournament.id, user.id);
      db.prepare('UPDATE users SET tournament_points = tournament_points + ? WHERE id = ?').run(Math.max(50, Math.round(tournament.entry_fee_cents / 100) * 5), user.id);
      return send(res, 200, { joined: true, viaVoucher: true });
    }

    const successUrl = `http://${req.headers.host}/?checkout=tournament&id=${tournament.id}&session_id={CHECKOUT_SESSION_ID}`;
    const cancelUrl = `http://${req.headers.host}/?checkout=cancelled`;
    const session = await Stripe.createCheckoutSession({
      amountCents: tournament.entry_fee_cents,
      productName: `Tournament Entry: ${tournament.name}`,
      successUrl, cancelUrl,
      metadata: { kind: 'tournament_entry', tournamentId: String(tournament.id), userId: String(user.id) },
    });
    if (!existing) db.prepare('INSERT INTO tournament_entries (tournament_id, user_id, paid, stripe_session_id) VALUES (?, ?, 0, ?)').run(tournament.id, user.id, session.id);
    else db.prepare('UPDATE tournament_entries SET stripe_session_id = ? WHERE id = ?').run(session.id, existing.id);
    db.prepare('INSERT INTO payments (user_id, kind, reference_id, amount_cents, stripe_session_id, status) VALUES (?, ?, ?, ?, ?, ?)')
      .run(user.id, 'tournament_entry', String(tournament.id), tournament.entry_fee_cents, session.id, 'pending');
    return send(res, 200, { checkoutUrl: session.url, mock: !!session.mock });
  }

  if (pathname === '/api/checkout/confirm' && method === 'POST') {
    const user = requireAuth(req, res); if (!user) return;
    const body = await readBody(req);
    const payment = db.prepare('SELECT * FROM payments WHERE stripe_session_id = ?').get(body.sessionId);
    if (!payment) return send(res, 404, { error: 'Payment record not found' });
    if (payment.user_id !== user.id) return send(res, 403, { error: 'This payment does not belong to your account' });
    if (payment.status === 'paid') return send(res, 200, { ok: true, alreadyProcessed: true });
    const sessionData = await Stripe.retrieveCheckoutSession(body.sessionId);
    if (sessionData.payment_status !== 'paid') return send(res, 400, { error: 'Payment not completed' });
    fulfillPayment(payment.id);
    return send(res, 200, { ok: true });
  }

  // Stripe calls this directly (no user session) to confirm payment server-to-server.
  // This is the source of truth for fulfillment — the client-driven /api/checkout/confirm
  // above is just a fast-path UX nicety so users see their plan/entry unlock immediately
  // without waiting on webhook delivery latency.
  if (pathname === '/api/webhooks/stripe' && method === 'POST') {
    const raw = await readRawBody(req);
    let event;
    try {
      event = Stripe.constructEvent(raw, req.headers['stripe-signature'] || '');
    } catch (err) {
      console.error('Stripe webhook signature verification failed:', err.message);
      return send(res, 400, { error: 'Invalid signature' });
    }
    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
      const session = event.data.object;
      const payment = db.prepare('SELECT * FROM payments WHERE stripe_session_id = ?').get(session.id);
      if (payment) fulfillPayment(payment.id);
    }
    return send(res, 200, { received: true });
  }

  // ---- PLANS ----
  if (pathname === '/api/plans' && method === 'GET') {
    const rows = db.prepare('SELECT * FROM plans ORDER BY sort_order ASC').all();
    return send(res, 200, { plans: rows.map((p) => ({ id: p.id, name: p.name, priceCents: p.price_cents, perks: JSON.parse(p.perks) })) });
  }

  if ((m = pathname.match(/^\/api\/plans\/([\w-]+)\/purchase$/)) && method === 'POST') {
    const user = requireAuth(req, res); if (!user) return;
    const plan = db.prepare('SELECT * FROM plans WHERE id = ?').get(m[1]);
    if (!plan) return send(res, 404, { error: 'Plan not found' });
    if (plan.price_cents === 0) {
      db.prepare('UPDATE users SET plan = ? WHERE id = ?').run(plan.id, user.id);
      return send(res, 200, { ok: true, plan: plan.id });
    }
    const body = await readBody(req);
    const cycle = body.cycle === 'yearly' ? 'yearly' : 'monthly';
    // Yearly billing = pay for 10 months, get 12 (2 months free, ~17% off).
    const amountCents = cycle === 'yearly' ? plan.price_cents * 10 : plan.price_cents;
    const successUrl = `http://${req.headers.host}/?checkout=plan&id=${plan.id}&session_id={CHECKOUT_SESSION_ID}`;
    const cancelUrl = `http://${req.headers.host}/?checkout=cancelled`;
    const session = await Stripe.createCheckoutSession({
      amountCents,
      productName: `Chess Live Plan: ${plan.name} (${cycle === 'yearly' ? 'Yearly' : 'Monthly'})`,
      successUrl, cancelUrl,
      metadata: { kind: 'plan', planId: plan.id, userId: String(user.id), cycle },
    });
    db.prepare('INSERT INTO payments (user_id, kind, reference_id, amount_cents, stripe_session_id, status) VALUES (?, ?, ?, ?, ?, ?)')
      .run(user.id, 'plan', plan.id, amountCents, session.id, 'pending');
    return send(res, 200, { checkoutUrl: session.url, mock: !!session.mock });
  }

  // ---- POINTS / REWARDS ----
  // Determine whether a given reward (by category + slug) is the one currently equipped for the user.
  function isRewardEquipped(user, category, slug, icon) {
    if (category === 'Profile Flair') return !!icon && user.bling === icon;
    if (category === 'Board Skin') return user.board_theme === `reward:${slug}`;
    if (category === 'Title') return user.title === slug;
    if (category === 'Username Color') return user.username_color === slug;
    if (category === 'Avatar Frame') return user.avatar_frame === slug;
    if (category === 'Piece Set') return (user.piece_set || 'classic') === slug;
    return false;
  }

  if (pathname === '/api/points' && method === 'GET') {
    const user = requireAuth(req, res); if (!user) return;
    const fresh = Auth.getUserById(user.id);
    const rewards = db.prepare('SELECT * FROM rewards ORDER BY cost_points ASC').all();
    const redemptions = db.prepare('SELECT * FROM reward_redemptions WHERE user_id = ?').all(user.id);
    const redeemedMap = new Map(redemptions.map((r) => [r.reward_id, r]));
    return send(res, 200, {
      points: fresh.points,
      streak: fresh.streak_count,
      tournamentPoints: fresh.tournament_points || 0,
      rewards: rewards.map((r) => {
        const category = Cosmetics.categorizeRewardName(r.name);
        const slug = Cosmetics.slugForReward(category, r.name);
        const redemption = redeemedMap.get(r.id);
        return {
          id: r.id, name: r.name, description: r.description, costPoints: r.cost_points,
          icon: r.icon, redeemed: !!redemption,
          category, slug,
          equipped: redemption ? isRewardEquipped(fresh, category, slug, r.icon) : false,
          used: redemption ? !!redemption.used : false,
        };
      }),
    });
  }

  if ((m = pathname.match(/^\/api\/rewards\/(\d+)\/redeem$/)) && method === 'POST') {
    const user = requireAuth(req, res); if (!user) return;
    const reward = db.prepare('SELECT * FROM rewards WHERE id = ?').get(m[1]);
    if (!reward) return send(res, 404, { error: 'Reward not found' });
    const already = db.prepare('SELECT 1 FROM reward_redemptions WHERE user_id = ? AND reward_id = ?').get(user.id, reward.id);
    if (already) return send(res, 400, { error: 'Already redeemed' });
    const fresh = Auth.getUserById(user.id);
    if (fresh.points < reward.cost_points) return send(res, 400, { error: 'Not enough points' });
    db.prepare('UPDATE users SET points = points - ? WHERE id = ?').run(reward.cost_points, user.id);
    db.prepare('INSERT INTO reward_redemptions (user_id, reward_id) VALUES (?, ?)').run(user.id, reward.id);
    return send(res, 200, { ok: true });
  }

  // Equip a cosmetic reward (Profile Flair, Board Skin, Title, Username Color, Avatar Frame, Piece Set).
  if ((m = pathname.match(/^\/api\/rewards\/(\d+)\/equip$/)) && method === 'POST') {
    const user = requireAuth(req, res); if (!user) return;
    const reward = db.prepare('SELECT * FROM rewards WHERE id = ?').get(m[1]);
    if (!reward) return send(res, 404, { error: 'Reward not found' });
    const owned = db.prepare('SELECT 1 FROM reward_redemptions WHERE user_id = ? AND reward_id = ?').get(user.id, reward.id);
    if (!owned) return send(res, 403, { error: 'Reward not unlocked' });
    const category = Cosmetics.categorizeRewardName(reward.name);
    const slug = Cosmetics.slugForReward(category, reward.name);
    if (category !== 'Profile Flair' && !slug) return send(res, 400, { error: 'This reward cannot be equipped' });
    const body = await readBody(req).catch(() => ({}));
    const unequip = !!(body && body.unequip);
    if (category === 'Profile Flair') {
      // Reward icons are already a literal emoji — reuse the users.bling column directly.
      db.prepare('UPDATE users SET bling = ? WHERE id = ?').run(unequip ? '' : (reward.icon || ''), user.id);
    } else if (category === 'Board Skin') {
      db.prepare('UPDATE users SET board_theme = ? WHERE id = ?').run(unequip ? 'classic' : `reward:${slug}`, user.id);
    } else if (category === 'Title') {
      db.prepare('UPDATE users SET title = ? WHERE id = ?').run(unequip ? null : slug, user.id);
    } else if (category === 'Username Color') {
      db.prepare('UPDATE users SET username_color = ? WHERE id = ?').run(unequip ? null : slug, user.id);
    } else if (category === 'Avatar Frame') {
      db.prepare('UPDATE users SET avatar_frame = ? WHERE id = ?').run(unequip ? null : slug, user.id);
    } else if (category === 'Piece Set') {
      db.prepare('UPDATE users SET piece_set = ? WHERE id = ?').run(unequip ? 'classic' : slug, user.id);
    } else {
      return send(res, 400, { error: 'This reward type is not equippable' });
    }
    return send(res, 200, { user: publicUser(Auth.getUserById(user.id)) });
  }

  // ---- GAMES (history) ----
  if (pathname === '/api/games/history' && method === 'GET') {
    const user = requireAuth(req, res); if (!user) return;
    const history = Game.getUserGameHistory(user.id, 50);
    return send(res, 200, { games: history });
  }

  // ---- GAMES (vs Bot) ----
  if (pathname === '/api/games/bot' && method === 'POST') {
    const user = requireAuth(req, res); if (!user) return;
    const body = await readBody(req);
    const difficulty = ['easy', 'medium', 'hard'].includes(body.difficulty) ? body.difficulty : 'medium';
    const color = ['w', 'b', 'random'].includes(body.color) ? body.color : 'random';
    const game = Game.createBotGame(user.id, difficulty, color);
    return send(res, 200, { game: serializeGame(game) });
  }

  if ((m = pathname.match(/^\/api\/games\/(\d+)$/)) && method === 'GET') {
    const user = requireAuth(req, res); if (!user) return;
    const game = Game.getGame(m[1]);
    if (!game || (game.white_id !== user.id && game.black_id !== user.id)) return send(res, 404, { error: 'Game not found' });
    return send(res, 200, { game: serializeGame(game) });
  }

  if ((m = pathname.match(/^\/api\/games\/(\d+)\/replay$/)) && method === 'GET') {
    const user = requireAuth(req, res); if (!user) return;
    const game = Game.getGame(m[1]);
    if (!game || (game.white_id !== user.id && game.black_id !== user.id)) return send(res, 404, { error: 'Game not found' });
    const snapshots = Game.getReplaySnapshots(game.move_list);
    return send(res, 200, { snapshots, yourColor: game.white_id === user.id ? 'w' : 'b' });
  }

  if ((m = pathname.match(/^\/api\/games\/(\d+)\/legal$/)) && method === 'GET') {
    const user = requireAuth(req, res); if (!user) return;
    const game = Game.getGame(m[1]);
    if (!game || (game.white_id !== user.id && game.black_id !== user.id)) return send(res, 404, { error: 'Game not found' });
    const state = Game.replayState(game.move_list);
    const square = query.square;
    if (!square) return send(res, 400, { error: 'square required' });
    const file = square.charCodeAt(0) - 97;
    const rank = 8 - parseInt(square[1], 10);
    const moves = E.legalMovesFrom(state, rank, file);
    const destinations = moves.map((mv) => ({ to: E.sqName(mv.to.row, mv.to.col), promotion: mv.promotion || null, capture: !!mv.capture, castle: mv.castle || null }));
    return send(res, 200, { destinations, turn: state.turn });
  }

  if ((m = pathname.match(/^\/api\/games\/(\d+)\/move$/)) && method === 'POST') {
    const user = requireAuth(req, res); if (!user) return;
    const body = await readBody(req);
    const game = Game.getGame(m[1]);
    if (!game || (game.white_id !== user.id && game.black_id !== user.id)) return send(res, 404, { error: 'Game not found' });
    if (game.status !== 'ongoing') return send(res, 400, { error: 'Game already finished' });
    let state = Game.replayState(game.move_list);
    const playerColor = game.white_id === user.id ? 'w' : 'b';
    if (state.turn !== playerColor) return send(res, 400, { error: 'Not your turn' });
    const move = Game.findMoveBySquares(state, body.from, body.to, body.promotion);
    if (!move) return send(res, 400, { error: 'Illegal move' });
    const applied = E.applyMove(state, move);
    state = applied.state;
    Game.persistMove(game, state, move);
    let status = E.gameStatus(state);
    let finalResult = null;
    if (['checkmate', 'stalemate', 'draw'].includes(status.status)) {
      finalResult = Game.finishGame(game, status);
    } else if (game.is_bot_game && state.turn === game.bot_color) {
      const botMove = Bot.pickBotMove(state, game.bot_difficulty);
      if (botMove) {
        const botApplied = E.applyMove(state, botMove);
        state = botApplied.state;
        Game.persistMove(game, state, botMove);
        status = E.gameStatus(state);
        if (['checkmate', 'stalemate', 'draw'].includes(status.status)) {
          finalResult = Game.finishGame(game, status);
        }
      }
    }
    const updated = Game.getGame(game.id);
    return send(res, 200, { game: serializeGame(updated), status, result: finalResult });
  }

  // ---- TEACHER MODE ----
  if (pathname === '/api/teachers' && method === 'GET') {
    return send(res, 200, { teachers: Teachers.TEACHERS });
  }

  if ((m = pathname.match(/^\/api\/games\/(\d+)\/hint$/)) && method === 'POST') {
    const user = requireAuth(req, res); if (!user) return;
    const body = await readBody(req);
    const game = Game.getGame(m[1]);
    if (!game || (game.white_id !== user.id && game.black_id !== user.id)) return send(res, 404, { error: 'Game not found' });
    if (game.status !== 'ongoing') return send(res, 400, { error: 'Game already finished' });
    const state = Game.replayState(game.move_list);
    const playerColor = game.white_id === user.id ? 'w' : 'b';
    if (state.turn !== playerColor) return send(res, 400, { error: 'Not your turn' });
    const best = Bot.pickBotMove(state, 'hard');
    if (!best) return send(res, 400, { error: 'No moves available' });
    const applied = E.applyMove(state, best);
    const san = E.toSAN(state, best, applied.state);
    const teacherId = Teachers.getTeacher(body.teacherId) ? body.teacherId : 'coach-tia';
    const openingName = Openings.detectOpening(state.moveList);
    const ctx = {
      san,
      pieceType: E.typeOf(best.piece),
      capture: !!best.capture,
      check: E.inCheck(applied.state, applied.state.turn),
      castle: best.castle || null,
      promotion: best.promotion || null,
      openingName,
      moveNumber: state.moveList.length,
    };
    const explanation = Teachers.explainMove(teacherId, ctx);
    db.prepare('UPDATE users SET hints_used = hints_used + 1 WHERE id = ?').run(user.id);
    return send(res, 200, {
      san,
      from: E.sqName(best.from.row, best.from.col),
      to: E.sqName(best.to.row, best.to.col),
      explanation,
      openingName,
      teacher: Teachers.getTeacher(teacherId),
    });
  }

  // ---- COSMETICS ----
  if (pathname === '/api/cosmetics' && method === 'GET') {
    const user = requireAuth(req, res); if (!user) return;
    const purchased = new Set(db.prepare('SELECT cosmetic_id FROM cosmetic_unlocks WHERE user_id = ?').all(user.id).map((r) => r.cosmetic_id));
    const catalog = Cosmetics.catalogWithStatus(user, purchased);
    return send(res, 200, { ...catalog, equipped: { boardTheme: user.board_theme, bling: user.bling } });
  }

  if (pathname === '/api/cosmetics/unlock' && method === 'POST') {
    const user = requireAuth(req, res); if (!user) return;
    const body = await readBody(req);
    const item = Cosmetics.findItem(body.type, body.id);
    if (!item) return send(res, 404, { error: 'Cosmetic not found' });
    const purchased = new Set(db.prepare('SELECT cosmetic_id FROM cosmetic_unlocks WHERE user_id = ?').all(user.id).map((r) => r.cosmetic_id));
    if (Cosmetics.isUnlocked(user, body.type, body.id, purchased)) return send(res, 400, { error: 'Already unlocked' });
    const fresh = Auth.getUserById(user.id);
    if (fresh.points < item.pointsCost) return send(res, 400, { error: 'Not enough points' });
    db.prepare('UPDATE users SET points = points - ? WHERE id = ?').run(item.pointsCost, user.id);
    db.prepare('INSERT OR IGNORE INTO cosmetic_unlocks (user_id, cosmetic_id) VALUES (?, ?)').run(user.id, body.id);
    return send(res, 200, { ok: true, points: fresh.points - item.pointsCost });
  }

  if (pathname === '/api/me/cosmetics' && method === 'PUT') {
    const user = requireAuth(req, res); if (!user) return;
    const body = await readBody(req);
    const purchased = new Set(db.prepare('SELECT cosmetic_id FROM cosmetic_unlocks WHERE user_id = ?').all(user.id).map((r) => r.cosmetic_id));
    if (body.boardTheme) {
      if (!Cosmetics.isUnlocked(user, 'boardTheme', body.boardTheme, purchased)) return send(res, 403, { error: 'Board theme not unlocked' });
      db.prepare('UPDATE users SET board_theme = ? WHERE id = ?').run(body.boardTheme, user.id);
    }
    if (body.bling !== undefined) {
      if (!Cosmetics.isUnlocked(user, 'bling', body.bling || 'none', purchased)) return send(res, 403, { error: 'Bling not unlocked' });
      const item = Cosmetics.findItem('bling', body.bling || 'none');
      db.prepare('UPDATE users SET bling = ? WHERE id = ?').run(item ? item.emoji : '', user.id);
    }
    return send(res, 200, { user: publicUser(Auth.getUserById(user.id)) });
  }

  // ---- PROFILE / SKILL ----
  if (pathname === '/api/me/skill' && method === 'POST') {
    const user = requireAuth(req, res); if (!user) return;
    const body = await readBody(req);
    if (!Auth.SKILL_STARTING_ELO[body.skillLevel]) return send(res, 400, { error: 'Invalid skill level' });
    const updated = Auth.setSkillLevel(user.id, body.skillLevel);
    return send(res, 200, { user: publicUser(updated) });
  }

  if (pathname === '/api/me/profile' && method === 'PUT') {
    const user = requireAuth(req, res); if (!user) return;
    const body = await readBody(req);
    if (body.displayName !== undefined) {
      const name = String(body.displayName).trim().slice(0, 30);
      db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(name || user.username, user.id);
    }
    return send(res, 200, { user: publicUser(Auth.getUserById(user.id)) });
  }

  // ---- FRIENDS ----
  if (pathname === '/api/friends' && method === 'GET') {
    const user = requireAuth(req, res); if (!user) return;
    return send(res, 200, Friends.getFriendsData(user.id));
  }

  if (pathname === '/api/friends/request' && method === 'POST') {
    const user = requireAuth(req, res); if (!user) return;
    const body = await readBody(req);
    const result = Friends.sendRequest(user.id, (body.username || '').trim());
    if (result.error) return send(res, 400, { error: result.error });
    return send(res, 200, result);
  }

  if ((m = pathname.match(/^\/api\/friends\/(\d+)\/accept$/)) && method === 'POST') {
    const user = requireAuth(req, res); if (!user) return;
    const result = Friends.acceptRequest(user.id, Number(m[1]));
    if (result.error) return send(res, 400, { error: result.error });
    return send(res, 200, result);
  }

  if ((m = pathname.match(/^\/api\/friends\/(\d+)\/decline$/)) && method === 'POST') {
    const user = requireAuth(req, res); if (!user) return;
    const result = Friends.declineRequest(user.id, Number(m[1]));
    if (result.error) return send(res, 400, { error: result.error });
    return send(res, 200, result);
  }

  if ((m = pathname.match(/^\/api\/friends\/(\d+)$/)) && method === 'DELETE') {
    const user = requireAuth(req, res); if (!user) return;
    const result = Friends.removeFriend(user.id, Number(m[1]));
    return send(res, 200, result);
  }

  if ((m = pathname.match(/^\/api\/games\/(\d+)\/resign$/)) && method === 'POST') {
    const user = requireAuth(req, res); if (!user) return;
    const game = Game.getGame(m[1]);
    if (!game || (game.white_id !== user.id && game.black_id !== user.id)) return send(res, 404, { error: 'Game not found' });
    if (game.status !== 'ongoing') return send(res, 400, { error: 'Game already finished' });
    const resignColor = game.white_id === user.id ? 'w' : 'b';
    const winner = resignColor === 'w' ? 'b' : 'w';
    const result = Game.finishGame(game, { status: 'resign', winner });
    notifyGameOver(game.id, result);
    return send(res, 200, { ok: true, result });
  }

  return send(res, 404, { error: 'Not found' });
}

function serializeGame(game) {
  const state = Game.replayState(game.move_list);
  return {
    id: game.id,
    whiteId: game.white_id,
    blackId: game.black_id,
    isBotGame: !!game.is_bot_game,
    botDifficulty: game.bot_difficulty,
    botColor: game.bot_color,
    status: game.status,
    result: game.result,
    fen: state.fen || E.toFEN(state),
    board: state.board,
    turn: state.turn,
    moveList: state.moveList,
    moveCount: game.move_list.length,
    gameStatus: E.gameStatus(state),
  };
}

// ===================== WebSocket: online matchmaking & play =====================
const waitingQueue = []; // { conn, userId, displayName }
const onlineConnections = new Map(); // gameId -> { w: conn, b: conn }

function notifyGameOver(gameId, result) {
  const conns = onlineConnections.get(gameId);
  if (!conns) return;
  const payload = { type: 'game_over', gameId, result };
  if (conns.w) conns.w.send(payload);
  if (conns.b) conns.b.send(payload);
}

attachWebSocketServer(server, (conn, req) => {
  const user = Auth.getCurrentUser(req);
  if (!user) { conn.send({ type: 'error', message: 'Not authenticated' }); conn.close(); return; }

  conn.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch (e) { return; }

    if (msg.type === 'find_match') {
      // remove if already queued
      const idx = waitingQueue.findIndex((w) => w.userId === user.id);
      if (idx !== -1) waitingQueue.splice(idx, 1);
      if (waitingQueue.length > 0) {
        const opponent = waitingQueue.shift();
        if (opponent.userId === user.id) { waitingQueue.push({ conn, userId: user.id, displayName: user.display_name }); return; }
        const whiteFirst = Math.random() < 0.5;
        const whiteEntry = whiteFirst ? opponent : { conn, userId: user.id, displayName: user.display_name };
        const blackEntry = whiteFirst ? { conn, userId: user.id, displayName: user.display_name } : opponent;
        const game = Game.createOnlineGame(whiteEntry.userId, blackEntry.userId);
        onlineConnections.set(game.id, { w: whiteEntry.conn, b: blackEntry.conn });
        whiteEntry.conn.gameId = game.id; whiteEntry.conn.color = 'w';
        blackEntry.conn.gameId = game.id; blackEntry.conn.color = 'b';
        const state = Game.replayState(game.move_list);
        whiteEntry.conn.send({ type: 'match_found', gameId: game.id, color: 'w', opponent: blackEntry.displayName, fen: E.toFEN(state) });
        blackEntry.conn.send({ type: 'match_found', gameId: game.id, color: 'b', opponent: whiteEntry.displayName, fen: E.toFEN(state) });
      } else {
        waitingQueue.push({ conn, userId: user.id, displayName: user.display_name });
        conn.send({ type: 'searching' });
      }
      return;
    }

    if (msg.type === 'cancel_search') {
      const idx = waitingQueue.findIndex((w) => w.userId === user.id);
      if (idx !== -1) waitingQueue.splice(idx, 1);
      return;
    }

    if (msg.type === 'move') {
      const game = Game.getGame(msg.gameId);
      if (!game || game.status !== 'ongoing') return;
      const playerColor = game.white_id === user.id ? 'w' : game.black_id === user.id ? 'b' : null;
      if (!playerColor) return;
      let state = Game.replayState(game.move_list);
      if (state.turn !== playerColor) return;
      const move = Game.findMoveBySquares(state, msg.from, msg.to, msg.promotion);
      if (!move) { conn.send({ type: 'illegal_move' }); return; }
      const applied = E.applyMove(state, move);
      state = applied.state;
      Game.persistMove(game, state, move);
      const status = E.gameStatus(state);
      let result = null;
      if (['checkmate', 'stalemate', 'draw'].includes(status.status)) {
        result = Game.finishGame(game, status);
      }
      const conns = onlineConnections.get(game.id) || {};
      const payload = { type: 'move_made', gameId: game.id, from: msg.from, to: msg.to, promotion: msg.promotion, fen: E.toFEN(state), turn: state.turn, status, san: applied.san };
      if (conns.w) conns.w.send(payload);
      if (conns.b) conns.b.send(payload);
      if (result) notifyGameOver(game.id, result);
      return;
    }

    if (msg.type === 'emote') {
      const conns = onlineConnections.get(msg.gameId);
      if (!conns) return;
      const sender = conn.color === 'w' ? conns.b : conns.w;
      if (sender) sender.send({ type: 'emote', gameId: msg.gameId, emote: String(msg.emote || '').slice(0, 40) });
      return;
    }

    if (msg.type === 'resign') {
      const game = Game.getGame(msg.gameId);
      if (!game || game.status !== 'ongoing') return;
      const resignColor = game.white_id === user.id ? 'w' : game.black_id === user.id ? 'b' : null;
      if (!resignColor) return;
      const winner = resignColor === 'w' ? 'b' : 'w';
      const result = Game.finishGame(game, { status: 'resign', winner });
      notifyGameOver(game.id, result);
      return;
    }
  });

  conn.on('close', () => {
    const idx = waitingQueue.findIndex((w) => w.conn === conn);
    if (idx !== -1) waitingQueue.splice(idx, 1);
    if (conn.gameId) {
      const conns = onlineConnections.get(conn.gameId);
      if (conns) {
        const otherSide = conn.color === 'w' ? conns.b : conns.w;
        if (otherSide) otherSide.send({ type: 'opponent_disconnected' });
      }
    }
  });
});

server.listen(PORT, () => {
  console.log(`Chess Live server running on http://localhost:${PORT}`);
  if (Stripe.MOCK_MODE) console.log('Stripe is in MOCK MODE (no STRIPE_SECRET_KEY set) — payments are simulated.');
});

module.exports = server;
