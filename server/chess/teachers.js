'use strict';
// Six original teacher personas for Teacher Mode. Each has a distinct voice
// used to wrap the same underlying chess analysis (best move + why).

const TEACHERS = [
  { id: 'coach-tia', name: 'Coach Tia', emoji: '🌻', tagline: 'Patient & encouraging — great if you\'re just starting out.' },
  { id: 'prof-voss', name: 'Professor Voss', emoji: '🦉', tagline: 'Deep opening theory, precise and academic.' },
  { id: 'sgt-hawke', name: 'Sergeant Hawke', emoji: '🦅', tagline: 'Aggressive attacking chess. No mercy.' },
  { id: 'lady-rosalind', name: 'Lady Rosalind', emoji: '🌹', tagline: 'Elegant, positional, strategic play.' },
  { id: 'ziggy', name: 'Ziggy', emoji: '⚡', tagline: 'Fast, fun, blitz energy — keep it moving!' },
  { id: 'old-kestrel', name: 'Old Kestrel', emoji: '🧓', tagline: 'Wise classical principles from decades at the board.' },
];

const PIECE_PURPOSE = {
  P: 'push a pawn forward to claim central space and open lines for your other pieces',
  N: 'develop your knight to an active square where it controls key squares',
  B: 'develop your bishop onto an open diagonal',
  R: 'activate your rook, usually best done on an open file',
  Q: "bring your queen into the game — just be careful not to expose her too early",
  K: 'move your king, which is normally only needed for safety',
};

const PROMOTION_NAME = { Q: 'Queen', R: 'Rook', B: 'Bishop', N: 'Knight' };

function coreExplanation(ctx) {
  let core;
  if (ctx.castle) {
    core = 'castle your king to safety and connect your rooks';
  } else if (ctx.promotion) {
    core = `push your pawn all the way to promotion, turning it into a new ${PROMOTION_NAME[ctx.promotion] || 'piece'}`;
  } else {
    core = PIECE_PURPOSE[ctx.pieceType] || 'make a solid, principled move';
  }
  if (ctx.capture) core += ', picking up material along the way';
  if (ctx.check) core += ', and it comes with check';
  return core;
}

// intro/outro phrasing per persona; varied a little by move number so it
// doesn't feel too robotic across a whole game.
const VOICES = {
  'coach-tia': {
    intro: ['Nice work getting this far! ', "You're doing great. ", "Okay, let's take a look. "],
    lead: (san) => `I'd go with ${san} here.`,
    outro: [' Take your time — every move is a chance to learn.', " You've got this!", ' Small steps, big progress.'],
  },
  'prof-voss': {
    intro: ['Let us examine the position. ', 'From a theoretical standpoint, ', 'Analyzing the current structure: '],
    lead: (san) => `the engine-preferred continuation is ${san}.`,
    outro: [' This follows established opening principles.', ' Precision here pays dividends later in the game.', ' Note the long-term positional implications.'],
  },
  'sgt-hawke': {
    intro: ['No hesitation. ', 'Listen up. ', 'Here we go — '],
    lead: (san) => `hit them with ${san}.`,
    outro: [' Keep the pressure on.', ' Never let up.', ' Attack, attack, attack.'],
  },
  'lady-rosalind': {
    intro: ['Allow me to suggest something refined. ', 'A graceful option presents itself: ', 'Consider the following with elegance: '],
    lead: (san) => `${san} would serve you well.`,
    outro: [' Patience and harmony win the day.', ' Every piece should work in concert.', ' Beauty on the board often hides the deepest strength.'],
  },
  ziggy: {
    intro: ['Ooh ooh, quick one! ', "Let's gooo — ", 'Zip zip, here we are: '],
    lead: (san) => `play ${san}, it's snappy.`,
    outro: [' Onward, no time to waste!', ' Keep that tempo up!', ' Fast hands, sharp mind!'],
  },
  'old-kestrel': {
    intro: ['In my many years at the board, ', 'An old principle applies here: ', 'Let me share some wisdom: '],
    lead: (san) => `the sound move is ${san}.`,
    outro: [' Good chess is built on patience.', ' The fundamentals never go out of style.', ' Slow and steady wins many games.'],
  },
};

function explainMove(teacherId, ctx) {
  const voice = VOICES[teacherId] || VOICES['coach-tia'];
  const idx = Math.max(0, ctx.moveNumber || 0) % voice.intro.length;
  const core = coreExplanation(ctx);
  let openingNote = '';
  if (ctx.openingName) {
    openingNote = `You're in ${ctx.openingName} territory. `;
  }
  return `${openingNote}${voice.intro[idx]}${voice.lead(ctx.san)} The idea is to ${core}.${voice.outro[idx]}`;
}

function getTeacher(id) {
  return TEACHERS.find((t) => t.id === id) || null;
}

module.exports = { TEACHERS, explainMove, getTeacher };
