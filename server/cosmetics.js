'use strict';

const PLAN_ORDER = ['free', 'plan_5', 'plan_10', 'plan_20', 'plan_30'];

const BOARD_THEMES = [
  { id: 'classic', label: 'Classic Green', light: '#ebecd0', dark: '#779556', tier: 'free', pointsCost: 0 },
  { id: 'teal', label: 'Teal', light: '#dff3ee', dark: '#2f7a6b', tier: 'free', pointsCost: 0 },
  { id: 'ice', label: 'Ice', light: '#eaf4fb', dark: '#5d8aa8', tier: 'plan_5', pointsCost: 150 },
  { id: 'rose', label: 'Rose', light: '#fbe7ec', dark: '#b85c72', tier: 'plan_5', pointsCost: 150 },
  { id: 'mono', label: 'Mono', light: '#ececec', dark: '#555555', tier: 'plan_10', pointsCost: 250 },
  { id: 'forest', label: 'Forest', light: '#eef3e2', dark: '#4c6b3f', tier: 'plan_10', pointsCost: 250 },
  { id: 'sunset', label: 'Sunset', light: '#ffe8d6', dark: '#c1502e', tier: 'plan_10', pointsCost: 300 },
  { id: 'ocean', label: 'Ocean', light: '#dff6ff', dark: '#1c6e8c', tier: 'plan_20', pointsCost: 400 },
  { id: 'lavender', label: 'Lavender', light: '#f1e9fb', dark: '#7a5ea8', tier: 'plan_20', pointsCost: 400 },
  { id: 'walnut', label: 'Walnut', light: '#e8d9c4', dark: '#5a3b22', tier: 'plan_20', pointsCost: 450 },
  { id: 'marble', label: 'Marble', light: '#f7f7f5', dark: '#9a9a92', tier: 'plan_30', pointsCost: 600 },
  { id: 'golden', label: 'Golden', light: '#fff6d8', dark: '#caa23a', tier: 'plan_30', pointsCost: 800 },
];

const BLING = [
  { id: 'none', label: 'None', emoji: '', tier: 'free', pointsCost: 0 },
  { id: 'star', label: 'Star', emoji: '⭐', tier: 'free', pointsCost: 0 },
  { id: 'fire', label: 'Fire', emoji: '🔥', tier: 'plan_5', pointsCost: 100 },
  { id: 'target', label: 'Target', emoji: '🎯', tier: 'plan_5', pointsCost: 100 },
  { id: 'zap', label: 'Lightning', emoji: '⚡', tier: 'plan_10', pointsCost: 150 },
  { id: 'gem', label: 'Gem', emoji: '💎', tier: 'plan_10', pointsCost: 200 },
  { id: 'unicorn', label: 'Unicorn', emoji: '🦄', tier: 'plan_10', pointsCost: 200 },
  { id: 'dragon', label: 'Dragon', emoji: '🐉', tier: 'plan_20', pointsCost: 300 },
  { id: 'trophy', label: 'Trophy', emoji: '🏆', tier: 'plan_20', pointsCost: 300 },
  { id: 'medal', label: 'Medal', emoji: '🥇', tier: 'plan_20', pointsCost: 250 },
  { id: 'crown', label: 'Crown', emoji: '👑', tier: 'plan_20', pointsCost: 350 },
  { id: 'wizard', label: 'Wizard', emoji: '🧙', tier: 'plan_30', pointsCost: 500 },
  { id: 'rocket', label: 'Rocket', emoji: '🚀', tier: 'plan_30', pointsCost: 500 },
  { id: 'skull', label: 'Skull', emoji: '💀', tier: 'plan_30', pointsCost: 450 },
  { id: 'alien', label: 'Alien', emoji: '👽', tier: 'plan_30', pointsCost: 500 },
  { id: 'king', label: 'King', emoji: '🤴', tier: 'plan_30', pointsCost: 800 },
];

// CSS-driven piece skins (no image assets — pure style variants on the existing glyphs).
const PIECE_SETS = [
  { id: 'classic', label: 'Classic Staunton', cssClass: '' },
  { id: 'modern', label: 'Modern', cssClass: 'pieces-modern' },
  { id: 'minimalist', label: 'Minimalist', cssClass: 'pieces-minimalist' },
  { id: 'glass', label: 'Glass', cssClass: 'pieces-glass' },
  { id: 'wood', label: 'Wood Carved', cssClass: 'pieces-wood' },
  { id: 'neon', label: 'Neon', cssClass: 'pieces-neon' },
  { id: 'royal-gold', label: 'Royal Gold', cssClass: 'pieces-royal-gold' },
  { id: 'crystal', label: 'Crystal', cssClass: 'pieces-crystal' },
];

const AVATAR_FRAMES = [
  { id: 'bronze', label: 'Bronze', cssClass: 'frame-bronze' },
  { id: 'silver', label: 'Silver', cssClass: 'frame-silver' },
  { id: 'gold', label: 'Gold', cssClass: 'frame-gold' },
  { id: 'platinum', label: 'Platinum', cssClass: 'frame-platinum' },
  { id: 'diamond', label: 'Diamond', cssClass: 'frame-diamond' },
];

const USERNAME_COLORS = [
  { id: 'crimson', label: 'Crimson', cssClass: 'name-crimson' },
  { id: 'gold', label: 'Gold', cssClass: 'name-gold' },
  { id: 'rainbow', label: 'Rainbow', cssClass: 'name-rainbow' },
];

