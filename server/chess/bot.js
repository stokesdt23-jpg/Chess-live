'use strict';
const E = require('./engine');

const PIECE_VALUES = { P: 100, N: 320, B: 330, R: 500, Q: 900, K: 20000 };

// Simple piece-square tables (from white's perspective, row0=rank8..row7=rank1)
const PAWN_PST = [
  [0,0,0,0,0,0,0,0],
  [50,50,50,50,50,50,50,50],
  [10,10,20,30,30,20,10,10],
  [5,5,10,25,25,10,5,5],
  [0,0,0,20,20,0,0,0],
  [5,-5,-10,0,0,-10,-5,5],
  [5,10,10,-20,-20,10,10,5],
  [0,0,0,0,0,0,0,0],
];
const KNIGHT_PST = [
  [-50,-40,-30,-30,-30,-30,-40,-50],
  [-40,-20,0,0,0,0,-20,-40],
  [-30,0,10,15,15,10,0,-30],
  [-30,5,15,20,20,15,5,-30],
  [-30,0,15,20,20,15,0,-30],
  [-30,5,10,15,15,10,5,-30],
  [-40,-20,0,5,5,0,-20,-40],
  [-50,-40,-30,-30,-30,-30,-40,-50],
];
const BISHOP_PST = [
  [-20,-10,-10,-10,-10,-10,-10,-20],
  [-10,0,0,0,0,0,0,-10],
  [-10,0,5,10,10,5,0,-10],
  [-10,5,5,10,10,5,5,-10],
  [-10,0,10,10,10,10,0,-10],
  [-10,10,10,10,10,10,10,-10],
  [-10,5,0,0,0,0,5,-10],
  [-20,-10,-10,-10,-10,-10,-10,-20],
];
const ROOK_PST = [
  [0,0,0,0,0,0,0,0],
  [5,10,10,10,10,10,10,5],
  [-5,0,0,0,0,0,0,-5],
  [-5,0,0,0,0,0,0,-5],
  [-5,0,0,0,0,0,0,-5],
  [-5,0,0,0,0,0,0,-5],
  [-5,0,0,0,0,0,0,-5],
  [0,0,0,5,5,0,0,0],
];
const QUEEN_PST = [
  [-20,-10,-10,-5,-5,-10,-10,-20],
  [-10,0,0,0,0,0,0,-10],
  [-10,0,5,5,5,5,0,-10],
  [-5,0,5,5,5,5,0,-5],
  [0,0,5,5,5,5,0,-5],
  [-10,5,5,5,5,5,0,-10],
  [-10,0,5,0,0,0,0,-10],
  [-20,-10,-10,-5,-5,-10,-10,-20],
];
const KING_PST = [
  [-30,-40,-40,-50,-50,-40,-40,-30],
  [-30,-40,-40,-50,-50,-40,-40,-30],
  [-30,-40,-40,-50,-50,-40,-40,-30],
  [-30,-40,-40,-50,-50,-40,-40,-30],
  [-20,-30,-30,-40,-40,-30,-30,-20],
  [-10,-20,-20,-20,-20,-20,-20,-10],
  [20,20,0,0,0,0,20,20],
  [20,30,10,0,0,10,30,20],
];
const PST = { P: PAWN_PST, N: KNIGHT_PST, B: BISHOP_PST, R: ROOK_PST, Q: QUEEN_PST, K: KING_PST };

function evaluate(state) {
  let score = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = state.board[r][c];
      if (!p) continue;
      const color = E.colorOf(p), type = E.typeOf(p);
      const value = PIECE_VALUES[type];
      const pstRow = color === 'w' ? r : 7 - r;
      const positional = PST[type][pstRow][c];
      const sign = color === 'w' ? 1 : -1;
      score += sign * (value + positional);
    }
  }
  return score; // positive favors white
}

function orderMoves(state, moves) {
  // captures first for better alpha-beta pruning
  return moves.slice().sort((a, b) => (b.capture ? 1 : 0) - (a.capture ? 1 : 0));
}

function minimax(state, depth, alpha, beta, maximizing) {
  const legal = E.legalMoves(state);
  if (depth === 0 || legal.length === 0) {
    if (legal.length === 0) {
      const inCheck = E.inCheck(state, state.turn);
      if (inCheck) return maximizing ? -100000 + (5 - depth) : 100000 - (5 - depth);
      return 0; // stalemate
    }
    return evaluate(state);
  }
  const ordered = orderMoves(state, legal);
  if (maximizing) {
    let best = -Infinity;
    for (const m of ordered) {
      const { state: next } = E.applyMove(state, m);
      const val = minimax(next, depth - 1, alpha, beta, false);
      best = Math.max(best, val);
      alpha = Math.max(alpha, val);
      if (alpha >= beta) break;
    }
    return best;
  } else {
    let best = Infinity;
    for (const m of ordered) {
      const { state: next } = E.applyMove(state, m);
      const val = minimax(next, depth - 1, alpha, beta, true);
      best = Math.min(best, val);
      beta = Math.min(beta, val);
      if (alpha >= beta) break;
    }
    return best;
  }
}

const DIFFICULTY = {
  easy: { depth: 1, randomness: 0.5, blunderChance: 0.35 },
  medium: { depth: 2, randomness: 0.15, blunderChance: 0.08 },
  hard: { depth: 3, randomness: 0.03, blunderChance: 0 },
};

function pickBotMove(state, difficulty) {
  const cfg = DIFFICULTY[difficulty] || DIFFICULTY.medium;
  const legal = E.legalMoves(state);
  if (legal.length === 0) return null;

  // Occasionally just play a random legal move ("blunder") to keep easy/medium beatable
  if (Math.random() < cfg.blunderChance) {
    return legal[Math.floor(Math.random() * legal.length)];
  }

  const maximizing = state.turn === 'w';
  const scored = [];
  for (const m of legal) {
    const { state: next } = E.applyMove(state, m);
    const val = minimax(next, cfg.depth - 1, -Infinity, Infinity, !maximizing);
    const noise = (Math.random() * 2 - 1) * cfg.randomness * 100;
    scored.push({ move: m, score: val + noise });
  }
  scored.sort((a, b) => maximizing ? b.score - a.score : a.score - b.score);
  return scored[0].move;
}

module.exports = { pickBotMove, evaluate, DIFFICULTY };
