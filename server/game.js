'use strict';
const E = require('./chess/engine');
const Bot = require('./chess/bot');
const db = require('./db');
const Elo = require('./elo');

const PLAN_BONUS = { free: 0, plan_5: 0.10, plan_10: 0.25, plan_20: 0.50, plan_30: 1.00 };
const BOT_DIFF_MULT = { easy: 0.5, medium: 1, hard: 1.5 };
const BASE_POINTS = { win: 50, draw: 15, loss: 5 };

function replayState(moveList) {
  let state = E.startState();
  for (const m of moveList) {
    const legal = E.legalMoves(state);
    const match = legal.find((lm) =>
      lm.from.row === m.from.row && lm.from.col === m.from.col &&
      lm.to.row === m.to.row && lm.to.col === m.to.col &&
      (m.promotion ? lm.promotion === m.promotion : true));
    if (!match) throw new Error('Move replay failed - corrupted move history');
    state = E.applyMove(state, match).state;
  }
  return state;
}

function getReplaySnapshots(moveList) {
  let state = E.startState();
  const snapshots = [{ board: state.board.map((row) => row.slice()), from: null, to: null }];
  for (const m of moveList) {
    const legal = E.legalMoves(state);
    const match = legal.find((lm) =>
      lm.from.row === m.from.row && lm.from.col === m.from.col &&
      lm.to.row === m.to.row && lm.to.col === m.to.col &&
      (m.promotion ? lm.promotion === m.promotion : true));
    if (!match) throw new Error('Move replay failed - corrupted move history');
    state = E.applyMove(state, match).state;
    snapshots.push({
      board: state.board.map((row) => row.slice()),
      from: E.sqName(m.from.row, m.from.col),
      to: E.sqName(m.to.row, m.to.col),
    });
  }
  return snapshots;
}

function getGame(id) {
  const row = db.prepare('SELECT * FROM games WHERE id = ?').get(id);
  if (!row) return null;
  row.move_list = JSON.parse(row.move_list);
  return row;
}

function createBotGame(userId, difficulty, playerColor) {
  const color = playerColor === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : playerColor;
  const whiteId = color === 'w' ? userId : null;
  const blackId = color === 'b' ? userId : null;
  const state = E.startState();
  const info = db.prepare(`INSERT INTO games (white_id, black_id, is_bot_game, bot_difficulty, bot_color, fen, move_list, status)
    VALUES (?, ?, 1, ?, ?, ?, '[]', 'ongoing')`).run(whiteId, blackId, difficulty, color === 'w' ? 'b' : 'w', E.toFEN(state));
  let game = getGame(info.lastInsertRowid);
  game = maybeMakeBotMove(game);
  return game;
}

// If it's currently the bot's turn in a bot game (e.g. the bot was assigned
// White, so it must move first), compute and persist exactly one bot move.
function maybeMakeBotMove(gameRow) {
  if (!gameRow.is_bot_game || gameRow.status !== 'ongoing') return gameRow;
  let state = replayState(gameRow.move_list);
  if (state.turn !== gameRow.bot_color) return gameRow;
  const botMove = Bot.pickBotMove(state, gameRow.bot_difficulty);
  if (!botMove) return gameRow;
  const applied = E.applyMove(state, botMove);
  state = applied.state;
  persistMove(gameRow, state, botMove);
  const status = E.gameStatus(state);
  if (['checkmate', 'stalemate', 'draw'].includes(status.status)) {
    finishGame(gameRow, status);
  }
  return getGame(gameRow.id);
}

function createOnlineGame(whiteId, blackId) {
  const state = E.startState();
  const info = db.prepare(`INSERT INTO games (white_id, black_id, is_bot_game, fen, move_list, status)
    VALUES (?, ?, 0, ?, '[]', 'ongoing')`).run(whiteId, blackId, E.toFEN(state));
  return getGame(info.lastInsertRowid);
}

