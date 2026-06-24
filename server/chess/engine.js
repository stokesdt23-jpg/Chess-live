'use strict';
/**
 * Minimal, dependency-free chess rules engine.
 * Board: array of 8 rows x 8 cols. row 0 = rank 8 ... row 7 = rank 1.
 * col 0 = file a ... col 7 = file h.
 * Piece strings: color 'w'|'b' + type 'P','N','B','R','Q','K'. Empty = null.
 */

function startState() {
  const back = (c) => [`${c}R`, `${c}N`, `${c}B`, `${c}Q`, `${c}K`, `${c}B`, `${c}N`, `${c}R`];
  const board = [
    back('b'),
    Array(8).fill('bP'),
    Array(8).fill(null),
    Array(8).fill(null),
    Array(8).fill(null),
    Array(8).fill(null),
    Array(8).fill('wP'),
    back('w'),
  ];
  return {
    board,
    turn: 'w',
    castling: { wK: true, wQ: true, bK: true, bQ: true },
    epSquare: null, // {row,col} square that can be captured en passant
    halfmove: 0,
    fullmove: 1,
    history: [], // list of FEN-ish position keys for repetition detection
    moveList: [], // SAN strings
  };
}

function cloneState(s) {
  return {
    board: s.board.map((r) => r.slice()),
    turn: s.turn,
    castling: { ...s.castling },
    epSquare: s.epSquare ? { ...s.epSquare } : null,
    halfmove: s.halfmove,
    fullmove: s.fullmove,
    history: s.history.slice(),
    moveList: s.moveList.slice(),
  };
}

const FILES = 'abcdefgh';
function sqName(row, col) {
  return FILES[col] + (8 - row);
}
function inBounds(r, c) {
  return r >= 0 && r < 8 && c >= 0 && c < 8;
}
function colorOf(piece) {
  return piece ? piece[0] : null;
}
function typeOf(piece) {
  return piece ? piece[1] : null;
}
function opponent(c) {
  return c === 'w' ? 'b' : 'w';
}

const KNIGHT_OFFS = [
  [-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1],
];
const KING_OFFS = [
  [-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1],
];
const BISHOP_DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const ROOK_DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];

function isAttacked(board, row, col, byColor) {
  // pawns
  const pawnDir = byColor === 'w' ? 1 : -1; // white pawns attack upward (toward lower row index) -> attacker is below target
  for (const dc of [-1, 1]) {
    const r = row + pawnDir, c = col + dc;
    if (inBounds(r, c)) {
      const p = board[r][c];
      if (p && colorOf(p) === byColor && typeOf(p) === 'P') return true;
    }
  }
  // knights
  for (const [dr, dc] of KNIGHT_OFFS) {
    const r = row + dr, c = col + dc;
    if (inBounds(r, c)) {
      const p = board[r][c];
      if (p && colorOf(p) === byColor && typeOf(p) === 'N') return true;
    }
  }
  // king
  for (const [dr, dc] of KING_OFFS) {
    const r = row + dr, c = col + dc;
    if (inBounds(r, c)) {
      const p = board[r][c];
      if (p && colorOf(p) === byColor && typeOf(p) === 'K') return true;
    }
  }
  // bishops/queen diagonals
  for (const [dr, dc] of BISHOP_DIRS) {
    let r = row + dr, c = col + dc;
    while (inBounds(r, c)) {
      const p = board[r][c];
      if (p) {
        if (colorOf(p) === byColor && (typeOf(p) === 'B' || typeOf(p) === 'Q')) return true;
        break;
      }
      r += dr; c += dc;
    }
  }
  // rooks/queen straight
  for (const [dr, dc] of ROOK_DIRS) {
    let r = row + dr, c = col + dc;
    while (inBounds(r, c)) {
      const p = board[r][c];
      if (p) {
        if (colorOf(p) === byColor && (typeOf(p) === 'R' || typeOf(p) === 'Q')) return true;
        break;
      }
      r += dr; c += dc;
    }
  }
  return false;
}

