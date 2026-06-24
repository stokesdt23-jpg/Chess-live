'use strict';
const db = require('./db');

function publicFriend(u) {
  if (!u) return null;
  return { id: u.id, username: u.username, displayName: u.display_name, elo: u.elo, bling: u.bling, boardTheme: u.board_theme };
}

function getFriendsData(userId) {
  const friends = db.prepare(`
    SELECT u.* FROM friendships f JOIN users u ON u.id = f.friend_id
    WHERE f.user_id = ? AND f.status = 'accepted'
  `).all(userId).map(publicFriend);

  const incoming = db.prepare(`
    SELECT u.* FROM friendships f JOIN users u ON u.id = f.user_id
    WHERE f.friend_id = ? AND f.status = 'pending'
  `).all(userId).map(publicFriend);

  const outgoing = db.prepare(`
    SELECT u.* FROM friendships f JOIN users u ON u.id = f.friend_id
    WHERE f.user_id = ? AND f.status = 'pending'
  `).all(userId).map(publicFriend);

  return { friends, incoming, outgoing };
}

function relationshipExists(a, b) {
  return db.prepare(`SELECT 1 FROM friendships WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)`)
    .get(a, b, b, a);
}

function sendRequest(fromId, toUsername) {
  const target = db.prepare('SELECT * FROM users WHERE username = ?').get(toUsername);
  if (!target) return { error: 'User not found.' };
  if (target.id === fromId) return { error: "You can't friend yourself." };
  if (relationshipExists(fromId, target.id)) return { error: 'A friend request already exists between you two.' };
  db.prepare(`INSERT INTO friendships (user_id, friend_id, status) VALUES (?, ?, 'pending')`).run(fromId, target.id);
  return { ok: true, target: publicFriend(target) };
}

function acceptRequest(meId, requesterId) {
  const row = db.prepare(`SELECT * FROM friendships WHERE user_id = ? AND friend_id = ? AND status = 'pending'`).get(requesterId, meId);
  if (!row) return { error: 'No pending request from that user.' };
  db.prepare(`UPDATE friendships SET status = 'accepted' WHERE id = ?`).run(row.id);
  const mirror = db.prepare(`SELECT 1 FROM friendships WHERE user_id = ? AND friend_id = ?`).get(meId, requesterId);
  if (mirror) db.prepare(`UPDATE friendships SET status = 'accepted' WHERE user_id = ? AND friend_id = ?`).run(meId, requesterId);
  else db.prepare(`INSERT INTO friendships (user_id, friend_id, status) VALUES (?, ?, 'accepted')`).run(meId, requesterId);
  return { ok: true };
}

function declineRequest(meId, requesterId) {
  const info = db.prepare(`DELETE FROM friendships WHERE user_id = ? AND friend_id = ? AND status = 'pending'`).run(requesterId, meId);
  if (info.changes === 0) return { error: 'No pending request from that user.' };
  return { ok: true };
}

function removeFriend(meId, otherId) {
  db.prepare(`DELETE FROM friendships WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)`)
    .run(meId, otherId, otherId, meId);
  return { ok: true };
}

module.exports = { getFriendsData, sendRequest, acceptRequest, declineRequest, removeFriend, publicFriend };