function findMoveBySquares(state, fromSq, toSq, promotion) {
  const legal = E.legalMoves(state);
  return legal.find((m) =>
    E.sqName(m.from.row, m.from.col) === fromSq &&
    E.sqName(m.to.row, m.to.col) === toSq &&
    (promotion ? m.promotion === promotion : !m.promotion || m.promotion === 'Q'));
}

function persistMove(gameRow, state, moveInput) {
  gameRow.move_list.push({ from: moveInput.from, to: moveInput.to, promotion: moveInput.promotion || null });
  db.prepare('UPDATE games SET fen = ?, move_list = ?, updated_at = datetime(\'now\') WHERE id = ?')
    .run(E.toFEN(state), JSON.stringify(gameRow.move_list), gameRow.id);
}

function finishGame(gameRow, status) {
  let result, winnerId = null;
  if (status.status === 'checkmate') {
    result = status.winner === 'w' ? 'white_win' : 'black_win';
    winnerId = status.winner === 'w' ? gameRow.white_id : gameRow.black_id;
  } else if (status.status === 'resign') {
    result = status.winner === 'w' ? 'white_win' : 'black_win';
    winnerId = status.winner === 'w' ? gameRow.white_id : gameRow.black_id;
  } else {
    result = 'draw';
  }
  const accuracy = computeAccuracy(gameRow.move_list);
  db.prepare(`UPDATE games SET status = 'finished', result = ?, winner_id = ?, accuracy_white = ?, accuracy_black = ?, updated_at = datetime('now') WHERE id = ?`)
    .run(result, winnerId, accuracy.white, accuracy.black, gameRow.id);

  // award points to human players
  for (const side of ['white', 'black']) {
    const userId = side === 'white' ? gameRow.white_id : gameRow.black_id;
    if (!userId) continue;
    const won = winnerId === userId;
    const isDraw = result === 'draw';
    let base = won ? BASE_POINTS.win : isDraw ? BASE_POINTS.draw : BASE_POINTS.loss;
    if (gameRow.is_bot_game) base *= BOT_DIFF_MULT[gameRow.bot_difficulty] || 1;
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    const bonus = PLAN_BONUS[user.plan] || 0;
    const total = Math.round(base * (1 + bonus));
    db.prepare('UPDATE users SET points = points + ? WHERE id = ?').run(total, userId);
  }

  applyEloChanges(gameRow, result, winnerId);
  return result;
}

function applyEloChanges(gameRow, result, winnerId) {
  const score = (userId) => (result === 'draw' ? 0.5 : winnerId === userId ? 1 : 0);
  if (gameRow.is_bot_game) {
    const humanId = gameRow.white_id || gameRow.black_id;
    if (!humanId) return;
    const isWhite = gameRow.white_id === humanId;
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(humanId);
    const botRating = Elo.BOT_ELO[gameRow.bot_difficulty] || 1200;
    const newRating = Elo.nextRating(user.elo, botRating, score(humanId));
    db.prepare('UPDATE users SET elo = ? WHERE id = ?').run(newRating, humanId);
    if (isWhite) db.prepare('UPDATE games SET elo_white_after = ? WHERE id = ?').run(newRating, gameRow.id);
    else db.prepare('UPDATE games SET elo_black_after = ? WHERE id = ?').run(newRating, gameRow.id);
  } else {
    if (!gameRow.white_id || !gameRow.black_id) return;
    const white = db.prepare('SELECT * FROM users WHERE id = ?').get(gameRow.white_id);
    const black = db.prepare('SELECT * FROM users WHERE id = ?').get(gameRow.black_id);
    const newWhite = Elo.nextRating(white.elo, black.elo, score(white.id));
    const newBlack = Elo.nextRating(black.elo, white.elo, score(black.id));
    db.prepare('UPDATE users SET elo = ? WHERE id = ?').run(newWhite, white.id);
    db.prepare('UPDATE users SET elo = ? WHERE id = ?').run(newBlack, black.id);
    db.prepare('UPDATE games SET elo_white_after = ?, elo_black_after = ? WHERE id = ?').run(newWhite, newBlack, gameRow.id);
  }
}