function findKing(board, color) {
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (board[r][c] === `${color}K`) return { row: r, col: c };
    }
  }
  return null;
}

function inCheck(state, color) {
  const k = findKing(state.board, color || state.turn);
  if (!k) return false;
  return isAttacked(state.board, k.row, k.col, opponent(color || state.turn));
}

// Generate pseudo-legal moves (not checking if own king ends in check)
function pseudoMoves(state) {
  const { board, turn } = state;
  const moves = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p || colorOf(p) !== turn) continue;
      const type = typeOf(p);
      if (type === 'P') {
        const dir = turn === 'w' ? -1 : 1;
        const startRow = turn === 'w' ? 6 : 1;
        const promoRow = turn === 'w' ? 0 : 7;
        const r1 = r + dir;
        if (inBounds(r1, c) && !board[r1][c]) {
          addPawnMove(moves, r, c, r1, c, promoRow);
          const r2 = r + dir * 2;
          if (r === startRow && !board[r2][c]) {
            moves.push({ from: { row: r, col: c }, to: { row: r2, col: c }, piece: p, double: true });
          }
        }
        for (const dc of [-1, 1]) {
          const rc = c + dc;
          if (!inBounds(r1, rc)) continue;
          const target = board[r1][rc];
          if (target && colorOf(target) !== turn) {
            addPawnMove(moves, r, c, r1, rc, promoRow, true);
          } else if (!target && state.epSquare && state.epSquare.row === r1 && state.epSquare.col === rc) {
            moves.push({ from: { row: r, col: c }, to: { row: r1, col: rc }, piece: p, capture: true, enPassant: true });
          }
        }
      } else if (type === 'N') {
        for (const [dr, dc] of KNIGHT_OFFS) {
          const nr = r + dr, nc = c + dc;
          if (!inBounds(nr, nc)) continue;
          const target = board[nr][nc];
          if (!target || colorOf(target) !== turn) {
            moves.push({ from: { row: r, col: c }, to: { row: nr, col: nc }, piece: p, capture: !!target });
          }
        }
      } else if (type === 'K') {
        for (const [dr, dc] of KING_OFFS) {
          const nr = r + dr, nc = c + dc;
          if (!inBounds(nr, nc)) continue;
          const target = board[nr][nc];
          if (!target || colorOf(target) !== turn) {
            moves.push({ from: { row: r, col: c }, to: { row: nr, col: nc }, piece: p, capture: !!target });
          }
        }
        // castling
        const rights = state.castling;
        const homeRow = turn === 'w' ? 7 : 0;
        if (r === homeRow && c === 4) {
          const canK = turn === 'w' ? rights.wK : rights.bK;
          const canQ = turn === 'w' ? rights.wQ : rights.bQ;
          if (canK && !board[homeRow][5] && !board[homeRow][6] && board[homeRow][7] === `${turn}R`) {
            if (!isAttacked(board, homeRow, 4, opponent(turn)) &&
                !isAttacked(board, homeRow, 5, opponent(turn)) &&
                !isAttacked(board, homeRow, 6, opponent(turn))) {
              moves.push({ from: { row: r, col: c }, to: { row: homeRow, col: 6 }, piece: p, castle: 'K' });
            }
          }
          if (canQ && !board[homeRow][3] && !board[homeRow][2] && !board[homeRow][1] && board[homeRow][0] === `${turn}R`) {
            if (!isAttacked(board, homeRow, 4, opponent(turn)) &&
                !isAttacked(board, homeRow, 3, opponent(turn)) &&
                !isAttacked(board, homeRow, 2, opponent(turn))) {
              moves.push({ from: { row: r, col: c }, to: { row: homeRow, col: 2 }, piece: p, castle: 'Q' });
            }
          }
        }
      } else {
        const dirs = type === 'B' ? BISHOP_DIRS : type === 'R' ? ROOK_DIRS : BISHOP_DIRS.concat(ROOK_DIRS);
        for (const [dr, dc] of dirs) {
          let nr = r + dr, nc = c + dc;
          while (inBounds(nr, nc)) {
            const target = board[nr][nc];
            if (!target) {
              moves.push({ from: { row: r, col: c }, to: { row: nr, col: nc }, piece: p });
            } else {
              if (colorOf(target) !== turn) {
                moves.push({ from: { row: r, col: c }, to: { row: nr, col: nc }, piece: p, capture: true });
              }
              break;
            }
            nr += dr; nc += dc;
          }
        }
      }
    }
  }
  return moves;
}

