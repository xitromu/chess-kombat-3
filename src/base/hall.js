(function(root) {
  'use strict';
  // Доска славы — работа 2I (docs/briefs/2i.md): 50 мест с полочками, призы (побеждённые боссы)
  // ребёнок расставляет сам. Деньги не трогаем; профиль — только через store.update.
  // Раскладка хранится в profile.hall (id босса → индекс места 0…49).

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

  const Model = dependency('BaseModel', './model.js');

  const DRAG_THRESHOLD = 8;   // px: дальше касание считается перетаскиванием
  const REACTION_MS = 600;    // анимация реакции не длиннее 600 мс
  const EMPTY_SPOT_TEXT = 'Победи этого босса.';

  class Hall {
    constructor(options) {
      const opts = options || {};
      this.store = opts.store || null;
      this.events = opts.events || null;
      this.audio = opts.audio || null;
      this.doc = opts.doc || root.document || null;
      this.icon = typeof opts.icon === 'function' ? opts.icon : Model.icon;
      this.bosses = opts.bosses || dependency('Bosses', '../../bosses.js');

      this.drag = null;
      this.dirty = false;
      this.suppressClick = false;
      this.syncing = false;
      this.cols = 0;
      this.revealedKey = '';
      this.trophyCounts = new Map();
      this.flashes = new Map();

      this.bind();
      // Первую отрисовку делает main.js (renderProfile): так синхронизация profile.hall
      // не срабатывает посреди создания экранов.
    }

    // --- разметка и слушатели ---

    bind() {
      const doc = this.doc;
      if (!doc || typeof doc.getElementById !== 'function') return;
      this.section = doc.querySelector('[data-screen="hall"]');
      this.board = doc.getElementById('hall-board');
      this.noteNode = doc.getElementById('hall-note');
      this.progress = doc.getElementById('hall-progress');

      if (this.board) this.board.addEventListener('click', event => this.onBoardClick(event));
      if (this.section) {
        this.section.addEventListener('pointerdown', event => this.onPointerDown(event));
        this.section.addEventListener('pointermove', event => this.onPointerMove(event));
        this.section.addEventListener('pointerup', event => this.onPointerUp(event));
        this.section.addEventListener('pointercancel', event => this.onPointerCancel(event));
      }
      if (typeof doc.addEventListener === 'function') {
        const outside = handler => event => {
          if (this.section && event.target && this.section.contains(event.target)) return;
          handler.call(this, event);
        };
        doc.addEventListener('pointermove', outside(this.onPointerMove));
        doc.addEventListener('pointerup', outside(this.onPointerUp));
        doc.addEventListener('pointercancel', outside(this.onPointerCancel));
      }
      const view = doc.defaultView;
      if (view && typeof view.addEventListener === 'function') {
        view.addEventListener('resize', () => {
          const cols = this.columns();
          if (cols !== this.cols) this.render();
        });
      }
      if (this.events) {
        this.events.on('screenChanged', info => {
          if (!info || info.name !== 'hall') return;
          this.render();
          const profile = this.profile();
          if (profile) this.revealLastTrophy(Model.hallLayout(profile.hall, profile.trophies));
        });
      }
    }

    // --- мелкие помощники ---

    profile() { return this.store ? this.store.profile : null; }

    play(name) {
      if (this.audio && typeof this.audio.play === 'function') this.audio.play(name);
    }

    emit(name, payload) {
      if (this.events && typeof this.events.emit === 'function') this.events.emit(name, payload);
    }

    note(text) {
      if (this.noteNode) this.noteNode.textContent = text || '';
    }

    flash(node, classes, ms) {
      if (!node || !node.classList) return;
      const previous = this.flashes.get(node);
      if (previous) {
        clearTimeout(previous.timer);
        for (const name of previous.classes) node.classList.remove(name);
      }
      for (const name of classes) node.classList.add(name);
      const timer = setTimeout(() => {
        for (const name of classes) node.classList.remove(name);
        if (this.flashes.get(node) && this.flashes.get(node).timer === timer) this.flashes.delete(node);
      }, ms || REACTION_MS);
      this.flashes.set(node, { timer: timer, classes: classes });
    }

    // На широком экране 5 полочек по 10, на телефоне 10 полочек по 5 (место не меньше 44 px).
    columns() {
      const doc = this.doc;
      const view = doc && doc.defaultView;
      let width = view && typeof view.innerWidth === 'number' ? view.innerWidth : 0;
      if (!width && doc && doc.documentElement) width = doc.documentElement.clientWidth || 0;
      return width > 0 && width <= 560 ? 4 : 5;
    }

    // --- отрисовка ---

    render() {
      const profile = this.profile();
      if (!profile || !this.doc) return;
      if (this.drag && this.drag.moved) { this.dirty = true; return; }

      const layout = Model.hallLayout(profile.hall, profile.trophies);
      const nextHall = Model.hallObject(layout);
      if (!Model.hallSame(profile.hall, nextHall) && !this.syncing && this.store && typeof this.store.update === 'function') {
        this.syncing = true;
        try {
          this.store.update(Object.assign({}, profile, { hall: nextHall }));
        } finally {
          this.syncing = false;
        }
        return;   // profileChanged перерисует экран с новой раскладкой
      }

      this.dirty = false;
      this.draw(profile, layout);
    }

    draw(profile, layout) {
      if (this.progress) this.progress.textContent = profile.trophies.length + ' из 50';
      if (!this.board) return;
      const doc = this.doc;
      const cols = this.columns();
      this.cols = cols;
      if (this.board.style && typeof this.board.style.setProperty === 'function') {
        this.board.style.setProperty('--hall-cols', String(cols));
      }
      const fragment = doc.createDocumentFragment();
      for (let shelfIndex = 0; shelfIndex * cols < Model.HALL_SLOTS; shelfIndex++) {
        const shelf = doc.createElement('div');
        shelf.className = 'hall-shelf';
        for (let col = 0; col < cols; col++) {
          const index = shelfIndex * cols + col;
          if (index >= Model.HALL_SLOTS) break;
          shelf.append(this.cell(index, layout[index]));
        }
        fragment.append(shelf);
      }
      this.board.replaceChildren(fragment);
      this.revealLastTrophy(layout);
    }

    cell(index, bossId) {
      const doc = this.doc;
      const cell = doc.createElement('button');
      cell.type = 'button';
      cell.className = 'hall-slot';
      cell.dataset.index = String(index);
      const boss = bossId ? this.bosses.byId(Number(bossId)) : null;
      if (boss) {
        cell.classList.add('filled');
        cell.dataset.bossId = String(boss.id);
        cell.setAttribute('aria-label', 'Трофей: ' + boss.name);
        cell.innerHTML = '<img class="token" alt="" src="' + Model.escapeHtml(Model.prizeArtSrc ? Model.prizeArtSrc(boss) : Model.artSrc('boss-species-' + boss.speciesId)) + '">';
      } else {
        cell.setAttribute('aria-label', 'Пустое место');
      }
      return cell;
    }

    // Новый приз в пределах видимой области: прокрутить страницу к его месту.
    revealLastTrophy(layout) {
      const board = this.board;
      const profile = this.profile();
      if (!board || !profile || !profile.trophies.length || !board.clientWidth) return;
      const last = profile.trophies[profile.trophies.length - 1];
      const index = layout ? layout.indexOf(String(last)) : -1;
      if (index < 0) return;
      const key = profile.trophies.length + ':' + last + ':' + index;
      if (key === this.revealedKey) return;
      const cell = board.querySelector('.hall-slot[data-index="' + index + '"]');
      if (!cell || typeof cell.getBoundingClientRect !== 'function') return;
      const view = this.doc.defaultView;
      const box = cell.getBoundingClientRect();
      const viewH = view && typeof view.innerHeight === 'number' ? view.innerHeight : 0;
      this.revealedKey = key;
      if (view && viewH && typeof view.scrollBy === 'function' && (box.top < 0 || box.bottom > viewH)) {
        view.scrollBy(0, box.top - (viewH - box.height) / 2);
      }
    }

    // --- тап и клавиатура ---

    onBoardClick(event) {
      if (this.suppressClick) {
        this.suppressClick = false;
        event.preventDefault();
        return;
      }
      const cell = event.target && event.target.closest ? event.target.closest('.hall-slot[data-index]') : null;
      if (!cell || !this.board || !this.board.contains(cell)) return;
      this.onSlotTap(Number(cell.dataset.index), cell);
    }

    onSlotTap(index, cell) {
      const profile = this.profile();
      if (!profile) return;
      const layout = Model.hallLayout(profile.hall, profile.trophies);
      const bossId = layout[index];
      const boss = bossId ? this.bosses.byId(Number(bossId)) : null;
      if (!boss) {
        // Звук tap уже дал общий обработчик кликов по кнопкам (src/main.js): второй не нужен (D-2).
        this.note(EMPTY_SPOT_TEXT);
        return;
      }
      const key = String(boss.id);
      const count = this.trophyCounts.get(key) || 0;
      const kind = Model.nextReaction(Model.TROPHY_REACTIONS, count);
      this.trophyCounts.set(key, count + 1);
      this.flash(cell, ['is-lit', 'react-' + kind]);
      this.emit('trophyReaction', { slotId: boss.id, kind: kind });
      this.note(boss.name);
    }

    // --- перетаскивание призов указателем ---

    onPointerDown(event) {
      if (this.drag) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      const target = event.target && event.target.closest ? event.target : null;
      const cell = target ? target.closest('.hall-slot.filled[data-boss-id]') : null;
      if (!cell || !this.section || !this.section.contains(cell)) return;
      const bossId = cell.dataset.bossId || '';
      const boss = this.bosses.byId(Number(bossId));
      if (!boss) return;
      this.drag = {
        pointerId: event.pointerId,
        node: cell,
        boss: boss,
        bossId: bossId,
        startX: event.clientX,
        startY: event.clientY,
        moved: false,
        ghost: null,
        target: null,
        lastY: null,
        scroller: null
      };
      try { cell.setPointerCapture(event.pointerId); } catch (error) { /* указатель мог уже уйти */ }
    }

    onPointerMove(event) {
      const drag = this.drag;
      if (!drag || event.pointerId !== drag.pointerId) return;
      if (!drag.moved) {
        const dx = event.clientX - drag.startX;
        const dy = event.clientY - drag.startY;
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
        drag.moved = true;
        this.startDragging(drag);
      }
      drag.lastY = event.clientY;
      this.moveGhost(drag, event.clientX, event.clientY);
      this.setDropTarget(drag, this.targetAt(event.clientX, event.clientY));
    }

    onPointerUp(event) {
      const drag = this.drag;
      if (!drag || event.pointerId !== drag.pointerId) return;
      if (!drag.moved) {
        // Короткий тап обработает click; захват указателя снимаем, иначе следующий клик
        // продолжит старый «драг» и уведёт приз.
        this.stopDragging(drag, false);
        return;
      }
      const target = this.targetAt(event.clientX, event.clientY);
      this.suppressClick = true;
      setTimeout(() => { this.suppressClick = false; }, 0);
      const bossId = drag.bossId;
      this.stopDragging(drag, false);
      if (target) this.placeHall(bossId, target.index);
    }

    onPointerCancel(event) {
      const drag = this.drag;
      if (!drag || event.pointerId !== drag.pointerId) return;
      this.stopDragging(drag);
    }

    startDragging(drag) {
      drag.node.classList.add('is-source');
      const ghost = this.doc.createElement('div');
      ghost.className = 'base-drag-ghost';
      ghost.setAttribute('aria-hidden', 'true');
      ghost.innerHTML = '<img class="token" alt="" src="' + Model.escapeHtml(Model.prizeArtSrc ? Model.prizeArtSrc(drag.boss) : Model.artSrc('boss-species-' + drag.boss.speciesId)) + '">';
      (this.doc.body || this.section).append(ghost);
      drag.ghost = ghost;
      drag.lastY = null;
      drag.scroller = setInterval(() => this.autoScroll(drag), 60);
    }

    // Доска выше окна (телефон): палец у края прокручивает страницу.
    autoScroll(drag) {
      if (!drag || !drag.moved || drag.lastY == null) return;
      const view = this.doc && this.doc.defaultView;
      if (!view || typeof view.scrollBy !== 'function' || typeof view.innerHeight !== 'number') return;
      const edge = 56;
      if (drag.lastY > view.innerHeight - edge) view.scrollBy(0, 12);
      else if (drag.lastY < edge) view.scrollBy(0, -12);
    }

    moveGhost(drag, x, y) {
      if (drag.ghost) drag.ghost.style.transform = 'translate(' + x + 'px,' + y + 'px)';
    }

    targetAt(x, y) {
      if (typeof this.doc.elementFromPoint !== 'function') return null;
      const under = this.doc.elementFromPoint(x, y);
      if (!under || !under.closest) return null;
      const cell = under.closest('.hall-slot[data-index]');
      if (!cell || !this.board || !this.board.contains(cell)) return null;
      return { index: Number(cell.dataset.index), node: cell };
    }

    setDropTarget(drag, target) {
      const previous = drag.target;
      if (previous && previous.node) previous.node.classList.remove('is-drop');
      drag.target = target;
      if (target && target.node) target.node.classList.add('is-drop');
    }

    stopDragging(drag, draw) {
      if (!drag) return;
      if (drag.scroller) { clearInterval(drag.scroller); drag.scroller = null; }
      this.setDropTarget(drag, null);
      drag.node.classList.remove('is-source');
      if (drag.ghost && drag.ghost.parentNode) drag.ghost.parentNode.removeChild(drag.ghost);
      try { drag.node.releasePointerCapture(drag.pointerId); } catch (error) { /* указатель уже отпущен */ }
      if (this.drag === drag) this.drag = null;
      if (draw !== false) this.render();
    }

    // Перенос или обмен; раскладка пишется в profile.hall через store.update.
    placeHall(bossId, index) {
      const profile = this.profile();
      if (!profile) return { ok: false, reason: 'Нет профиля.' };
      const layout = Model.hallLayout(profile.hall, profile.trophies);
      const before = Model.hallObject(layout);
      const result = Model.hallPlaceAt(before, bossId, index);
      if (!result.ok) return { ok: false, reason: result.reason };
      if (Model.hallSame(before, result.hall)) return { ok: true, reason: '' };
      this.store.update(Object.assign({}, profile, { hall: result.hall }));
      return { ok: true, reason: '' };
    }
  }

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.Hall = Hall;
  if (typeof module !== 'undefined') module.exports = { Hall: Hall };
})(globalThis);
