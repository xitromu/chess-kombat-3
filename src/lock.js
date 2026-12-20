(function(root) {
  'use strict';
  // Взрослый слой и замок — работа 4F-1 (docs/briefs/4f.md §6, docs/TZ.md §2, §12 F-6).
  // Kid-safe вход: долгое нажатие на замок ≥ 1.5 с. Отпустил раньше или увёл палец дальше 10 px —
  // ничего не открылось. Состояние живёт только в памяти страницы (не localStorage): после
  // перезагрузки замок снова закрыт. Открытые экраны (journal, replay, analysis) проверяют isUnlocked().

  const HOLD_MS = 1500;         // сколько нужно держать
  const MOVE_LIMIT = 10;        // px: больше — это жест, а не нажатие
  const TICK_MS = 100;          // обновление полоски удержания
  const GUARDED = Object.freeze(['journal', 'replay', 'analysis']);

  const TEXT = {
    title: 'Взрослый слой',
    hold: 'Держи замок',
    open: 'Слой открыт',
    closed: 'Замок закрыт',
    hint: 'Удерживай замок',
    close: 'Закрыть',
    back: 'Назад',
    journal: 'Журнал',
    replay: 'Промотка',
    atlas: 'Атлас',
    album: 'Альбом'
  };

  function isPlain(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  // --- чистые функции тайминга (проверяются фейковым таймером) ---

  function isLongEnough(ms) {
    return Number(ms) >= HOLD_MS;
  }

  // 0…1 — насколько заполнена полоска удержания.
  function progressOf(ms) {
    const value = Number(ms);
    if (!Number.isFinite(value) || value <= 0) return 0;
    return Math.min(1, value / HOLD_MS);
  }

  function distance(from, to) {
    if (!isPlain(from) || !isPlain(to)) return 0;
    const dx = (Number(to.clientX) || 0) - (Number(from.clientX) || 0);
    const dy = (Number(to.clientY) || 0) - (Number(from.clientY) || 0);
    return Math.sqrt(dx * dx + dy * dy);
  }

  function isDrag(from, to) {
    return distance(from, to) > MOVE_LIMIT;
  }

  class Lock {
    constructor(options) {
      const opts = options || {};
      this.opts = opts;
      this.doc = opts.doc || root.document || null;
      this.C = opts.C || root.ChessKombat || {};
      this.events = opts.events || null;
      this.screens = opts.screens || null;
      this.getProfile = typeof opts.getProfile === 'function' ? opts.getProfile
        : () => (opts.store && opts.store.profile) || {};
      this.icon = typeof opts.icon === 'function' ? opts.icon : () => '';
      this.timers = opts.timers || root;
      this.now = typeof opts.now === 'function' ? opts.now : () => Date.now();
      this.unlocked = false;     // только память: разблокировка на сессию
      this.hold = null;          // { at, x, y, timer, ticker }
      this.active = false;

      const find = id => (this.doc && typeof this.doc.getElementById === 'function' ? this.doc.getElementById(id) : null);
      this.el = {
        button: find('lock-button'), state: find('lock-state'), bar: find('lock-bar'),
        note: find('lock-note'), close: find('lock-close'), back: find('lock-back'),
        root: find('lock-links')
      };
      this.wire();
    }

    wire() {
      const doc = this.doc;
      if (!doc || typeof doc.addEventListener !== 'function') return;
      this.bind(this.el.button);
      if (this.el.close && typeof this.el.close.addEventListener === 'function') {
        this.el.close.addEventListener('click', () => this.lock());
      }
      if (this.el.back && typeof this.el.back.addEventListener === 'function') {
        this.el.back.addEventListener('click', () => this.back());
      }
      if (this.el.root && typeof this.el.root.addEventListener === 'function') {
        this.el.root.addEventListener('click', event => this.onLink(event));
      }
    }

    // Навесить удержание на любую кнопку-замок (на Базе, в настройках, на экране).
    bind(element) {
      if (!element || typeof element.addEventListener !== 'function') return false;
      element.addEventListener('pointerdown', event => this.startHold(event, element));
      element.addEventListener('pointermove', event => this.moveHold(event));
      element.addEventListener('pointerup', () => this.endHold());
      element.addEventListener('pointercancel', () => this.cancelHold());
      element.addEventListener('pointerleave', () => this.cancelHold());
      // Интеграция 4F-1: уход фокуса/перехват захвата — тоже отмена (kid-safe: слой не должен
      // открыться «сам», пока палец/Enter уже не на кнопке).
      element.addEventListener('blur', () => this.cancelHold());
      element.addEventListener('lostpointercapture', () => this.cancelHold());
      // Клавиатура и читалка: удержание Enter/Space работает как касание.
      element.addEventListener('keydown', event => {
        if (event && (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') && !event.repeat) {
          this.startHold({ clientX: 0, clientY: 0 }, element);
        }
      });
      element.addEventListener('keyup', event => {
        if (event && (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar')) this.endHold();
      });
      element.addEventListener('click', () => { if (this.unlocked) this.open(); });
      return true;
    }

    open() {
      if (!this.unlocked) return false;
      this.requestScreen('lock');
      return true;
    }

    // --- удержание ---

    startHold(event, element) {
      if (this.unlocked || this.hold) return false;
      const point = isPlain(event) ? event : {};
      const source = element || this.el.button;
      this.hold = {
        at: this.now(), x: Number(point.clientX) || 0, y: Number(point.clientY) || 0,
        timer: null, ticker: null, element: source || null
      };
      this.hold.timer = this.timers.setTimeout(() => this.finishHold(), HOLD_MS);
      this.hold.ticker = this.timers.setInterval(() => this.paintProgress(), TICK_MS);
      this.paintProgress();
      this.setMessage(TEXT.hold);
      if (source && source.classList) source.classList.add('is-holding');
      return true;
    }

    moveHold(event) {
      const hold = this.hold;
      if (!hold) return false;
      const point = isPlain(event) ? event : {};
      if (isDrag({ clientX: hold.x, clientY: hold.y }, { clientX: Number(point.clientX) || 0, clientY: Number(point.clientY) || 0 })) {
        this.cancelHold();
        this.setMessage(TEXT.closed);
        return false;
      }
      return true;
    }

    // Отпустил раньше срока — замок закрыт.
    endHold() {
      if (!this.hold) return false;
      const held = this.now() - this.hold.at;
      if (isLongEnough(held)) { this.finishHold(); return true; }
      this.cancelHold();
      this.setMessage(TEXT.closed);
      return false;
    }

    finishHold() {
      this.clearHold();
      this.unlock();
      return true;
    }

    cancelHold() {
      this.clearHold();
      this.paintProgress();
      return false;
    }

    clearHold() {
      const hold = this.hold;
      if (!hold) return;
      if (hold.timer !== null && hold.timer !== undefined && typeof this.timers.clearTimeout === 'function') {
        this.timers.clearTimeout(hold.timer);
      }
      if (hold.ticker !== null && hold.ticker !== undefined && typeof this.timers.clearInterval === 'function') {
        this.timers.clearInterval(hold.ticker);
      }
      const element = hold.element || this.el.button;
      this.hold = null;
      if (element && element.classList) element.classList.remove('is-holding');
    }

    // --- состояние ---

    isUnlocked() { return this.unlocked === true; }

    unlock() {
      if (this.unlocked) return false;
      this.unlocked = true;
      this.clearHold();
      this.paintProgress();
      if (this.active) this.render();
      else this.paintState();
      if (this.events) this.events.emit('unlocked', { at: this.now() });
      return true;
    }

    lock() {
      if (!this.unlocked) return false;
      this.unlocked = false;
      this.clearHold();
      this.paintProgress();
      if (this.active) this.render();
      else this.paintState();
      if (this.events) this.events.emit('locked', { at: this.now() });
      return true;
    }

    // Обёртка залоченного экрана: true — показываем содержимое, false — остаётся подсказка.
    guard(name, element) {
      const allowed = this.isUnlocked();
      const host = element || null;
      if (host) {
        if ('hidden' in host) host.hidden = allowed;
        if (!allowed && 'textContent' in host) host.textContent = TEXT.hint;
      }
      const denied = GUARDED.indexOf(String(name || '')) !== -1;
      return allowed || !denied;
    }

    needs(name) { return GUARDED.indexOf(String(name || '')) !== -1; }

    // --- экран ---

    onScreen(info) {
      this.active = (info && info.name) === 'lock';
      if (this.active) this.render();
    }

    show() { this.active = true; this.render(); return this; }
    hide() { this.active = false; this.clearHold(); return this; }
    close() { return this.hide(); }

    back() {
      this.close();
      if (typeof this.opts.back === 'function') {
        try { this.opts.back(); } catch (error) { /* возврат делает приложение */ }
      }
      if (this.events) this.events.emit('lockBack', {});
    }

    setMessage(text) {
      if (this.el.note) this.el.note.textContent = text || '';
    }

    paintProgress() {
      const bar = this.el.bar;
      if (!bar) return 0;
      const ms = this.hold ? this.now() - this.hold.at : (this.unlocked ? HOLD_MS : 0);
      const value = Math.round(progressOf(ms) * 100);
      if ('textContent' in bar) bar.textContent = '';
      if (bar.style) bar.style.width = value + '%';
      if (bar.setAttribute) bar.setAttribute('aria-valuenow', String(value));
      return value;
    }

    paintState() {
      const state = this.el.state;
      if (state && 'textContent' in state) state.textContent = this.unlocked ? TEXT.open : TEXT.closed;
      if (state && state.setAttribute) state.setAttribute('aria-label', this.unlocked ? TEXT.open : TEXT.closed);
      if (this.el.button && this.el.button.setAttribute) {
        this.el.button.setAttribute('aria-disabled', 'false');
        this.el.button.setAttribute('aria-label', this.unlocked ? 'Взрослый слой открыт: открыть' : TEXT.hold);
      }
    }

    linkHtml(name, label, iconId) {
      return '<button class="btn" type="button" data-open-screen="' + name + '" aria-label="' + label + '">' +
        this.icon(iconId) + label + '</button>';
    }

    render() {
      this.paintState();
      this.paintProgress();
      this.setMessage(this.unlocked ? TEXT.open : TEXT.hold);
      return this.unlocked;
    }

    onLink(event) {
      const target = event && event.target;
      const node = target && typeof target.closest === 'function' ? target.closest('[data-open-screen]') : null;
      if (!node || !node.dataset || !node.dataset.openScreen) return;
      this.requestScreen(node.dataset.openScreen);
    }

    requestScreen(name) {
      let wanted = String(name || '');
      if (!wanted) return false;
      if (typeof this.opts.redirect === 'function') {
        try {
          const redirected = this.opts.redirect(wanted);
          if (typeof redirected === 'string' && redirected) wanted = redirected;
        } catch (error) { /* оставляем исходный экран */ }
      }
      if (this.needs(wanted) && !this.isUnlocked()) {
        this.setMessage(TEXT.hint);
        return false;
      }
      if (this.screens && typeof this.screens.show === 'function') {
        try { this.screens.show(wanted); } catch (error) { /* экран ещё не подключён */ }
      }
      if (this.events) this.events.emit('screenRequest', { name: wanted });
      return true;
    }
  }

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.Lock = Lock;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Lock;
    module.exports.HOLD_MS = HOLD_MS;
    module.exports.MOVE_LIMIT = MOVE_LIMIT;
    module.exports.GUARDED = GUARDED;
    module.exports.TEXT = TEXT;
    module.exports.isLongEnough = isLongEnough;
    module.exports.progressOf = progressOf;
    module.exports.distance = distance;
    module.exports.isDrag = isDrag;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
