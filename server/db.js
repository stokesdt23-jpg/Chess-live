'use strict';
const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

// Allow overriding where the SQLite file lives via DATA_DIR (e.g. pointed at a
// host's persistent disk mount in production). Defaults to ./data for local dev.
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_PATH = path.join(DATA_DIR, 'chesslive.db');

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  email TEXT UNIQUE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  display_name TEXT,
  plan TEXT NOT NULL DEFAULT 'free',
  points INTEGER NOT NULL DEFAULT 0,
  tournament_points INTEGER NOT NULL DEFAULT 0,
  streak_count INTEGER NOT NULL DEFAULT 0,
  last_active_date TEXT,
  elo INTEGER NOT NULL DEFAULT 1200,
  skill_level TEXT,
  board_theme TEXT NOT NULL DEFAULT 'classic',
  bling TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS games (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  white_id INTEGER REFERENCES users(id),
  black_id INTEGER REFERENCES users(id),
  is_bot_game INTEGER NOT NULL DEFAULT 0,
  bot_difficulty TEXT,
  bot_color TEXT,
  fen TEXT NOT NULL,
  move_list TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'ongoing',
  result TEXT,
  winner_id INTEGER,
  accuracy_white REAL,
  accuracy_black REAL,
  elo_white_after INTEGER,
  elo_black_after INTEGER,
  tournament_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tournaments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT,
  entry_fee_cents INTEGER NOT NULL DEFAULT 0,
  prize_pool_cents INTEGER NOT NULL DEFAULT 0,
  starts_at TEXT NOT NULL,
  max_players INTEGER NOT NULL DEFAULT 32,
  status TEXT NOT NULL DEFAULT 'upcoming',
  duration_minutes INTEGER NOT NULL DEFAULT 90,
  reward_tiers TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tournament_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  paid INTEGER NOT NULL DEFAULT 0,
  stripe_session_id TEXT,
  joined_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(tournament_id, user_id)
);

CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  price_cents INTEGER NOT NULL,
  perks TEXT NOT NULL,
  sort_order INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rewards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT,
  cost_points INTEGER NOT NULL,
  icon TEXT
);

CREATE TABLE IF NOT EXISTS reward_redemptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  reward_id INTEGER NOT NULL REFERENCES rewards(id),
  redeemed_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL, -- 'plan' | 'tournament_entry'
  reference_id TEXT,
  amount_cents INTEGER NOT NULL,
  stripe_session_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS cosmetic_unlocks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  cosmetic_id TEXT NOT NULL,
  unlocked_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, cosmetic_id)
);

