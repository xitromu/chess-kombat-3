(function(root) {
  'use strict';
  // Навигация по восьми экранам — docs/ARCH-2.md §2 и docs/briefs/2s.md.
  // ScreenStack — чистый стек без DOM (его проверяет tests/ui/screens.test.js).
  // Screens — обёртка над разметкой: переключает секции, шапку и фокус.
  // При загрузке модуль к document не обращается.

  const ROOT_SCREEN = 'base';
  const SCREEN_NAMES = Object.freeze(['base', 'wardrobe', 'shop', 'map', 'faceoff', 'game', 'result', 'settings']);

  function checkName(name) {
    if (typeof name !== 'string' || !name) throw new TypeError('Screens: имя экрана должно быть непустой строкой');
    return name;
  }

  class ScreenStack {
    constructor(initial) {
      this.root = ROOT_SCREEN;
      this.currentName = typeof initial === 'string' && initial ? initial : ROOT_SCREEN;
      this.entries = [];
    }

    get current() { return this.currentName; }
    get depth() { return this.entries.length; }

    // На экране «Дом друзей» стек очищается: назад оттуда идти некуда.
    push(name) {
      checkName(name);
      if (name === this.root) {
        this.entries.length = 0;
        this.currentName = name;
        return name;
      }
      if (name === this.currentName) return name;
      this.entries.push(this.currentName);
      this.currentName = name;
      return name;
    }

    // Замена текущего экрана без записи в стек.
    replace(name) {
      checkName(name);
      if (name === this.root) this.entries.length = 0;
      this.currentName = name;
      return name;
    }

    // null на «Доме друзей»: там кнопки «Назад» нет.
    back() {
      if (this.currentName === this.root) return null;
      const previous = this.entries.length ? this.entries.pop() : this.root;
      this.currentName = previous;
      return previous;
    }

    clear() { this.entries.length = 0; }
    list() { return this.entries.slice(); }
  }

  class Screens {
    constructor(events, options) {
      const opts = options || {};
      this.events = events || null;
      this.titles = opts.titles || {};
      this.doc = opts.root || root.document || null;
      this.stack = new ScreenStack(opts.initial);
      this.sections = new Map();
      this.app = null;
      this.title = null;
      this.backButton = null;
      this.settingsButton = null;

      const doc = this.doc;
      if (doc && typeof doc.querySelectorAll === 'function') {
        for (const section of doc.querySelectorAll('[data-screen]')) {
          this.sections.set(section.dataset.screen, section);
        }
        this.app = doc.querySelector('.app');
      }
      if (doc && typeof doc.getElementById === 'function') {
        this.title = doc.getElementById('screen-title');
        this.backButton = doc.getElementById('nav-back');
        this.settingsButton = doc.getElementById('nav-settings');
      }
      this.apply(this.stack.current);
    }

    get current() { return this.stack.current; }
    get depth() { return this.stack.depth; }
    get names() { return Array.from(this.sections.keys()); }

    // show(name, { push = true } = {}) — цепочка вызовов: screens.show('map').back().
    show(name, options) {
      checkName(name);
      if (this.sections.size && !this.sections.has(name)) throw new Error('Screens: неизвестный экран «' + name + '»');
      const push = !options || options.push !== false;
      const from = this.stack.current;
      if (name !== from) {
        if (push) this.stack.push(name);
        else this.stack.replace(name);
      }
      this.apply(name);
      if (name !== from) this.emit(name, from);
      return this;
    }

    back() {
      const from = this.stack.current;
      const name = this.stack.back();
      if (name === null) return this;
      this.apply(name);
      this.emit(name, from);
      return this;
    }

    // «Домой» и «Ещё раз»: стек сбрасывается, экран ставится без записи в стек.
    reset(name) {
      checkName(name);
      if (this.sections.size && !this.sections.has(name)) throw new Error('Screens: неизвестный экран «' + name + '»');
      const from = this.stack.current;
      this.stack.clear();
      this.stack.replace(name);
      this.apply(name);
      if (name !== from) this.emit(name, from);
      return this;
    }

    emit(name, from) {
      if (this.events && typeof this.events.emit === 'function') this.events.emit('screenChanged', { name, from });
    }

    apply(name) {
      const doc = this.doc;
      if (!doc) return;
      for (const [key, section] of this.sections) {
        if (section.classList && typeof section.classList.toggle === 'function') section.classList.toggle('is-active', key === name);
      }
      const isGame = name === 'game';
      if (this.app && this.app.classList) this.app.classList.toggle('in-game', isGame);
      if (this.title) this.title.textContent = this.titles[name] || name;
      if (this.backButton) this.backButton.hidden = name === this.stack.root;
      if (this.settingsButton) this.settingsButton.hidden = name !== this.stack.root;

      const section = this.sections.get(name);
      const target = (section && typeof section.querySelector === 'function' && section.querySelector('[data-focus]')) || this.title;
      if (target && typeof target.focus === 'function') {
        try { target.focus({ preventScroll: true }); } catch (error) { try { target.focus(); } catch (ignored) { /* без фокуса тоже живём */ } }
      }
      if (typeof root.scrollTo === 'function') {
        try { root.scrollTo(0, 0); } catch (error) { /* в Node метода нет */ }
      }
    }
  }

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.ScreenStack = ScreenStack;
  root.ChessKombat.Screens = Screens;
  root.ChessKombat.SCREEN_NAMES = SCREEN_NAMES;
  if (typeof module !== 'undefined') module.exports = { ScreenStack, Screens, ROOT_SCREEN, SCREEN_NAMES };
})(globalThis);
