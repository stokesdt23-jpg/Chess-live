'use strict';
// A small book of well-known openings, matched by their SAN move prefix.
// Each entry's `moves` is the exact SAN sequence (White & Black alternating)
// from the starting position. We match the longest prefix that fits the
// game's move list so far.

const OPENING_BOOK = [
  { name: 'Italian Game', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'] },
  { name: 'Ruy-Lopez', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'] },
  { name: 'Scotch Game', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'd4'] },
  { name: "Petrov's Defense", moves: ['e4', 'e5', 'Nf3', 'Nf6'] },
  { name: "King's Gambit", moves: ['e4', 'e5', 'f4'] },
  { name: 'Vienna Game', moves: ['e4', 'e5', 'Nc3'] },
  { name: 'Sicilian Defense', moves: ['e4', 'c5'] },
  { name: 'Sicilian: Open', moves: ['e4', 'c5', 'Nf3'] },
  { name: 'French Defense', moves: ['e4', 'e6'] },
  { name: 'Caro-Kann Defense', moves: ['e4', 'c6'] },
  { name: 'Pirc Defense', moves: ['e4', 'd6'] },
  { name: 'Scandinavian Defense', moves: ['e4', 'd5'] },
  { name: "Alekhine's Defense", moves: ['e4', 'Nf6'] },
  { name: "Queen's Gambit", moves: ['d4', 'd5', 'c4'] },
  { name: "Queen's Gambit Declined", moves: ['d4', 'd5', 'c4', 'e6'] },
  { name: "Queen's Gambit Accepted", moves: ['d4', 'd5', 'c4', 'dxc4'] },
  { name: 'Slav Defense', moves: ['d4', 'd5', 'c4', 'c6'] },
  { name: "King's Indian Defense", moves: ['d4', 'Nf6', 'c4', 'g6'] },
  { name: 'Nimzo-Indian Defense', moves: ['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4'] },
  { name: 'Grünfeld Defense', moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'd5'] },
  { name: 'Dutch Defense', moves: ['d4', 'f5'] },
  { name: 'London System', moves: ['d4', 'd5', 'Nf3', 'Nf6', 'Bf4'] },
  { name: 'English Opening', moves: ['c4'] },
  { name: 'Réti Opening', moves: ['Nf3', 'd5', 'c4'] },
  { name: "Bird's Opening", moves: ['f4'] },
];

function sameStart(sanList, moves) {
  for (let i = 0; i < moves.length; i++) {
    if (sanList[i] !== moves[i]) return false;
  }
  return true;
}

function detectOpening(sanList) {
  let best = null;
  for (const entry of OPENING_BOOK) {
    if (entry.moves.length > sanList.length) continue;
    if (sameStart(sanList, entry.moves)) {
      if (!best || entry.moves.length > best.moves.length) best = entry;
    }
  }
  return best ? best.name : null;
}

module.exports = { detectOpening, OPENING_BOOK };