const EMOTE_PACKS = {
  'Classic Reactions': ['👍 GG', '♟️ Nice Move', '😬 Oops'],
  Taunts: ['😏 Too Easy', '😴 Wake Up', '🫡 Respect'],
  'Animated GG': ['🤝 GG'],
};

function slugify(s) {
  return s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

// Board skins sourced from points-shop rewards (not part of the plan-gated BOARD_THEMES catalog).
// Keyed by slug; stored in users.board_theme as "reward:<slug>" when equipped.
const REWARD_BOARD_SKINS = {
  walnut: { label: 'Walnut', light: '#e8d9c4', dark: '#5a3b22' },
  marble: { label: 'Marble', light: '#f7f7f5', dark: '#9a9a92' },
  midnight: { label: 'Midnight', light: '#dadde6', dark: '#222843' },
  galaxy: { label: 'Galaxy', light: '#e3d9f5', dark: '#39296b' },
  ocean: { label: 'Ocean', light: '#dff6ff', dark: '#1c6e8c' },
  forest: { label: 'Forest', light: '#eef3e2', dark: '#4c6b3f' },
  sunset: { label: 'Sunset', light: '#ffe8d6', dark: '#c1502e' },
  'royal-purple': { label: 'Royal Purple', light: '#ece1f7', dark: '#5e3a8c' },
  diamond: { label: 'Diamond', light: '#eafcff', dark: '#5fc9d8' },
  'coral-reef': { label: 'Coral Reef', light: '#fde9e6', dark: '#e0685a' },
  volcano: { label: 'Volcano', light: '#f5dcd2', dark: '#8a2c1f' },
  aurora: { label: 'Aurora', light: '#dffbe9', dark: '#2f8c6e' },
};

// Extracts the dollar value from a "Tournament Voucher ($5)" style reward name, in cents.
function voucherValueCents(name) {
  const m = name.match(/\$(\d+(?:\.\d+)?)/);
  if (!m) return null;
  return Math.round(parseFloat(m[1]) * 100);
}

function boardSkinForStoredTheme(boardTheme) {
  if (!boardTheme || !boardTheme.startsWith('reward:')) return null;
  return REWARD_BOARD_SKINS[boardTheme.slice('reward:'.length)] || null;
}

// Maps a reward name's prefix (before the first ':') to a category, mirroring the client's categorizeReward().
function categorizeRewardName(name) {
  const idx = name.indexOf(':');
  const prefix = idx === -1 ? name : name.slice(0, idx);
  const p = prefix.trim();
  if (p.startsWith('Profile Flair')) return 'Profile Flair';
  if (p.startsWith('Avatar Frame')) return 'Avatar Frame';
  if (p.startsWith('Title')) return 'Title';
  if (p.startsWith('Username Color')) return 'Username Color';
  if (p.startsWith('Emote Pack')) return 'Emote Pack';
  if (p.startsWith('Piece Set')) return 'Piece Set';
  if (p.startsWith('Board Skin')) return 'Board Skin';
  if (p.startsWith('Tournament Voucher')) return 'Tournament Voucher';
  return 'Other';
}

function slugForReward(category, name) {
  // Extract whatever follows the category prefix, e.g. "Title: \"Apprentice\"" -> Apprentice
  const after = name.slice(name.indexOf(':') + 1).trim();
  const stripped = after.replace(/^"|"$/g, '').replace(/^'|'$/g, '');
  if (category === 'Piece Set') {
    const found = PIECE_SETS.find((p) => stripped.toLowerCase().includes(p.label.toLowerCase()) || p.label.toLowerCase().includes(stripped.toLowerCase()));
    return found ? found.id : null;
  }
  if (category === 'Avatar Frame') {
    const found = AVATAR_FRAMES.find((f) => f.label.toLowerCase() === stripped.toLowerCase());
    return found ? found.id : null;
  }
  if (category === 'Username Color') {
    const found = USERNAME_COLORS.find((c) => c.label.toLowerCase() === stripped.toLowerCase());
    return found ? found.id : null;
  }
  if (category === 'Board Skin') {
    const slug = slugify(stripped);
    return REWARD_BOARD_SKINS[slug] ? slug : null;
  }
  if (category === 'Title') return stripped;
  return stripped;
}

function planMeets(userPlan, requiredTier) {
  return PLAN_ORDER.indexOf(userPlan) >= PLAN_ORDER.indexOf(requiredTier);
}

function findItem(type, id) {
  const list = type === 'boardTheme' ? BOARD_THEMES : BLING;
  return list.find((x) => x.id === id);
}

function isUnlocked(user, type, id, purchasedIds) {
  const item = findItem(type, id);
  if (!item) return false;
  if (item.tier === 'free') return true;
  if (planMeets(user.plan, item.tier)) return true;
  return purchasedIds.has(id);
}

function catalogWithStatus(user, purchasedIds) {
  const map = (list, type) => list.map((item) => ({
    ...item,
    unlocked: isUnlocked(user, type, item.id, purchasedIds),
  }));
  return {
    boardThemes: map(BOARD_THEMES, 'boardTheme'),
    bling: map(BLING, 'bling'),
  };
}

module.exports = {
  PLAN_ORDER, BOARD_THEMES, BLING, planMeets, findItem, isUnlocked, catalogWithStatus,
  PIECE_SETS, AVATAR_FRAMES, USERNAME_COLORS, EMOTE_PACKS, REWARD_BOARD_SKINS,
  categorizeRewardName, slugForReward, boardSkinForStoredTheme, slugify, voucherValueCents,
};