function addPawnMove(moves, r, c, r1, c1, promoRow, capture) {
  if (r1 === promoRow) {
    for (const promo of ['Q', 'R', 'B', 'N']) {
      moves.push({ from: { row: r, col: c }, to: { row: r1, col: c1 }, piece: undefined, promotion: promo, capture: !!capture });
    }
  } else {
    moves.push({ from: { row: r, col: c }, to: { row: r1, col: c1 }, capture: !!capture });
  }
}

// Raw apply: board/state mutation only, no SAN/history/status computation.
// Used internally for legality testing to avoid recursive status checks.
function applyMoveRaw(state, move) {
  const s = cloneState(state);
  const { board } = s;
  const piece = board[move.from.row][move.from.col];
  const turn = s.turn;
  let captured = board[move.to.row][move.to.col];

  // en passant capture removes pawn behind target square
  if (move.enPassant) {
    const dir = turn === 'w' ? 1 : -1;
    captured = board[move.to.row + dir][move.to.col];
    board[move.to.row + dir][move.to.col] = null;
  }

  board[move.from.row][move.from.col] = null;
  if (move.promotion) {
    board[move.to.row][move.to.col] = `${turn}${move.promotion}`;
  } else {
    board[move.to.row][move.to.col] = piece;
  }

  // castling: move rook too
  if (move.castle === 'K') {
    const homeRow = move.from.row;
    board[homeRow][5] = board[homeRow][7];
    board[homeRow][7] = null;
  } else if (move.castle === 'Q') {
    const homeRow = move.from.row;
    board[homeRow][3] = board[homeRow][0];
    board[homeRow][0] = null;
  }

  // update castling rights
  if (typeOf(piece) === 'K') {
    if (turn === 'w') { s.castling.wK = false; s.castling.wQ = false; }
    else { s.castling.bK = false; s.castling.bQ = false; }
  }
  if (typeOf(piece) === 'R') {
    if (move.from.row === 7 && move.from.col === 0) s.castling.wQ = false;
    if (move.from.row === 7 && move.from.col === 7) s.castling.wK = false;
    if (move.from.row === 0 && move.from.col === 0) s.castling.bQ = false;
    if (move.from.row === 0 && move.from.col === 7) s.castling.bK = false;
  }
  // if a rook gets captured on its home square, revoke rights
  if (move.to.row === 7 && move.to.col === 0) s.castling.wQ = false;
  if (move.to.row === 7 && move.to.col === 7) s.castling.wK = false;
  if (move.to.row === 0 && move.to.col === 0) s.castling.bQ = false;
  if (move.to.row === 0 && move.to.col === 7) s.castling.bK = false;

  // en passant target square
  if (move.double) {
    const midRow = (move.from.row + move.to.row) / 2;
    s.epSquare = { row: midRow, col: move.from.col };
  } else {
    s.epSquare = null;
  }

  // halfmove clock
  if (typeOf(piece) === 'P' || captured) s.halfmove = 0;
  else s.halfmove += 1;

  if (turn === 'b') s.fullmove += 1;
  s.turn = opponent(turn);

  return { state: s, captured };
}

// Public apply: also computes SAN (which needs game-status of the resulting
// position) and appends to move/history lists.
function applyMove(state, move) {
  const { state: s, captured } = applyMoveRaw(state, move);
  const san = toSAN(state, move, s);
  s.moveList.push(san);
  s.history.push(positionKey(s));
  return { state: s, captured, san };
}