// Lightweight "accuracy" heuristic: for each move, compare chosen move's
// evaluation against the best available move's evaluation (shallow search),
// converted to a 0-100 score similar in spirit to chess.com's accuracy stat.
function computeAccuracy(moveList) {
  let state = E.startState();
  let totalLossWhite = 0, movesWhite = 0;
  let totalLossBlack = 0, movesBlack = 0;
  for (const m of moveList) {
    const legal = E.legalMoves(state);
    if (legal.length === 0) break;
    const mover = state.turn;
    let best = -Infinity;
    let chosenEval = null;
    const maximizing = mover === 'w';
    for (const lm of legal) {
      const { state: next } = E.applyMove(state, lm);
      const evalScore = Bot.evaluate(next);
      const scoreForMover = maximizing ? evalScore : -evalScore;
      if (scoreForMover > best) best = scoreForMover;
      if (lm.from.row === m.from.row && lm.from.col === m.from.col &&
          lm.to.row === m.to.row && lm.to.col === m.to.col &&
          (m.promotion ? lm.promotion === m.promotion : true)) {
        chosenEval = scoreForMover;
      }
    }
    if (chosenEval !== null) {
      const loss = Math.max(0, best - chosenEval);
      if (mover === 'w') { totalLossWhite += loss; movesWhite++; }
      else { totalLossBlack += loss; movesBlack++; }
    }
    const match = findMoveBySquares(state, E.sqName(m.from.row, m.from.col), E.sqName(m.to.row, m.to.col), m.promotion);
    if (!match) break;
    state = E.applyMove(state, match).state;
  }
  const toAccuracy = (totalLoss, count) => {
    if (count === 0) return null;
    const avgLoss = totalLoss / count;
    const score = 100 * Math.exp(-avgLoss / 150);
    return Math.round(Math.max(0, Math.min(100, score)) * 10) / 10;
  };
  return { white: toAccuracy(totalLossWhite, movesWhite), black: toAccuracy(totalLossBlack, movesBlack) };
}

