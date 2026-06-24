'use strict';
const crypto = require('crypto');
const db = require('./db');

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const COOKIE_NAME = 'cl_session';

function hashPassword(password, salt) {
  return crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('hex');
}

function createUser({ username, email, password, displayName }) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = hashPassword(password, salt);
  const stmt = db.prepare(`INSERT INTO users (username, email, password_hash, password_salt, display_name)
    VALUES (?, ?, ?, ?, ?)`);
  const info = stmt.run(username, email || null, hash, salt, displayName || username);
  return getUserById(info.lastInsertRowid);
}

function getUserByUsername(username) {
  return db.prepare('SELECT * FROM users WHERE username = ?').get(username);
}

function getUserById(id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

function verifyPassword(user, password) {
  const hash = hashPassword(password, user.password_salt);
  return crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(user.password_hash));
}

function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, userId, expires);
  return { token, expires };
}

function getSession(token) {
  if (!token) return null;
  const row = db.prepare('SELECT * FROM sessions WHERE token = ?').get(token);
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }
  return row;
}

function destroySession(token) {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

function parseCookies(req) {
  const header = req.headers.cookie;
  const out = {};
  if (!header) return out;
  header.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx === -1) return;
    const k = part.slice(0, idx).trim();
    const v = decodeURIComponent(part.slice(idx + 1).trim());
    out[k] = v;
  });
  return out;
}

function getCurrentUser(req) {
  const cookies = parseCookies(req);
  const token = cookies[COOKIE_NAME];
  const session = getSession(token);
  if (!session) return null;
  return getUserById(session.user_id);
}

function setSessionCookie(res, token) {
  const maxAge = Math.floor(SESSION_TTL_MS / 1000);
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`);
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

const SKILL_STARTING_ELO = {
  beginner: 800,
  intermediate: 1200,
  master: 1800,
  grandmaster: 2200,
};

function setSkillLevel(userId, skillLevel) {
  if (!SKILL_STARTING_ELO[skillLevel]) return getUserById(userId);
  db.prepare('UPDATE users SET skill_level = ?, elo = ? WHERE id = ?')
    .run(skillLevel, SKILL_STARTING_ELO[skillLevel], userId);
  return getUserById(userId);
}

function touchStreak(user) {
  const today = new Date().toISOString().slice(0, 10);
  if (user.last_active_date === today) return user; // already counted today
  let newStreak = 1;
  if (user.last_active_date) {
    const last = new Date(user.last_active_date);
    const diffDays = Math.round((new Date(today) - last) / 86400000);
    if (diffDays === 1) newStreak = user.streak_count + 1;
    else if (diffDays === 0) newStreak = user.streak_count;
    else newStreak = 1; // streak broken
  }
  db.prepare('UPDATE users SET streak_count = ?, last_active_date = ? WHERE id = ?').run(newStreak, today, user.id);
  return getUserById(user.id);
}

module.exports = {
  createUser, getUserByUsername, getUserById, verifyPassword,
  createSession, getSession, destroySession, getCurrentUser,
  setSessionCookie, clearSessionCookie, parseCookies, touchStreak, COOKIE_NAME,
  setSkillLevel, SKILL_STARTING_ELO,
};
