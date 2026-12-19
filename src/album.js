(function(root) {
  'use strict';
  // Экран «Альбом наклеек» — работа 4F-1 (docs/briefs/4f.md §3, docs/TZ.md §5.3).
  // 359 названий из names.js: собранная наклейка — имя + персонаж вида, несобранная — силуэт с «?».
  // Вид босса выбирается детерминированно по названию (hash), поэтому наклейка не «прыгает» между
  // запусками. Профиль экран не меняет: награды выдаёт связка Session/Progress (4F-2).

  const GRID_LIMIT = 400;

  const TEXT = {
    title: 'Альбом наклеек',
    back: 'Назад',
    collected: 'Собрано',
    of: 'из',
    search: 'Найти дебют',
    all: 'Все',
    mine: 'Мои',
    rest: 'Осталось',
    empty: 'Ничего не найдено.',
    noData: 'Книга названий не подключена.',
    locked: 'Наклейка закрыта',
    open: 'Открыть'
  };

  function isPlain(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  // Тот же FNV-1a с «лавинкой», что в openings.js: соседние названия не липнут к одному виду.
  function hash(text) {
    let value = 2166136261;
    const source = String(text || '');
    for (let i = 0; i < source.length; i += 1) {
      value = Math.imul(value ^ source.charCodeAt(i), 16777619);
    }
    value ^= value >>> 16;
    value = Math.imul(value, 0x85ebca6b);
    value ^= value >>> 13;
    value = Math.imul(value, 0xc2b2ae35);
    return (value ^ (value >>> 16)) >>> 0;
  }

  // Вид босса 1…10 по названию.
  function speciesOf(name) {
    return hash(String(name || '').trim().toLowerCase()) % 10 + 1;
  }

  function artData() {
    const C = root.ChessKombat || {};
    return isPlain(C.ArtData) ? C.ArtData : null;
  }

  function artSrc(key) {
    const data = artData();
    if (!data) return '';
    const value = Object.prototype.hasOwnProperty.call(data, key) ? data[key] : '';
    return typeof value === 'string' ? value : '';
  }

  function namesSource(self) {
    const C = (self && self.C) || root.ChessKombat || {};
    if (C.Names && typeof C.Names.all === 'function') return C.Names;
    if (typeof require === 'function') {
      try {
        const loaded = require('../names.js');
        if (loaded && typeof loaded.all === 'function') return loaded;
      } catch (error) { /* книги названий нет — экран покажет заглушку */ }
    }
    return null;
  }

  function collected(profile) {
    const names = isPlain(profile) && isPlain(profile.names) ? profile.names : {};
    const out = new Set();
    for (const key of Object.keys(names)) {
      if (key && names[key]) out.add(key);
    }
    return out;
  }

  // Полный список наклеек: имя, ECO, линия, вид, собрана ли.
  function stickers(profile, options) {
    const opts = options || {};
    const source = opts.Names || namesSource(opts.self);
    const entries = source && typeof source.all === 'function' ? source.all() : [];
    const owned = opts.owned || collected(profile);
    const list = (Array.isArray(entries) ? entries : []).filter(isPlain).map(entry => {
      const name = typeof entry.name === 'string' ? entry.name : '';
      if (!name) return null;
      const moves = Array.isArray(entry.moves) ? entry.moves.filter(san => typeof san === 'string' && san) : [];
      return {
        name: name,
        eco: typeof entry.eco === 'string' ? entry.eco : '',
        moves: moves,
        species: speciesOf(name),
        owned: owned.has(name)
      };
    }).filter(Boolean);
    return list.slice(0, GRID_LIMIT);
  }

  function totals(list) {
    let owned = 0;
    for (const item of list) if (item && item.owned) owned += 1;
    return { owned: owned, total: list.length, rest: list.length - owned };
  }

  // Поиск и фильтр: по названию и ECO, в любом регистре; «Мои» — только собранные.
  function filter(list, query, onlyOwned) {
    const text = String(query || '').trim().toLowerCase();
    return (Array.isArray(list) ? list : []).filter(item => {
      if (!item) return false;
      if (onlyOwned && !item.owned) return false;
      if (!text) return true;
      return String(item.name).toLowerCase().indexOf(text) !== -1 ||
        String(item.eco).toLowerCase().indexOf(text) !== -1;
    });
  }

  class Album {
    constructor(options) {
      const opts = options || {};
      this.opts = opts;
      this.doc = opts.doc || root.document || null;
      this.C = opts.C || root.ChessKombat || {};
      this.events = opts.events || null;
      this.getProfile = typeof opts.getProfile === 'function' ? opts.getProfile
        : () => (opts.store && opts.store.profile) || {};
      this.icon = typeof opts.icon === 'function' ? opts.icon : () => '';
      this.onBack = typeof opts.back === 'function' ? opts.back : null;
      this.active = false;
      this.query = '';
      this.onlyOwned = false;
      this.cache = { source: null, list: null };

      const find = id => (this.doc && typeof this.doc.getElementById === 'function' ? this.doc.getElementById(id) : null);
      this.el = { grid: find('album-grid'), count: find('album-count'), note: find('album-note'),
        search: find('album-search'), mine: find('album-mine'), back: find('album-back') };
      this.wire();
      if (this.events && typeof this.events.on === 'function') {
        this.events.on('screenChanged', info => this.onScreen(info));
        this.events.on('profileChanged', () => { if (this.active) this.render(); });
      }
    }

    wire() {
      const doc = this.doc;
      if (!doc || typeof doc.addEventListener !== 'function') return;
      if (this.el.grid) this.el.grid.addEventListener('click', event => this.onClick(event));
      if (this.el.search && typeof this.el.search.addEventListener === 'function') {
        this.el.search.addEventListener('input', () => {
          this.query = String(this.el.search.value || '');
          this.render();
        });
      }
      if (this.el.mine && typeof this.el.mine.addEventListener === 'function') {
        this.el.mine.addEventListener('click', () => this.toggleOwned());
      }
      if (this.el.back && typeof this.el.back.addEventListener === 'function') {
        this.el.back.addEventListener('click', () => this.back());
      }
    }

    onScreen(info) {
      this.active = (info && info.name) === 'album';
      if (this.active) this.render();
    }

    show() { this.active = true; this.render(); return this; }
    hide() { this.active = false; return this; }
    close() { return this.hide(); }

    back() {
      this.close();
      if (this.onBack) { try { this.onBack(); } catch (error) { /* возврат делает приложение */ } }
      if (this.events) this.events.emit('albumBack', {});
    }

    list() {
      const source = namesSource({ C: this.C });
      const profile = this.getProfile() || {};
      if (this.cache.source === source && this.cache.profile === profile) return this.cache.list;
      const list = stickers(profile, { Names: source, self: this });
      this.cache = { source: source, profile: profile, list: list };
      return list;
    }

    escape(value) {
      return String(value === undefined || value === null ? '' : value)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    note(text) { if (this.el.note) this.el.note.textContent = text || ''; }

    // Картинка вида босса берётся из того же спрайта, что и в бою (boss-species-N);
    // без ArtData остаётся силуэт-кружок — наклейка не обязанна быть картинкой.
    artHtml(item) {
      const src = artSrc('boss-species-' + item.species);
      if (!src) return '<i class="sticker-ghost" aria-hidden="true"></i>';
      return '<img class="sticker-art" src="' + this.escape(src) + '" alt="" draggable="false">';
    }

    itemHtml(item) {
      const aria = item.name + (item.eco ? ' (' + item.eco + ')' : '') +
        (item.owned ? ', ' + TEXT.open : ', ' + TEXT.locked);
      const hint = item.owned ? item.name : 'Откроется в бою';
      return '<button class="sticker' + (item.owned ? ' is-owned' : ' is-locked') + '" type="button"' +
        ' data-sticker="' + this.escape(item.name) + '" data-owned="' + (item.owned ? '1' : '0') + '"' +
        ' title="' + this.escape(hint) + '" aria-label="' + this.escape(aria) + '">' +
        '<span class="sticker-face">' + (item.owned ? this.artHtml(item) : '<b class="sticker-mark" aria-hidden="true">?</b>') +
        '</span>' +
        '<span class="sticker-name">' + this.escape(item.owned ? item.name : (item.eco || '?')) + '</span>' +
        '</button>';
    }

    render() {
      if (!this.el.grid) return '';
      const all = this.list();
      if (!all.length) {
        this.el.grid.innerHTML = '';
        if (this.el.count) this.el.count.textContent = '';
        this.note(TEXT.noData);
        return '';
      }
      const counts = totals(all);
      const shown = filter(all, this.query, this.onlyOwned);
      if (this.el.count) {
        const label = TEXT.collected + ' ' + counts.owned + ' ' + TEXT.of + ' ' + counts.total;
        this.el.count.textContent = label;
        this.el.count.setAttribute('aria-label', label + ', ' + TEXT.rest + ' ' + counts.rest);
      }
      if (this.el.mine) {
        this.el.mine.setAttribute('aria-pressed', this.onlyOwned ? 'true' : 'false');
        this.el.mine.classList.toggle('is-on', this.onlyOwned);
      }
      const groups = new Map();
      for (const item of shown) {
        const letter = String(item.eco || '?').charAt(0) || '?';
        if (!groups.has(letter)) groups.set(letter, []);
        groups.get(letter).push(item);
      }
      let html = '';
      for (const letter of Array.from(groups.keys()).sort()) {
        html += '<h3 class="album-group">Группа ' + this.escape(letter) + '</h3>';
        for (const item of groups.get(letter)) html += this.itemHtml(item);
      }
      this.el.grid.innerHTML = html;
      this.note(shown.length ? '' : TEXT.empty);
      return this.el.grid.innerHTML;
    }

    toggleOwned() {
      this.onlyOwned = !this.onlyOwned;
      if (this.active) this.render();
      return this.onlyOwned;
    }

    onClick(event) {
      const target = event && event.target;
      const node = target && typeof target.closest === 'function' ? target.closest('[data-sticker]') : null;
      if (!node || !node.dataset) return;
      const name = node.dataset.sticker;
      if (!name) return;
      // Несобранная наклейка никуда не ведёт: ребёнок видит только силуэт.
      if (node.dataset.owned !== '1') { this.note(TEXT.locked); return; }
      const item = this.list().find(row => row.name === name) || { name: name, species: speciesOf(name) };
      if (this.events) this.events.emit('albumOpen', { name: name, species: item.species, eco: item.eco });
    }
  }

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.Album = Album;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Album;
    module.exports.TEXT = TEXT;
    module.exports.hash = hash;
    module.exports.speciesOf = speciesOf;
    module.exports.stickers = stickers;
    module.exports.totals = totals;
    module.exports.filter = filter;
    module.exports.collected = collected;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
