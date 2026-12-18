(function(root) {
  'use strict';
  // Звуковой слой: короткие синтезированные сигналы на действия ребёнка (работа 3E).
  // Файлов нет. При загрузке к DOM не обращается; AudioContext
  // берётся из root только в unlock(). Музыкальная петля убрана по решению владельца 16.12.
  const MAX_VOICES = 8;          // одновременно звучащих сигналов
  const MASTER_GAIN = 0.25;      // −12 дБ: потолок громкости всего слоя
  const MAX_DURATION = 0.6;      // с, для всех сигналов кроме win
  const MAX_DURATION_WIN = 1.5;  // с
  const SEMITONE = Math.pow(2, 1 / 12);
  const MAX_STEP = 12;           // ступень комбо монетки: до октавы
  const FLOOR = 0.0001;

  // Одна нота сигнала: тип волны, частота (Гц), сдвиг от начала сигнала (с), длительность (с),
  // пик громкости (0…1), конечная частота для скольжения (0 — без скольжения).
  function note(type, f, t, d, g, f2) { return { type, f, t, d, g, f2: f2 || 0 }; }

  // Сумма пиков одновременно звучащих нот одного сигнала не превышает 1,
  // поэтому с MASTER_GAIN ни один сигнал не громче −12 дБ.
  const SIGNALS = {
    tap: [note('sine', 620, 0, 0.05, 0.5)],
    move: [note('triangle', 340, 0, 0.09, 0.6, 270)],
    capture: [note('triangle', 520, 0, 0.06, 0.6), note('triangle', 300, 0.06, 0.12, 0.7)],
    check: [note('square', 660, 0, 0.08, 0.35), note('square', 880, 0.08, 0.14, 0.35)],
    castle: [note('triangle', 392, 0, 0.1, 0.45), note('triangle', 494, 0.09, 0.1, 0.45), note('triangle', 587, 0.18, 0.14, 0.45)],
    advice: [note('sine', 523, 0, 0.12, 0.5), note('sine', 659, 0.09, 0.12, 0.5), note('sine', 784, 0.18, 0.16, 0.5)],
    undo: [note('triangle', 520, 0, 0.2, 0.5, 300)],
    blocked: [note('square', 160, 0, 0.07, 0.35), note('square', 140, 0.1, 0.1, 0.35)],
    coin: [note('sine', 987.77, 0, 0.06, 0.5), note('sine', 1318.51, 0.06, 0.22, 0.5)],
    purchase: [note('triangle', 523, 0, 0.1, 0.45), note('triangle', 659, 0.08, 0.1, 0.45), note('triangle', 784, 0.16, 0.1, 0.45), note('triangle', 1047, 0.24, 0.2, 0.5)],
    trophy: [note('triangle', 587, 0, 0.09, 0.45), note('triangle', 740, 0.1, 0.09, 0.45), note('triangle', 880, 0.2, 0.09, 0.45), note('triangle', 1175, 0.3, 0.24, 0.5)],
    win: [note('triangle', 523, 0, 0.14, 0.5), note('triangle', 659, 0.14, 0.14, 0.5), note('triangle', 784, 0.28, 0.14, 0.5), note('triangle', 1047, 0.42, 0.2, 0.5),
      note('sine', 1047, 0.62, 0.5, 0.3), note('sine', 1319, 0.62, 0.5, 0.3), note('sine', 1568, 0.62, 0.5, 0.3)],
    lose: [note('triangle', 392, 0, 0.14, 0.5), note('triangle', 330, 0.14, 0.14, 0.5), note('triangle', 262, 0.28, 0.26, 0.5)],
    draw: [note('triangle', 494, 0, 0.14, 0.5), note('triangle', 440, 0.14, 0.24, 0.5)],
    confused: [note('sine', 392, 0, 0.14, 0.5, 330), note('sine', 330, 0.15, 0.17, 0.5, 440)]
  };
  const NAMES = Object.freeze(Object.keys(SIGNALS));

  function stepOf(opts) {
    const raw = opts ? Number(opts.step) : 0;
    if (!Number.isFinite(raw)) return 0;
    return Math.min(MAX_STEP, Math.max(0, Math.floor(raw)));
  }

  class Audio {
    constructor() {
      this.enabled = true;
      this.volume = 1;
      this.ctx = null;
      this.master = null;
      this.voices = new Set();
    }
    applyGain() { if (this.master) this.master.gain.value = MASTER_GAIN * this.volume; }
    setVolume(value) {
      const raw = Number(value);
      this.volume = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 1;
      this.applyGain();
      return this.volume;
    }

    // Вызывается из обработчика первого касания. Повторный вызов контекст не пересоздаёт, а возобновляет.
    unlock() {
      if (!this.ctx) {
        const Ctor = root.AudioContext || root.webkitAudioContext;
        if (typeof Ctor !== 'function') return false;
        try {
          const ctx = new Ctor();
          const master = ctx.createGain();
          master.gain.value = MASTER_GAIN * this.volume;
          master.connect(ctx.destination);
          this.ctx = ctx;
          this.master = master;
        } catch (error) {
          this.ctx = null;
          this.master = null;
          return false;
        }
      }
      try {
        if (this.ctx.state === 'suspended' && typeof this.ctx.resume === 'function') {
          const resumed = this.ctx.resume();
          if (resumed && typeof resumed.catch === 'function') resumed.catch(() => {});
        }
      } catch (error) { /* контекст остаётся как есть */ }
      return true;
    }

    setEnabled(on) {
      this.enabled = !!on;
    }

    play(name, opts) {
      if (!this.enabled || !this.ctx) return;
      try {
        const notes = this.plan(name, opts);
        if (!notes) return;
        this.purge();
        if (this.voices.size >= MAX_VOICES) return;
        this.start(notes);
      } catch (error) { /* звук не должен ломать игру */ }
    }

    // Ноты сигнала либо null, если имя неизвестно.
    plan(name, opts) {
      const own = Object.prototype.hasOwnProperty.call(SIGNALS, name);
      if (!own) return null;
      const base = SIGNALS[name];
      if (name !== 'coin') return base;
      const k = Math.pow(SEMITONE, stepOf(opts));
      return base.map(n => ({ type: n.type, f: n.f * k, t: n.t, d: n.d, g: n.g, f2: n.f2 ? n.f2 * k : 0 }));
    }

    start(notes) {
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const voice = { nodes: [], pending: 0, until: 0 };
      try {
        for (const n of notes) {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          const from = now + n.t;
          const to = from + n.d;
          osc.type = n.type;
          osc.frequency.setValueAtTime(n.f, from);
          if (n.f2) osc.frequency.linearRampToValueAtTime(n.f2, to);
          gain.gain.setValueAtTime(FLOOR, from);
          gain.gain.linearRampToValueAtTime(n.g, from + Math.min(0.02, n.d / 2));
          gain.gain.exponentialRampToValueAtTime(FLOOR, to);
          osc.connect(gain);
          gain.connect(this.master);
          osc.onended = () => this.finish(voice);
          osc.start(from);
          osc.stop(to);
          voice.nodes.push({ osc, gain });
          voice.pending += 1;
          voice.until = Math.max(voice.until, to);
        }
        this.voices.add(voice);
      } catch (error) {
        this.release(voice);
      }
    }

    finish(voice) {
      if (voice.pending <= 0) return;
      voice.pending -= 1;
      if (voice.pending === 0) this.release(voice);
    }

    release(voice) {
      voice.pending = 0;
      this.voices.delete(voice);
      for (const node of voice.nodes) {
        node.osc.onended = null;
        try { node.osc.disconnect(); node.gain.disconnect(); } catch (error) { /* узел уже отключён */ }
      }
      voice.nodes.length = 0;
    }

    // Страховка: если браузер не прислал onended, сигнал, давно отзвучавший, освобождается сам.
    purge() {
      const now = this.ctx.currentTime;
      for (const voice of [...this.voices]) {
        if (voice.until + 0.25 < now) this.release(voice);
      }
    }
  }

  Audio.NAMES = NAMES;
  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.Audio = Audio;
  if (typeof module !== 'undefined') module.exports = { Audio };
})(globalThis);
