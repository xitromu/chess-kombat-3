(function(root) {
  'use strict';
  const LEVELS = Object.freeze([
    null,
    Object.freeze({ skill: 5, depth: 6, miss: 0.10 }),
    Object.freeze({ skill: 10, depth: 8, miss: 0.06 }),
    Object.freeze({ skill: 14, depth: 10, miss: 0.03 }),
    Object.freeze({ skill: 18, depth: 13, miss: 0.01 }),
    Object.freeze({ skill: 20, depth: 15, miss: 0 })
  ]);
  const STOP_AT = 4500;
  const HARD_AT = 4600;
  const INIT_LIMIT = 4500;
  const DRAIN_LIMIT = 600;
  const abortError = () => Object.assign(new Error('Поиск остановлен'), { name: 'AbortError' });
  function random(seed) {
    let n = Number(seed) >>> 0;
    n = Math.imul(n ^ n >>> 16, 0x21f0aaad);
    n = Math.imul(n ^ n >>> 15, 0x735a2d97);
    return ((n ^ n >>> 15) >>> 0) / 4294967296;
  }
  function boundedInt(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, Math.trunc(number)));
  }
  function customDifficulty(opts) {
    if (!opts || opts.advice) return null;
    const value = opts.difficulty;
    return value && typeof value === 'object' && value.enabled ? value : null;
  }
  function parameters(tier, opts = {}) {
    if (opts.analysis) {
      const depth = Number(opts.depth);
      return { skill: 20, depth: Number.isFinite(depth) && depth > 0 ? Math.min(20, Math.trunc(depth)) : 12, miss: false };
    }
    if (!LEVELS[tier]) throw new RangeError('Не тот ярус.');
    const custom = customDifficulty(opts);
    const next = opts.advice ? LEVELS[Math.min(5, tier + 1)] : LEVELS[tier];
    const skill = custom ? boundedInt(custom.skill, 0, 20, next.skill) : next.skill;
    const depth = custom ? boundedInt(custom.depth, 1, 20, next.depth) : next.depth;
    const rawMiss = custom ? Number(custom.miss) : next.miss * 100;
    const missChance = custom && !Number.isFinite(rawMiss) ? next.miss : Math.min(1, Math.max(0, rawMiss / 100));
    const miss = !opts.advice && random(opts.seed) < Math.min(1, missChance * (opts.missMultiplier || 1));
    // При промахе движок не зовётся: ход выбирается случайно в pump() (решение владельца 2026-12-15).
    return { skill, depth: depth + (opts.advice && tier === 5 ? 1 : 0), miss };
  }
  class Engine {
    constructor(events, config = {}) {
      this.events = events;
      this.data = config.data || root.ChessKombat.StockfishData;
      this.WorkerClass = config.WorkerClass || root.Worker;
      this.worker = null;
      this.url = null;
      this.initializing = null;
      this.active = null;
      this.queue = [];
      this.tier = 1;
      this.generation = 0;
      this.disposed = false;
      this.searching = false;
      this.stale = false;
      this.drainWaiters = [];
    }
    status(message) { if (this.events) this.events.emit('engineStatus', message); }
    setLevel(tier) { parameters(tier); this.tier = tier; }
    init() {
      if (this.disposed) return Promise.reject(abortError());
      if (this.initializing) return this.initializing;
      if (this.worker) return Promise.resolve();
      this.status('Движок просыпается');
      let settled = false;
      let initializing;
      initializing = new Promise((resolve, reject) => {
        const done = error => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          this.initFinish = null;
          if (this.initializing === initializing) this.initializing = null;
          if (error) { this.resetWorker(); reject(error); }
          else { this.status('Движок готов'); resolve(); }
        };
        const timer = setTimeout(() => done(new Error('Движок не запустился.')), INIT_LIMIT);
        this.initFinish = done;
        try {
          if (!this.WorkerClass || !this.data) throw new Error('Движок недоступен');
          const prefix = "self.__SFW=Uint8Array.from(atob('" + this.data.SF_BIN + "'),c=>c.charCodeAt(0));";
          const glue = atob(this.data.SF_GLUE);
          const anchor = 'locateFile:function(e){return e},print:';
          if (!glue.includes(anchor)) throw new Error('Неизвестный формат движка');
          const source = prefix + glue.replace(anchor, 'wasmBinary:self.__SFW,' + anchor);
          this.url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
          const worker = new this.WorkerClass(this.url);
          this.worker = worker;
          worker.onmessage = event => {
            if (worker !== this.worker || typeof event.data !== 'string') return;
            const line = event.data;
            if (line === 'uciok') setTimeout(() => { if (worker === this.worker) worker.postMessage('isready'); }, 0);
            else if (line === 'readyok') done();
            else if (this.stale) { if (line.startsWith('bestmove ')) { this.stale = false; this.flushDrain(); } }
            else if (this.active && this.active.handle) this.active.handle(line);
          };
          worker.onerror = () => {
            const error = new Error('Движок перезапускается');
            this.status(error.message);
            if (!settled) done(error);
            else {
              const job = this.active;
              this.resetWorker();
              if (job && job.finish) job.finish(null);
            }
          };
          worker.postMessage('uci');
        } catch (error) { done(error); }
      });
      if (!settled) this.initializing = initializing;
      return initializing;
    }
    resetWorker() {
      if (this.worker) this.worker.terminate();
      if (this.url) URL.revokeObjectURL(this.url);
      this.worker = null;
      this.url = null;
      this.searching = false;
      this.stale = false;
      this.flushDrain();
    }
    flushDrain() {
      const waiters = this.drainWaiters;
      this.drainWaiters = [];
      waiters.forEach(waiter => waiter());
    }
    drain() {
      if (!this.stale) return Promise.resolve();
      return new Promise(resolve => {
        const timer = setTimeout(() => this.resetWorker(), DRAIN_LIMIT);
        this.drainWaiters.push(() => { clearTimeout(timer); resolve(); });
      });
    }
    go(fen, opts = {}) {
      const params = parameters(opts.tier || this.tier, opts);
      if (this.disposed) return Promise.reject(abortError());
      if (typeof fen !== 'string' || /[\r\n]/.test(fen)) return Promise.reject(new Error('Некорректная позиция'));
      return new Promise((resolve, reject) => {
        const job = { fen, opts, params, resolve, reject, requested: Date.now(), generation: this.generation };
        this.queue.push(job);
        this.pump();
      });
    }
    async pump() {
      if (this.active || !this.queue.length) return;
      const job = this.queue.shift();
      this.active = job;
      const legal = job.opts.legalMoves || [];
      let last = null;
      let lastLines = [];
      let settled = false;
      const analysis = !!job.opts.analysis;
      const requestedLimit = Number(job.opts.limit);
      const stopAt = analysis && Number.isFinite(requestedLimit) && requestedLimit > 0
        ? Math.min(STOP_AT, requestedLimit) : STOP_AT;
      const hardAt = analysis ? Math.min(HARD_AT, stopAt + 2000) : HARD_AT;
      let stopTimer = null;
      let hardTimer = null;
      const sortedLines = () => lastLines.filter(Boolean).slice().sort((a, b) => a.index - b.index)
        .map(line => ({ index: line.index, move: line.move, cp: line.cp, mate: line.mate, depth: line.depth }));
      const finish = value => {
        if (settled) return;
        settled = true;
        clearTimeout(stopTimer); clearTimeout(hardTimer);
        if (job.opts.signal) job.opts.signal.removeEventListener('abort', cancel);
        const fallback = { move: last && last.move || legal[0] || null, cp: last && last.cp, mate: last && last.mate, depth: last && last.depth || 0, source: last ? 'timeout-pv' : 'fallback' };
        if (analysis) fallback.lines = sortedLines();
        const result = Object.assign({}, fallback, value, { miss: job.params.miss, elapsedMs: Date.now() - job.requested });
        if (job.generation !== this.generation) job.reject(abortError());
        else {
          if (result.source === 'fallback') this.status('Запасной ход.');
          job.resolve(result);
          if (this.events) this.events.emit('bestmove', result);
        }
        if (this.active === job) this.active = null;
        setTimeout(() => this.pump(), 0);
      };
      const cancel = () => this.stop();
      job.finish = finish;
      const armTimers = from => {
        clearTimeout(stopTimer); clearTimeout(hardTimer);
        stopTimer = setTimeout(() => {
          if (this.worker && this.searching) this.worker.postMessage('stop');
        }, Math.max(0, stopAt - (Date.now() - from)));
        hardTimer = setTimeout(() => {
          const initFinish = this.initFinish;
          if (initFinish) initFinish(new Error('Превышено время запуска'));
          this.resetWorker();
          finish(null);
        }, Math.max(0, hardAt - (Date.now() - from)));
      };
      const age = Date.now() - job.requested;
      if (!analysis) armTimers(job.requested);
      if (job.opts.signal) {
        if (job.opts.signal.aborted) { cancel(); return; }
        job.opts.signal.addEventListener('abort', cancel, { once: true });
      }
      // Промах босса — случайный легальный ход: движок не зовём. Любимый дебют босса (книгу) ведёт game.js
      // до движка, поэтому промах его не ломает — он только для ходов вне книги.
      if (job.params.miss && legal.length) {
        const seed = (Number(job.opts.seed) || 0) * 7919 + legal.length + (Number(job.opts.missMultiplier) || 1) * 104729;
        let pool = legal;
        if (typeof job.opts.missPicker === 'function') {
          try {
            const picked = job.opts.missPicker(legal);
            if (Array.isArray(picked)) {
              const safe = picked.filter(move => legal.includes(move));
              if (safe.length) pool = safe;
            }
          } catch (error) { /* запасной пул — все легальные ходы */ }
        }
        const index = Math.floor(random(seed) * pool.length) % pool.length;
        finish({ move: pool[index], depth: 0, cp: null, mate: null, source: 'miss' });
        return;
      }
      if (!analysis && age >= stopAt) { finish(null); return; }
      try {
        await this.drain();
        if (settled || job.generation !== this.generation) return;
        await this.init();
        if (settled || job.generation !== this.generation) return;
        await new Promise(resolve => setTimeout(resolve, 0));
        if (settled || !this.worker) return;
        job.handle = line => {
          if (line.startsWith('info ')) {
            const depthMatch = /\bdepth (\d+)/.exec(line);
            const depth = depthMatch ? Number(depthMatch[1]) : 0;
            const cp = /\bscore cp (-?\d+)/.exec(line);
            const mate = /\bscore mate (-?\d+)/.exec(line);
            if (analysis) {
              // Режим разбора: собираем линии multipv 1…N по последнему сообщению для каждого номера.
              const pvLine = /\bpv ((?:[a-h][1-8][a-h][1-8][qrbn]?\s*)+)/.exec(line);
              if (!pvLine) return;
              const moves = pvLine[1].trim().split(/\s+/);
              const move = moves[0];
              if (!legal.includes(move)) return;
              const multi = /\bmultipv (\d+)/.exec(line);
              const index = multi ? Number(multi[1]) : 1;
              lastLines[index - 1] = {
                index: index, move: move,
                cp: cp ? Number(cp[1]) : null, mate: mate ? Number(mate[1]) : null,
                depth: depth, pv: moves.slice(0, 12)
              };
              const lines = lastLines.filter(Boolean).sort((a, b) => a.index - b.index);
              if (lines.length) last = lines[0];
              return;
            }
            const pv = /\bpv ([a-h][1-8][a-h][1-8][qrbn]?)/.exec(line);
            if (pv && legal.includes(pv[1])) last = { move: pv[1], cp: cp ? Number(cp[1]) : null, mate: mate ? Number(mate[1]) : null, depth: depth };
          } else if (line.startsWith('bestmove ')) {
            this.searching = false;
            const move = line.split(/\s+/)[1];
            if (analysis) {
              const lines = sortedLines();
              const top = lines[0];
              if (top && legal.includes(move)) {
                finish({ move: top.move, cp: top.cp, mate: top.mate, depth: top.depth, lines: lines, source: 'stockfish' });
              } else {
                finish(null);
              }
            } else {
              finish(legal.includes(move) ? Object.assign({}, last, { move, source: 'stockfish' }) : null);
            }
          }
        };
        const multi = analysis ? Math.max(1, Math.min(10, Math.trunc(Number(job.opts.multipv) || 1))) : 1;
        this.worker.postMessage('setoption name Skill Level value ' + job.params.skill);
        this.worker.postMessage('setoption name Hash value 16');
        this.worker.postMessage('setoption name MultiPV value ' + multi);
        this.worker.postMessage('position fen ' + job.fen);
        this.worker.postMessage('go depth ' + job.params.depth);
        this.searching = true;
        // Лимит разбора отсчитывается от начала поиска, а не от постановки в очередь: холодный старт WASM его не съедает.
        if (analysis) armTimers(Date.now());
      } catch (error) { if (!settled) finish(null); }
    }
    stop() {
      this.generation++;
      const jobs = this.queue.splice(0);
      jobs.forEach(job => job.reject(abortError()));
      const active = this.active;
      if (active && active.finish) active.finish(null);
      if (this.active === active) this.active = null;
      if (this.worker && this.searching) {
        this.searching = false;
        this.stale = true;
        this.worker.postMessage('stop');
      }
      this.flushDrain();
    }
    dispose() {
      this.disposed = true;
      this.stop();
      const initFinish = this.initFinish;
      if (initFinish) initFinish(abortError());
      this.resetWorker();
    }
  }
  root.ChessKombat = root.ChessKombat || {};
  Object.assign(root.ChessKombat, { Engine, LEVELS });
  if (typeof module !== 'undefined') module.exports = { Engine, LEVELS, parameters, random };
})(globalThis);
