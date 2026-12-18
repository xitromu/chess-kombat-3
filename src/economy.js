(function(root) {
  'use strict';
  // Экономика — docs/ARCH-2.md §5, docs/TZ.md §8. Только чистые функции, все результаты целые.
  const TIER_BASE = Object.freeze([10, 15, 25, 40, 60]);
  const UNDO_BASE = Object.freeze([40, 60, 100, 160, 240]);
  const ADVICE_PRICE = Object.freeze([30, 60, 120, 240, 240]);
  const OPENING_PREMIUM = Object.freeze([0, 0, 5, 12, 25]);
  const TIERS = TIER_BASE.length;
  const MAX_UNDO_INDEX = 2;

  function tierIndex(tier) {
    const number = Number(tier);
    if (!Number.isFinite(number)) return 0;
    return Math.min(TIERS - 1, Math.max(0, Math.trunc(number) - 1));
  }

  function tierBase(tier) {
    return TIER_BASE[tierIndex(tier)];
  }

  function starsFor(result) {
    return result === 'win' ? 3 : result === 'draw' ? 1 : 0;
  }

  // Победа ×10 при первой, иначе ×1; ничья ×4 при первой, иначе ×0,3; поражение ×0,15 с округлением вверх.
  function resultCoins(options) {
    const opts = options || {};
    const base = tierBase(opts.tier);
    if (opts.result === 'win') return base * (opts.firstWin ? 10 : 1);
    if (opts.result === 'draw') return opts.firstDraw ? base * 4 : Math.round(base * 30 / 100);
    if (opts.result === 'loss') return Math.ceil(base * 15 / 100);
    return 0;
  }

  // reached: сколько своих ходов сыграно по книге героя (0..4). Победа ×1,5 с округлением вниз.
  function openingPremium(options) {
    const opts = options || {};
    const number = Number(opts.reached);
    const reached = Number.isFinite(number) ? Math.min(4, Math.max(0, Math.trunc(number))) : 0;
    const base = OPENING_PREMIUM[reached];
    return opts.won ? Math.floor(base * 3 / 2) : base;
  }

  function undoCost(tier, index) {
    const number = Number(index);
    const step = Number.isFinite(number) ? Math.min(MAX_UNDO_INDEX, Math.max(0, Math.trunc(number))) : 0;
    return UNDO_BASE[tierIndex(tier)] * Math.pow(2, step);
  }

  function advicePrice(slot) {
    const number = Number(slot);
    const index = Number.isFinite(number) ? Math.min(ADVICE_PRICE.length - 1, Math.max(0, Math.trunc(number))) : 0;
    return ADVICE_PRICE[index];
  }

  function roll(random, min, max) {
    const source = typeof random === 'function' ? random : Math.random;
    const value = Number(source());
    const unit = Number.isFinite(value) ? Math.min(0.999999999, Math.max(0, value)) : 0;
    return min + Math.floor(unit * (max - min + 1));
  }

  function consolation(random = Math.random) {
    return roll(random, 3, 5);
  }

  function dailyChest(random = Math.random) {
    return roll(random, 20, 40);
  }

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.Economy = Object.freeze({
    tierBase, starsFor, resultCoins, openingPremium, undoCost, advicePrice,
    confusedBonus: 10, miniGoalReward: 5,
    consolation, dailyChest
  });
  if (typeof module !== 'undefined') module.exports = root.ChessKombat.Economy;
})(globalThis);
