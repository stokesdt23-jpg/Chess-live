'use strict';

const K_FACTOR = 32;

// Assumed "rating" of each bot difficulty, used as the opponent rating
// when a human plays a bot, so bot games still move your Elo.
const BOT_ELO = { easy: 800, medium: 1200, hard: 1700 };

function expectedScore(rating, opponentRating) {
  return 1 / (1 + Math.pow(10, (opponentRating - rating) / 400));
}

// score: 1 = win, 0.5 = draw, 0 = loss
function nextRating(rating, opponentRating, score) {
  const expected = expectedScore(rating, opponentRating);
  return Math.round(rating + K_FACTOR * (score - expected));
}

module.exports = { nextRating, expectedScore, BOT_ELO, K_FACTOR };