function getUserAnalytics(userId) {
  const games = db.prepare(`SELECT * FROM games WHERE status = 'finished' AND (white_id = ? OR black_id = ?) ORDER BY updated_at ASC, id ASC`).all(userId, userId);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);

  let wins = 0, losses = 0, draws = 0, accSum = 0, accCount = 0;
  let whiteGames = 0, whiteWins = 0, blackGames = 0, blackWins = 0;
  let botGames = 0, botWins = 0, onlineGames = 0, onlineWins = 0;
  const byDifficulty = { easy: { games: 0, wins: 0 }, medium: { games: 0, wins: 0 }, hard: { games: 0, wins: 0 } };
  let totalMoves = 0;
  const eloHistory = [];
  const form = [];

  for (const g of games) {
    const isWhite = g.white_id === userId;
    const won = (g.result === 'white_win' && isWhite) || (g.result === 'black_win' && !isWhite);
    const isDraw = g.result === 'draw';
    if (isDraw) { draws++; form.push('D'); }
    else if (won) { wins++; form.push('W'); }
    else { losses++; form.push('L'); }

    const acc = isWhite ? g.accuracy_white : g.accuracy_black;
    if (acc !== null && acc !== undefined) { accSum += acc; accCount++; }

    if (isWhite) { whiteGames++; if (won) whiteWins++; } else { blackGames++; if (won) blackWins++; }

    if (g.is_bot_game) {
      botGames++; if (won) botWins++;
      const diff = g.bot_difficulty || 'medium';
      if (byDifficulty[diff]) { byDifficulty[diff].games++; if (won) byDifficulty[diff].wins++; }
    } else {
      onlineGames++; if (won) onlineWins++;
    }

    let moveList = [];
    try { moveList = JSON.parse(g.move_list || '[]'); } catch (e) {}
    totalMoves += moveList.length;

    const eloAfter = isWhite ? g.elo_white_after : g.elo_black_after;
    if (eloAfter !== null && eloAfter !== undefined) {
      eloHistory.push({ gameId: g.id, date: g.updated_at, elo: eloAfter });
    }
  }

  const total = games.length;
  const peakElo = eloHistory.length ? Math.max(user.elo, ...eloHistory.map((p) => p.elo)) : user.elo;
  const lowestElo = eloHistory.length ? Math.min(user.elo, ...eloHistory.map((p) => p.elo)) : user.elo;
  for (const diff of Object.keys(byDifficulty)) {
    const d = byDifficulty[diff];
    d.winRate = d.games ? Math.round((d.wins / d.games) * 1000) / 10 : 0;
  }

  return {
    gamesPlayed: total,
    wins, losses, draws,
    winRate: total > 0 ? Math.round((wins / total) * 1000) / 10 : 0,
    accuracy: accCount > 0 ? Math.round((accSum / accCount) * 10) / 10 : null,
    currentElo: user.elo,
    peakElo,
    lowestElo,
    eloHistory,
    recentForm: form.slice(-10),
    avgMoves: total > 0 ? Math.round((totalMoves / total / 2) * 10) / 10 : null,
    asWhite: { games: whiteGames, wins: whiteWins, winRate: whiteGames ? Math.round((whiteWins / whiteGames) * 1000) / 10 : 0 },
    asBlack: { games: blackGames, wins: blackWins, winRate: blackGames ? Math.round((blackWins / blackGames) * 1000) / 10 : 0 },
    vsBot: { games: botGames, wins: botWins, winRate: botGames ? Math.round((botWins / botGames) * 1000) / 10 : 0 },
    vsOnline: { games: onlineGames, wins: onlineWins, winRate: onlineGames ? Math.round((onlineWins / onlineGames) * 1000) / 10 : 0 },
    byDifficulty,
    hintsUsed: user.hints_used || 0,
  };
}

function getUserGameHistory(userId, limit) {
  const rows = db.prepare(`
    SELECT g.*, wu.display_name AS white_name, wu.username AS white_username,
           bu.display_name AS black_name, bu.username AS black_username
    FROM games g
    LEFT JOIN users wu ON wu.id = g.white_id
    LEFT JOIN users bu ON bu.id = g.black_id
    WHERE g.status = 'finished' AND (g.white_id = ? OR g.black_id = ?)
    ORDER BY g.updated_at DESC
    LIMIT ?
  `).all(userId, userId, limit || 50);

  return rows.map((g) => {
    const isWhite = g.white_id === userId;
    const opponentName = g.is_bot_game
      ? `Bot (${capitalize(g.bot_difficulty || 'medium')})`
      : (isWhite ? (g.black_name || g.black_username) : (g.white_name || g.white_username)) || 'Opponent';
    let outcome = 'draw';
    if (g.result === 'draw') outcome = 'draw';
    else if ((g.result === 'white_win' && isWhite) || (g.result === 'black_win' && !isWhite)) outcome = 'win';
    else outcome = 'loss';
    return {
      id: g.id,
      opponent: opponentName,
      isBotGame: !!g.is_bot_game,
      yourColor: isWhite ? 'w' : 'b',
      result: g.result,
      outcome,
      moveCount: JSON.parse(g.move_list).length,
      accuracy: isWhite ? g.accuracy_white : g.accuracy_black,
      playedAt: g.updated_at,
    };
  });
}

function capitalize(s) { return s ? s[0].toUpperCase() + s.slice(1) : s; }

module.exports = {
  createBotGame, createOnlineGame, getGame, findMoveBySquares, persistMove,
  finishGame, computeAccuracy, getUserAnalytics, replayState, getUserGameHistory,
  getReplaySnapshots, maybeMakeBotMove,
};