CREATE TABLE IF NOT EXISTS friendships (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  friend_id INTEGER NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'accepted'
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, friend_id)
);
`);

// ---- Migrate existing databases (add columns that may not exist yet) ----
function ensureColumn(table, column, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  }
}
ensureColumn('users', 'elo', "elo INTEGER NOT NULL DEFAULT 1200");
ensureColumn('users', 'skill_level', 'skill_level TEXT');
ensureColumn('users', 'board_theme', "board_theme TEXT NOT NULL DEFAULT 'classic'");
ensureColumn('users', 'bling', "bling TEXT NOT NULL DEFAULT ''");
ensureColumn('users', 'tournament_points', "tournament_points INTEGER NOT NULL DEFAULT 0");
ensureColumn('users', 'hints_used', "hints_used INTEGER NOT NULL DEFAULT 0");
ensureColumn('users', 'title', 'title TEXT');
ensureColumn('users', 'username_color', 'username_color TEXT');
ensureColumn('users', 'avatar_frame', 'avatar_frame TEXT');
ensureColumn('users', 'piece_set', "piece_set TEXT NOT NULL DEFAULT 'classic'");
ensureColumn('reward_redemptions', 'used', 'used INTEGER NOT NULL DEFAULT 0');
ensureColumn('reward_redemptions', 'used_at', 'used_at TEXT');
ensureColumn('games', 'elo_white_after', 'elo_white_after INTEGER');
ensureColumn('games', 'elo_black_after', 'elo_black_after INTEGER');
ensureColumn('tournaments', 'duration_minutes', 'duration_minutes INTEGER NOT NULL DEFAULT 90');
ensureColumn('tournaments', 'reward_tiers', 'reward_tiers TEXT');

// Seed plans if empty
const planCount = db.prepare('SELECT COUNT(*) AS c FROM plans').get().c;
if (planCount === 0) {
  const insertPlan = db.prepare('INSERT INTO plans (id, name, price_cents, perks, sort_order) VALUES (?, ?, ?, ?, ?)');
  insertPlan.run('free', 'Pawn', 0, JSON.stringify([
    'Play vs bot (Easy & Medium)',
    'Join free tournaments',
    'Basic analytics',
  ]), 0);
  insertPlan.run('plan_5', 'Knight', 500, JSON.stringify([
    'Everything in Pawn',
    'Hard bot difficulty unlocked',
    '+10% points on every win',
    'Custom board themes',
  ]), 1);
  insertPlan.run('plan_10', 'Bishop', 1000, JSON.stringify([
    'Everything in Knight',
    'Full game analytics & accuracy breakdown',
    'Priority matchmaking',
    '+25% points on every win',
  ]), 2);
  insertPlan.run('plan_20', 'Rook', 2000, JSON.stringify([
    'Everything in Bishop',
    'Free entry to 2 paid tournaments / month',
    'Unlimited game history & replays',
    '+50% points on every win',
  ]), 3);
  insertPlan.run('plan_30', 'Queen', 3000, JSON.stringify([
    'Everything in Rook',
    'Free entry to ALL tournaments',
    'Exclusive Queen profile badge & flair',
    '+100% points on every win',
    'Early access to new features',
  ]), 4);
}

// Seed rewards — backfill any missing ones by name so existing installs pick up new tiers too.
const REWARD_TIERS = [
  ['Profile Flair: Star', 'A simple star badge next to your name', 50, '⭐'],
  ['Profile Flair: Fire Streak', 'A flame badge next to your name', 150, '🔥'],
  ['Board Skin: Walnut', 'Unlock a warm walnut wood board theme', 200, '🪵'],
  ['Piece Set: Classic Staunton', 'Unlock the classic Staunton piece set', 250, '♞'],
  ['Profile Flair: Target', 'A target badge for the sharpshooters', 300, '🎯'],
  ['Board Skin: Marble', 'Unlock an elegant marble board theme', 350, '⬜'],
  ['Profile Flair: Lightning', 'A lightning badge for blitz players', 450, '⚡'],
  ['Tournament Voucher ($5)', 'Free entry to any $5 tournament', 600, '🎟️'],
  ['Profile Flair: Unicorn', 'A rare unicorn badge', 750, '🦄'],
  ['Profile Flair: Golden Crown', 'A golden crown badge for top players', 1000, '👑'],
  ['Tournament Voucher ($20)', 'Free entry to any $20 tournament', 1500, '🎫'],
  ['Profile Flair: Trophy', 'A trophy badge for proven winners', 2000, '🏆'],
  ['Profile Flair: Dragon', 'An elite dragon badge', 3000, '🐉'],
  ['Profile Flair: Wizard', 'The legendary wizard badge — for grandmasters of points', 5000, '🧙'],
  ['Board Skin: Midnight', 'Unlock a sleek dark midnight board theme', 100, '🌙'],
  ['Profile Flair: Rookie', 'A friendly badge for getting started', 25, '🟢'],
  ['Piece Set: Modern', 'Unlock a clean, modern piece set', 400, '♟️'],
  ['Tournament Voucher ($10)', 'Free entry to any $10 tournament', 900, '🎫'],
  ['Board Skin: Galaxy', 'Unlock a cosmic galaxy board theme', 1200, '🌌'],
  ['Profile Flair: Phoenix', 'A blazing phoenix badge for comeback wins', 1800, '🔥'],
  ['Piece Set: Royal Gold', 'Unlock an opulent gold piece set', 2800, '👑'],
  ['Tournament Voucher ($50)', 'Free entry to any $50 tournament', 3500, '🎟️'],
  ['Profile Flair: Legend', 'The rarest badge — for true legends of the board', 6000, '🌟'],
  ['Profile Flair: Grandmaster', 'The ultimate badge — reserved for the highest scorers', 10000, '🏅'],
  ['Profile Flair: Pawn Pusher', 'A humble pawn badge for everyday grinders', 10, '♟'],
  ['Board Skin: Ocean', 'Unlock a calming blue ocean board theme', 175, '🌊'],
  ['Profile Flair: Knight Rider', 'A galloping knight badge', 275, '🐴'],
  ['Board Skin: Forest', 'Unlock a deep green forest board theme', 325, '🌲'],
  ['Piece Set: Minimalist', 'Unlock a sleek minimalist piece set', 425, '⬛'],
  ['Profile Flair: Bishop\'s Blessing', 'A blessed bishop badge', 525, '⛪'],
  ['Tournament Voucher ($2)', 'Free entry to any $2 tournament', 350, '🎟️'],
  ['Board Skin: Sunset', 'Unlock a warm sunset gradient board theme', 650, '🌇'],
  ['Profile Flair: Rook Solid', 'A sturdy rook badge for defensive masters', 800, '🏰'],
  ['Piece Set: Glass', 'Unlock a translucent glass piece set', 1100, '🔷'],
  ['Profile Flair: Queen\'s Gambit', 'A bold queen badge for daring players', 1350, '♛'],
  ['Board Skin: Royal Purple', 'Unlock a regal purple board theme', 1600, '🟣'],
  ['Profile Flair: Checkmate King', 'A crowned king badge for checkmate artists', 2300, '♚'],
  ['Piece Set: Neon', 'Unlock a glowing neon piece set', 3300, '🟢'],
  ['Tournament Voucher ($100)', 'Free entry to any $100 tournament', 4500, '🎫'],
  ['Profile Flair: Immortal', 'An immortal game badge — for the truly elite', 5500, '♾️'],
  ['Board Skin: Diamond', 'Unlock an exclusive diamond board theme', 7200, '💠'],
  ['Profile Flair: Hall of Fame', 'A Hall of Fame badge for the all-time greats', 9000, '🏛️'],
  ['Avatar Frame: Bronze', 'A bronze frame around your profile picture', 60, '🟫'],
  ['Title: "Apprentice"', 'Display the Apprentice title under your name', 80, '📜'],
  ['Emote Pack: Classic Reactions', 'Unlock GG, Nice Move, and Oops reaction emotes', 120, '😀'],
  ['Avatar Frame: Silver', 'A silver frame around your profile picture', 220, '⚪'],
  ['Title: "Strategist"', 'Display the Strategist title under your name', 380, '📋'],
  ['Board Skin: Coral Reef', 'Unlock a vibrant coral reef board theme', 480, '🐠'],
  ['Emote Pack: Taunts', 'Unlock playful taunt emotes for after the win', 550, '😏'],
  ['Avatar Frame: Gold', 'A gold frame around your profile picture', 700, '🟡'],
  ['Title: "Tactician"', 'Display the Tactician title under your name', 850, '🧩'],
  ['Piece Set: Wood Carved', 'Unlock a hand-carved wooden piece set', 950, '🪵'],
  ['Board Skin: Volcano', 'Unlock a fiery volcano board theme', 1050, '🌋'],
  ['Username Color: Crimson', 'Display your username in crimson red', 1250, '🔴'],
  ['Avatar Frame: Platinum', 'A platinum frame around your profile picture', 1450, '⬜'],
  ['Title: "Master Tactician"', 'Display the Master Tactician title under your name', 1700, '🎖️'],
  ['Emote Pack: Animated GG', 'Unlock an animated handshake GG emote', 1950, '🤝'],
  ['Username Color: Gold', 'Display your username in shimmering gold', 2150, '🟨'],
  ['Board Skin: Aurora', 'Unlock a shimmering aurora borealis board theme', 2600, '🌠'],
  ['Avatar Frame: Diamond', 'A diamond frame around your profile picture', 3100, '💎'],
  ['Title: "Grandmaster Tactician"', 'Display the Grandmaster Tactician title under your name', 3800, '🏵️'],
  ['Piece Set: Crystal', 'Unlock a shimmering crystal piece set', 4300, '🔮'],
  ['Tournament Voucher ($200)', 'Free entry to any $200 tournament', 5800, '🎫'],
  ['Username Color: Rainbow', 'Display your username with an animated rainbow gradient', 7500, '🌈'],
  ['Title: "Eternal Champion"', 'Display the Eternal Champion title — the rarest title in the game', 11000, '👑'],
];
const rewardExists = db.prepare('SELECT 1 FROM rewards WHERE name = ?');
const insertReward = db.prepare('INSERT INTO rewards (name, description, cost_points, icon) VALUES (?, ?, ?, ?)');
for (const [name, description, cost, icon] of REWARD_TIERS) {
  if (!rewardExists.get(name)) insertReward.run(name, description, cost, icon);
}

// Cash Prize rewards were removed from the catalog — strip any leftover rows (and redemptions)
// from installs that seeded them before this change.
const staleCashRewards = db.prepare("SELECT id FROM rewards WHERE name LIKE 'Cash Prize:%'").all();
if (staleCashRewards.length) {
  const deleteRedemptions = db.prepare('DELETE FROM reward_redemptions WHERE reward_id = ?');
  const deleteReward = db.prepare('DELETE FROM rewards WHERE id = ?');
  for (const { id } of staleCashRewards) {
    deleteRedemptions.run(id);
    deleteReward.run(id);
  }
}

// Seed tournaments — backfill any missing ones by name, same approach.
const now = new Date();
const inDays = (d) => new Date(now.getTime() + d * 86400000).toISOString();
const FUN_REWARDS_SMALL = ['🥇 1st: 150 pts + Tournament Voucher', '🥈 2nd: 80 pts', '🥉 3rd: 40 pts', 'Everyone who finishes: 20 pts'];
const FUN_REWARDS_BIG = ['🥇 1st: 300 pts + Profile Flair: Trophy', '🥈 2nd: 150 pts', '🥉 3rd: 75 pts', 'Everyone who finishes: 20 pts'];

const TOURNAMENTS = [
  ['Friday Night Blitz', 'Fast-paced 5+0 blitz knockout. Free to enter — just for fun.', 0, 0, inDays(2), 32, 75, FUN_REWARDS_SMALL],
  ['Weekend Open', 'Open Swiss tournament, all skill levels welcome.', 500, 50000, inDays(4), 64, 180, null],
  ['Sunday Casual Cup', 'Relaxed, no-pressure casual tournament. Free entry.', 0, 0, inDays(5), 48, 60, FUN_REWARDS_SMALL],
  ['Grandmaster Cup', 'High-stakes invitational for top rated players.', 2000, 200000, inDays(9), 16, 240, null],
  ['Beginners Welcome Open', 'A friendly free event for newer players to gain experience.', 0, 0, inDays(6), 40, 75, FUN_REWARDS_SMALL],
  ['Monthly Championship', 'The big one — biggest prize pool of the month.', 1000, 150000, inDays(20), 128, 360, null],
  ['High Roller Invitational', 'Premium buy-in event with a massive prize pool.', 5000, 400000, inDays(15), 32, 300, null],
  ['Tuesday Speed Chess', 'Quick 3+0 bullet games, just for fun — no stakes, no pressure.', 0, 0, inDays(3), 32, 45, FUN_REWARDS_BIG],
];
const tournamentExists = db.prepare('SELECT 1 FROM tournaments WHERE name = ?');
// Fix up any already-seeded free tournaments that still have a leftover prize pool.
db.prepare('UPDATE tournaments SET prize_pool_cents = 0 WHERE entry_fee_cents = 0 AND prize_pool_cents != 0').run();
const insertT = db.prepare('INSERT INTO tournaments (name, description, entry_fee_cents, prize_pool_cents, starts_at, max_players, status, duration_minutes, reward_tiers) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
const updateTournamentExtras = db.prepare('UPDATE tournaments SET duration_minutes = ?, reward_tiers = ? WHERE name = ?');
for (const [name, description, fee, pool, startsAt, maxPlayers, durationMinutes, rewardTiers] of TOURNAMENTS) {
  const rewardJson = rewardTiers ? JSON.stringify(rewardTiers) : null;
  if (!tournamentExists.get(name)) {
    insertT.run(name, description, fee, pool, startsAt, maxPlayers, 'upcoming', durationMinutes, rewardJson);
  } else {
    // Backfill duration/reward info onto already-seeded rows from earlier versions.
    updateTournamentExtras.run(durationMinutes, rewardJson, name);
  }
}

module.exports = db;