function legalMoves(state) {
  const pseudo = pseudoMoves(state);
  const legal = [];
  for (const m of pseudo) {
    const { state: next } = applyMoveRaw(state, m);
    if (!inCheck(next, state.turn)) legal.push(m);
  }
  return legal;
}

function legalMovesFrom(state, row, col) {
  return legalMoves(state).filter((m) => m.from.row === row && m.from.col === col);
}

function gameStatus(state) {
  const legal = legalMoves(state);
  const check = inCheck(state, state.turn);
  if (legal.length === 0) {
    if (check) return { status: 'checkmate', winner: opponent(state.turn) };
    return { status: 'stalemate' };
  }
  if (state.halfmove >= 100) return { status: 'draw', reason: 'fifty-move rule' };
  // threefold repetition
  const counts = {};
  for (const k of state.history) counts[k] = (counts[k] || 0) + 1;
  for (const k in counts) if (counts[k] >= 3) return { status: 'draw', reason: 'threefold repetition' };
  if (insufficientMaterial(state.board)) return { status: 'draw', reason: 'insufficient material' };
  return { status: check ? 'check' : 'ongoing' };
}

function insufficientMaterial(board) {
  const pieces = [];
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) if (board[r][c]) pieces.push(board[r][c]);
  if (pieces.length > 4) return false;
  const types = pieces.map(typeOf).filter((t) => t !== 'K');
  if (types.length === 0) return true; // K vs K
  if (types.length === 1 && (types[0] === 'N' || types[0] === 'B')) return true; // K+minor vs K
  return false;
}

function positionKey(state) {
  return state.board.map((r) => r.map((p) => p || '-').join('')).join('/') + state.turn +
    JSON.stringify(state.castling) + (state.epSquare ? sqName(state.epSquare.row, state.epSquare.col) : '-');
}

function toSAN(prevState, move, nextState) {
  if (move.castle === 'K') return checkSuffix('O-O', nextState);
  if (move.castle === 'Q') return checkSuffix('O-O-O', nextState);
  const pieceType = move.piece ? typeOf(move.piece) : 'P';
  const destination = sqName(move.to.row, move.to.col);
  const capture = move.capture ? 'x' : '';
  if (pieceType === 'P') {
    const fromFile = FILES[move.from.col];
    let san = capture ? `${fromFile}x${destination}` : destination;
    if (move.promotion) san += `=${move.promotion}`;
    return checkSuffix(san, nextState);
  }
  return checkSuffix(`${pieceType}${capture}${destination}`, nextState);
}

function checkSuffix(san, nextState) {
  const status = gameStatus(nextState);
  if (status.status === 'checkmate') return san + '#';
  if (inCheck(nextState, nextState.turn)) return san + '+';
  return san;
}

function toFEN(state) {
  const rows = state.board.map((row) => {
    let s = '', empty = 0;
    for (const p of row) {
      if (!p) { empty++; continue; }
      if (empty) { s += empty; empty = 0; }
      const letter = typeOf(p);
      s += colorOf(p) === 'w' ? letter : letter.toLowerCase();
    }
    if (empty) s += empty;
    return s;
  });
  const castle = `${state.castling.wK ? 'K' : ''}${state.castling.wQ ? 'Q' : ''}${state.castling.bK ? 'k' : ''}${state.castling.bQ ? 'q' : ''}` || '-';
  const ep = state.epSquare ? sqName(state.epSquare.row, state.epSquare.col) : '-';
  return `${rows.join('/')} ${state.turn} ${castle} ${ep} ${state.halfmove} ${state.fullmove}`;
}

function serialize(state) {
  return {
    fen: toFEN(state),
    board: state.board,
    turn: state.turn,
    castling: state.castling,
    epSquare: state.epSquare,
    halfmove: state.halfmove,
    fullmove: state.fullmove,
    moveList: state.moveList,
  };
}

module.exports = {
  startState, cloneState, legalMoves, legalMovesFrom, applyMove, gameStatus,
  inCheck, toFEN, sqName, serialize, colorOf, typeOf, opponent, toSAN,
};
