(function(root) {
  'use strict';
  // Сессия боя: лимит советов, платный возврат, расчёт наград, сундук дня.
  // docs/briefs/2d.md, docs/ARCH-2.md §6, docs/TZ.md §8. Деньги — только через Progress и Store.

  const MAX_ADVICE_SLOTS = 5;
  const SEED_MAX = 1000000000;

  function dependency(name, path) {
    const ns = root.ChessKombat;
    if (ns && ns[name]) return ns[name];
    if (typeof require === 'function') {
      const loaded = require(path);
      if (loaded && loaded[name]) return loaded[name];
      if (loaded) return loaded;
    }
    throw new Error('Не подключён модуль ' + name + '.');
  }

  function pad2(value) { return String(value).padStart(2, '0'); }

  // Работа 4F-1: книга названий может отсутствовать в сборке — тогда сессия ведёт себя как раньше.
  function soft(name, path) {
    try { return dependency(name, path); } catch (error) { return null; }
  }

  function defaultMakeId() {
    return 'g' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1000000000).toString(36);
  }

  function awardTotal(award) {
    if (!award || !award.coins) return 0;
    const coins = award.coins;
    return (Number(coins.result) || 0) + (Number(coins.premium) || 0) + (Number(coins.confused) || 0)
      + (Number(coins.mini) || 0) + (Number(coins.names) || 0);
  }

  // Список названий за партию: строки или { name }, без повторов, в порядке встречи (работа 4F-1, B-4).
  function recognizedList(items) {
    const out = [];
    const source = Array.isArray(items) ? items : [items];
    for (const item of source) {
      const name = typeof item === 'string' ? item.trim()
        : (item && typeof item === 'object' && typeof item.name === 'string' ? item.name.trim() : '');
      if (!name) continue;
      if (out.indexOf(name) === -1) out.push(name);
    }
    return out;
  }

  class Session {
    constructor(options) {
      const opts = options || {};
      this.game = opts.game || null;
      this.store = opts.store || null;
      this.events = opts.events || null;
      this.audio = opts.audio || null; // звук даёт wireAudio в main.js; ссылка оставлена для 2C/2T
      this.coins = opts.coins || null;
      // Без подтверждения ничего не списываем: по умолчанию — отказ.
      this.confirm = typeof opts.confirm === 'function' ? opts.confirm : function() {};
      this.makeId = typeof opts.makeId === 'function' ? opts.makeId : defaultMakeId;
      this.now = typeof opts.now === 'function' ? opts.now : function() { return Date.now(); };
      this.random = typeof opts.random === 'function' ? opts.random : Math.random;
      this.pending = 0;
      this.adviceBonus = 0;
      this.summaryId = '';
      this.settled = false;
      this.settledIds = new Set();
      this.lastResult = null;
      this.celebrated = false;
      // Работа 4F-1 (B-4): названия дебютов, распознанные в текущей партии. Игра сообщает их
      // через session.addRecognizedName(name) или событием nameFound — см. docs/briefs/4f.md ч. 4F-1 п. 1.
      this.recognized = [];
      this.dialogueLines = [];
      if (this.events) {
        this.events.on('stateChanged', state => this.onState(state));
        this.events.on('coinsCollected', payload => this.onCollected(payload));
        this.events.on('nameFound', payload => this.addRecognizedName(payload));
      }
    }

    // Хук для main.js / игры: одно распознанное название. Принимает строку или { name },
    // а также массив таких значений. Повторы внутри партии отбрасываются. Возвращает true, если список вырос.
    addRecognizedName(name) {
      if (!Array.isArray(this.recognized)) this.recognized = [];
      const found = recognizedList(Array.isArray(name) ? name : [name]);
      if (!found.length) return false;
      let grew = false;
      for (const item of found) {
        if (this.recognized.indexOf(item) !== -1) continue;
        this.recognized.push(item);
        grew = true;
      }
      return grew;
    }

    // Что накоплено за партию (копия).
    recognizedNames() { return this.recognized.slice(); }

    // Сохранение и восстановление накопленного за незавершённую партию (выход из игры / перезагрузка).
    sessionMeta() {
      return {
        recognized: this.recognized.slice(),
        dialogueLines: Array.isArray(this.dialogueLines) ? this.dialogueLines.map(entry => Object.assign({}, entry)) : [],
        adviceBonus: Number.isFinite(Number(this.adviceBonus)) ? Math.max(0, Math.trunc(Number(this.adviceBonus))) : 0
      };
    }

    restoreMeta(meta) {
      const source = meta && typeof meta === 'object' ? meta : {};
      this.pending = 0;
      this.summaryId = '';
      this.settled = false;
      this.celebrated = false;
      this.lastResult = null;
      this.adviceBonus = Number.isFinite(Number(source.adviceBonus)) ? Math.max(0, Math.trunc(Number(source.adviceBonus))) : 0;
      this.recognized = recognizedList(Array.isArray(source.recognized) ? source.recognized : []);
      this.dialogueLines = Array.isArray(source.dialogueLines)
        ? source.dialogueLines.filter(entry => entry && typeof entry === 'object' && typeof entry.text === 'string').map(entry => ({
          ply: Math.max(0, Math.trunc(Number(entry.ply) || 0)),
          id: typeof entry.id === 'string' ? entry.id : '',
          kind: typeof entry.kind === 'string' ? entry.kind : '',
          who: typeof entry.who === 'string' ? entry.who : '',
          text: entry.text.slice(0, 2000),
          short: typeof entry.short === 'string' ? entry.short : ''
        }))
        : [];
      return this;
    }

    recordDialogue(line) {
      const state = this.game && this.game.state;
      if (!state || !line || typeof line.text !== 'string') return;
      const ply = state.san.length;
      this.dialogueLines = this.dialogueLines.filter(entry => entry.ply <= ply);
      this.dialogueLines.push({
        ply, id: line.id, kind: line.kind,
        who: ({ host: 'Молотуша', foe: 'Босс', friend: 'Друг', hero: 'Герой' })[line.role] || '',
        text: line.clean || line.text, short: line.short || ''
      });
      if (!this.settled) return;
      const linesByPly = this.dialogueLines.map(entry => Object.assign({}, entry));
      this.lastResult.summary.linesByPly = linesByPly;
      const profile = this.store.profile;
      const journal = profile.journal.map(record => String(record.id) === this.summaryId
        ? Object.assign({}, record, { linesByPly }) : record);
      this.store.update(Object.assign({}, profile, { journal }));
    }

    say(text) { if (this.events) this.events.emit('message', text); }

    // Календарный день устройства: 'YYYY-MM-DD'.
    today() {
      const value = this.now();
      const date = value instanceof Date ? value : new Date(Number(value));
      const safe = Number.isFinite(date.getTime()) ? date : new Date();
      return safe.getFullYear() + '-' + pad2(safe.getMonth() + 1) + '-' + pad2(safe.getDate());
    }

    // 5 базовых + купленные слоты + 1 за накормленного сегодня героя + бонус вызова.
    currentLimit() {
      const LIMITS = dependency('LIMITS', './game.js');
      const profile = this.store.profile;
      const heroId = profile.heroId;
      const fed = profile.fed && profile.fed[heroId] === this.today() ? 1 : 0;
      return LIMITS.advices + (Number(profile.adviceSlots) || 0) + fed + this.adviceBonus;
    }

    // Своя сложность из настроек: общая таблица по ярусам + правки матрицы для конкретного босса.
    // Возвращает параметры только для ходов босса этого боя; подсказки и разбор их не используют.
    fightDifficulty(boss) {
      const settings = this.store && this.store.profile && this.store.profile.settings;
      const d = settings && settings.difficulty;
      if (!d || !d.enabled) return null;
      const info = boss || {};
      const id = Math.trunc(Number(info.id) || 0);
      const tier = Math.min(5, Math.max(1, Math.trunc(Number(info.tier) || 1)));
      let LEVELS = null;
      try { LEVELS = dependency('LEVELS', './engine.js'); } catch (error) { LEVELS = null; }
      const base = LEVELS && LEVELS[tier] ? LEVELS[tier] : { skill: 10, depth: 8, miss: 0.05 };
      const row = d.bosses && typeof d.bosses === 'object' ? d.bosses[String(id)] : null;
      const pick = (key, fallback) => {
        const raw = row && row[key];
        const number = Number(raw);
        return raw !== undefined && raw !== null && Number.isFinite(number) ? Math.trunc(number) : fallback;
      };
      return {
        enabled: true,
        skill: pick('skill', base.skill),
        depth: pick('depth', base.depth),
        miss: pick('miss', Math.round((Number(base.miss) || 0) * 100))
      };
    }

    startFight(boss, opts) {
      const options = opts || {};
      const bonus = Number(options.adviceBonus);
      this.adviceBonus = Number.isFinite(bonus) ? Math.max(0, Math.trunc(bonus)) : 0;
      const seed = Number(options.seed);
      const seedValue = Number.isFinite(seed)
        ? Math.trunc(seed)
        : 1 + Math.min(SEED_MAX - 1, Math.floor(Math.max(0, Math.min(0.999999999, Number(this.random()) || 0)) * SEED_MAX));
      this.pending = 0;
      this.summaryId = '';
      this.settled = false;
      this.lastResult = null;
      this.celebrated = false;
      this.recognized = [];
      this.dialogueLines = [];
      this.game.start(boss, boss.tier, undefined, {
        heroId: this.store.profile.heroId,
        adviceLimit: this.currentLimit(),
        seed: seedValue,
        difficulty: this.fightDifficulty(boss)
      });
      return this.game.state;
    }

    adviceItem() {
      const Shop = dependency('Shop', '../shop.js');
      const Economy = dependency('Economy', './economy.js');
      const slots = Math.max(0, Math.min(MAX_ADVICE_SLOTS, Math.trunc(Number(this.store.profile.adviceSlots) || 0)));
      const id = 'advice-' + (6 + slots);
      const item = Shop && typeof Shop.byId === 'function' ? Shop.byId(id) : null;
      return item || { id: id, price: Economy.advicePrice(slots) };
    }

    requestAdvice() {
      const block = this.game.adviceBlock();
      if (block !== 'limit') { this.game.advice(); return; }
      const slots = Number(this.store.profile.adviceSlots) || 0;
      if (slots >= MAX_ADVICE_SLOTS) {
        this.say('Советы закончились.');
        return;
      }
      const item = this.adviceItem();
      this.confirm('Купить: ' + item.price + ' монеток', 'Он останется навсегда.', () => {
        const result = this.store.buy(item);
        if (!result.ok) { this.say(result.reason); return; }
        this.game.setAdviceLimit(this.currentLimit());
        this.game.advice();
      });
    }

    requestUndo() {
      const block = this.game.undoBlock();
      if (block !== null) { this.game.undo(); return; }
      const Economy = dependency('Economy', './economy.js');
      const state = this.game.state;
      const cost = Economy.undoCost(state.tier, state.usedUndos);
      const coins = this.store.profile.coins;
      if (coins < cost) { this.say('Не хватает монеток.'); return; }
      this.confirm('Вернуть: ' + cost + ' монеток', 'Монетки спишутся сразу.', () => {
        const profile = this.store.profile;
        if (profile.coins < cost) { this.say('Не хватает монеток.'); return; }
        this.store.update(Object.assign({}, profile, { coins: profile.coins - cost }));
        if (this.events) this.events.emit('purchase', { itemId: 'undo', price: cost });
        this.game.undo();
      });
    }

    onState(state) {
      if (!state) return;
      this.dialogueLines = this.dialogueLines.filter(line => line.ply <= state.san.length);
      if (state.phase === 'finished') this.settle();
    }

    // Помощник для main.js (работа 4F-1): собрать список названий из SAN сыгранной партии по тому же
    // правилу, что и в бою: идём по полуходам и берём только названия глубже предыдущего.
    // Вызывается по желанию интегратора (до settle); автоматически не запускается, чтобы не менять
    // награды существующих сценариев. Двойного счёта нет: монеты считает Progress по profile.names.
    collectNamesFromSan() {
      const NamesBook = soft('NamesBook', './names-book.js');
      const state = this.game && this.game.state;
      if (!NamesBook || !state || !Array.isArray(state.san) || !state.san.length) return;
      let prev = null;
      for (let ply = 1; ply <= state.san.length; ply += 1) {
        const hit = NamesBook.recognize(state.san.slice(0, ply), prev);
        if (!hit || !hit.name) continue;
        prev = hit;
        this.addRecognizedName(hit.name);
      }
    }

    // Один раз на партию: награда, утешительный сундук, события trophy и gameResult.
    settle() {
      const base = this.game.summary();
      if (!base) return null;
      if (this.settled) return this.lastResult;
      if (!this.summaryId) this.summaryId = String(this.makeId());
      if (this.settledIds.has(this.summaryId)) return this.lastResult;
      const Progress = dependency('Progress', './progress.js');
      const newNames = recognizedList([].concat(base.newNames || [], this.recognized || []));
      const summary = Object.assign({ id: this.summaryId, ts: Number(this.now()) }, base, {
        newNames: newNames, linesByPly: this.dialogueLines.map(entry => Object.assign({}, entry))
      });
      const applied = Progress.applyGame(this.store.profile, summary);
      if (applied.award) this.store.update(applied.profile);
      let consolation = 0;
      if (summary.result === 'loss') {
        const gift = Progress.consolation(this.store.profile, this.random);
        consolation = gift.amount;
        this.store.update(gift.profile);
      }
      const result = {
        summary: summary, award: applied.award, consolation: consolation,
        undo: summary.usedUndos > 0, newNames: newNames
      };
      this.settled = true;
      this.settledIds.add(this.summaryId);
      this.lastResult = result;
      if (this.events) {
        if (applied.award && applied.award.trophy) this.events.emit('trophy', { slotId: applied.award.trophy });
        this.events.emit('gameResult', result);
      }
      return result;
    }

    // Работа 4F-2 (docs/briefs/4f.md ч. 4F-2 п. 4): отложенная дозапись результата разбора к записи
    // журнала. Экран разбора вызывает её, когда Analysis.run уже вернулся: партия к тому моменту
    // уже в журнале (её записал settle), а разбор — только что посчитан.
    // recordId по умолчанию — партия этой сессии. На налады не влияет: монетки начислены в settle,
    // здесь меняется только поле record.analysis. Возвращает boolean (найдена ли запись).
    attachAnalysis(recordId, analysis) {
      const Progress = dependency('Progress', './progress.js');
      const wanted = recordId === undefined ? this.summaryId : recordId;
      return Progress.attachAnalysis(this.store, wanted, analysis);
    }

    publishWallet() {
      if (!this.events || !this.store) return;
      const coins = Math.max(0, (Number(this.store.profile.coins) || 0) - this.pending);
      this.events.emit('walletChanged', { coins: coins });
    }

    onCollected(payload) {
      const amount = payload && typeof payload === 'object' ? Number(payload.amount) : Number(payload);
      if (!Number.isFinite(amount) || amount <= 0) return;
      this.pending = Math.max(0, this.pending - Math.trunc(amount));
      this.publishWallet();
    }

    // Экран результата показан: монетки высыпаются, кошелёк растёт по мере сбора.
    celebrate(origin) {
      const result = this.lastResult || this.settle();
      if (!result) return 0;
      if (this.celebrated) { this.publishWallet(); return this.pending; }
      // Вся сумма разбивки: при поражении это монетки за бой плюс утешительный сундук (ревью 2F-A, D-5).
      const amount = awardTotal(result.award) + (result.summary.result === 'loss' ? result.consolation : 0);
      this.celebrated = true;
      const layer = this.coins && typeof this.coins.burst === 'function' ? this.coins : null;
      if (amount > 0 && layer) {
        this.pending = amount;
        try { layer.burst({ amount: amount, origin: origin }); } catch (error) { this.pending = 0; }
      } else {
        this.pending = 0;
      }
      this.publishWallet();
      return amount;
    }

    leaveResult() {
      if (this.coins && typeof this.coins.destroy === 'function') {
        try { this.coins.destroy(); } catch (error) { /* слой уже снят */ }
      }
      this.pending = 0;
      this.publishWallet();
    }

    // Сундук дня: один раз на календарный день, при входе на базу.
    openDailyChest() {
      const Progress = dependency('Progress', './progress.js');
      const result = Progress.dailyChest(this.store.profile, this.today(), this.random);
      if (!result.opened) return result;
      this.store.update(result.profile);
      if (this.events) this.events.emit('dailyChest', { amount: result.amount });
      return result;
    }
  }

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.Session = Session;
  root.ChessKombat.SessionAward = Object.freeze({ total: awardTotal });
  if (typeof module !== 'undefined') module.exports = { Session, awardTotal, recognizedList };
})(globalThis);
