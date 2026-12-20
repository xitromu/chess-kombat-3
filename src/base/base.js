(function(root) {
  'use strict';
  // Комната Базы — работа 2C-1 (docs/briefs/2c.md, docs/ARCH-2.md §9).
  // Деньги — только через store.buy; профиль — только через store.update.
  // Значок позиции выводит Model.artHtml(item): в DOM нет ни одного из четырёх новых эмодзи.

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
  const THANKS_MS = 10000;    // сколько ждём, что купленный декор поставят в комнату
  const EMPTY_SPOT_TEXT = 'Победи этого босса.';
  const COIN_ICON = '<svg class="coin" aria-hidden="true"><use href="#i-coin"/></svg>';

  class Base {
    constructor(options) {
      const opts = options || {};
      this.store = opts.store || null;
      this.events = opts.events || null;
      this.audio = opts.audio || null;
      this.doc = opts.doc || root.document || null;
      this.icon = typeof opts.icon === 'function' ? opts.icon : Model.icon;
      // fight(boss) — куда ведёт «В бой!»: boss === null, если взяты все 50 слотов.
      this.fight = typeof opts.fight === 'function' ? opts.fight : null;
      this.now = typeof opts.now === 'function' ? opts.now : function() { return new Date(); };
      this.shop = opts.shop || dependency('Shop', '../../shop.js');
      this.bosses = opts.bosses || dependency('Bosses', '../../bosses.js');

      this.selectedFood = null;   // выбранная еда: тап по герою её скормит
      this.thanks = null;         // { id, at } — купленный декор, который сейчас поставят в комнату
      this.drag = null;
      this.dirty = false;         // во время перетаскивания перерисовку откладываем
      this.heroCounts = new Map();
      this.trophyCounts = new Map();
      this.spotItems = new Map();
      this.flashes = new Map();
      this.revealedKey = '';
      this.spotNodes = [];
      this.heroCards = new Map();
      this.food = null;

      this.bind();
      // Живой корм (2I): движение и узлы в комнате, правила — в model.js.
      const LiveFood = dependency('LiveFood', './food.js');
      this.food = new LiveFood({ base: this, store: this.store, events: this.events, audio: this.audio, doc: this.doc, icon: this.icon });
      this.render();
    }

    // --- разметка и слушатели ---

    bind() {
      const doc = this.doc;
      if (!doc || typeof doc.getElementById !== 'function') return;
      const byId = id => doc.getElementById(id);

      this.section = doc.querySelector('[data-screen="base"]');
      this.shelf = byId('shelf-strip');
      this.trophyCount = byId('trophy-count');
      this.room = byId('room');
      this.heroesBox = byId('heroes');
      this.roomFriends = byId('room-friends');
      this.roomTitle = byId('room-title');
      this.roomThemeName = byId('room-theme-name');
      this.roomChange = byId('room-change');
      this.roomOptions = byId('room-options');
      this.foodBox = byId('food-items');
      this.foodEmpty = byId('food-empty');
      this.decorBox = byId('decor-items');
      this.decorTray = byId('decor-tray');
      this.dream = byId('dream');
      this.dreamArt = byId('dream-art');
      this.dreamName = byId('dream-name');
      this.dreamBar = byId('dream-bar');
      this.dreamProgress = byId('dream-progress');
      this.dreamText = byId('dream-text');
      this.noteNode = byId('base-note');
      this.fightButton = byId('btn-fight');
      this.dialog = byId('dream-dialog');
      this.dialogOptions = byId('dream-options');
      this.dialogNote = byId('dream-dialog-note');
      this.dialogClose = byId('dream-close');

      this.spotNodes = Array.from(doc.querySelectorAll('#room .spot[data-spot]'))
        .sort((a, b) => Number(a.dataset.spot) - Number(b.dataset.spot));
      for (const card of doc.querySelectorAll('#heroes .hero[data-hero-card]')) {
        this.heroCards.set(Number(card.dataset.heroCard), card);
      }

      if (this.shelf) this.shelf.addEventListener('click', event => this.onShelfClick(event));
      if (this.heroesBox) this.heroesBox.addEventListener('click', event => this.onHeroesClick(event));
      this.bindRooms();
      if (this.foodBox) this.foodBox.addEventListener('click', event => this.onFoodClick(event));
      if (this.dream) {
        this.dream.addEventListener('click', () => this.openPicker());
        this.dream.addEventListener('keydown', event => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          this.openPicker();
        });
      }
      if (this.fightButton) this.fightButton.addEventListener('click', () => this.onFight());
      if (this.dialogOptions) this.dialogOptions.addEventListener('click', event => this.onDialogClick(event));
      if (this.dialogClose) this.dialogClose.addEventListener('click', () => this.closeDialog(this.dialog));
      if (this.dialog) {
        this.dialog.addEventListener('click', event => {
          if (event.target === this.dialog) this.closeDialog(this.dialog);
        });
      }
      if (this.section) {
        // Клавиатура (проверка 2H/2I, D-1): у точки с вещью и чипа лотка нет click-обработчика,
        // а делегированный Enter/Пробел зовёт click(). Реагируем только на такие «клавиатурные» клики.
        this.section.addEventListener('click', event => {
          if (!event || event.detail !== 0) return;
          const node = event.target && event.target.closest ? event.target.closest('.spot.filled, .decor-item') : null;
          if (node && this.section.contains(node)) this.tapItem({ node: node });
        });
        this.section.addEventListener('pointerdown', event => this.onPointerDown(event));
        this.section.addEventListener('pointermove', event => this.onPointerMove(event));
        this.section.addEventListener('pointerup', event => this.onPointerUp(event));
        this.section.addEventListener('pointercancel', event => this.onPointerCancel(event));
      }
      // Страховка на случай, если захват указателя не сработал: событие вне экрана дойдёт до документа.
      if (typeof doc.addEventListener === 'function') {
        const outside = handler => event => {
          if (this.section && event.target && this.section.contains(event.target)) return;
          handler.call(this, event);
        };
        doc.addEventListener('pointermove', outside(this.onPointerMove));
        doc.addEventListener('pointerup', outside(this.onPointerUp));
        doc.addEventListener('pointercancel', outside(this.onPointerCancel));
      }
      if (this.events) {
        // Событие purchase публикует Store.buy; здесь — только сброс мечты и «спасибо» за декор.
        this.events.on('purchase', info => this.onPurchase(info));
        this.events.on('screenChanged', info => {
          if (!info) return;
          if (info.name !== 'base') {
            // Уход с Базы: живой корм возвращается в лоток без списания.
            if (this.food) this.food.returnAll();
            return;
          }
          this.render();
          this.revealLastTrophy();
        });
      }
    }

    bindRooms() {
      if (this.roomFriends) {
        for (const [heroId, card] of this.heroCards) {
          const name = card.querySelector('.token').alt;
          const button = this.doc.createElement('button');
          button.type = 'button';
          button.className = 'room-friend';
          button.dataset.roomHero = String(heroId);
          button.setAttribute('aria-label', 'В гости: ' + name);
          button.setAttribute('aria-controls', 'room');
          button.innerHTML = '<img src="' + Model.artSrc('hero-' + heroId) + '" alt=""><span>' + Model.escapeHtml(name.split(' ')[0]) + '</span>';
          this.roomFriends.append(button);
        }
        this.roomFriends.addEventListener('click', event => {
          const button = event.target.closest('[data-room-hero]');
          if (button) this.selectRoom(Number(button.dataset.roomHero));
        });
      }
      if (this.roomOptions) {
        for (const theme of Model.ROOM_THEMES) {
          const button = this.doc.createElement('button');
          button.type = 'button';
          button.className = 'room-option';
          button.dataset.roomTheme = theme.id;
          button.setAttribute('aria-controls', 'room');
          button.innerHTML = '<span class="room-preview" data-theme="' + theme.id + '" aria-hidden="true"><i></i></span><span>' + Model.escapeHtml(theme.name) + '</span><small class="room-native"></small>';
          this.roomOptions.append(button);
        }
        this.roomOptions.addEventListener('click', event => {
          const button = event.target.closest('[data-room-theme]');
          if (button) this.selectRoom(Model.roomHero(this.profile()), button.dataset.roomTheme);
        });
      }
      if (this.roomChange) this.roomChange.addEventListener('click', () => {
        this.roomOptions.hidden = !this.roomOptions.hidden;
        this.roomChange.setAttribute('aria-expanded', String(!this.roomOptions.hidden));
      });
    }

    selectRoom(heroId, theme) {
      const profile = this.profile();
      if (this.drag) { this.note('Сначала отпусти вещь.'); return; }
      const result = Model.changeRoom(profile, heroId, theme);
      if (!result.ok) { this.note(result.reason); return; }
      if (Model.roomHero(profile) === heroId && Model.roomOf(profile).theme === Model.roomOf(result.profile).theme) return;
      if (this.food) this.food.returnAll();
      this.selectedFood = null;
      this.thanks = null;
      this.store.update(result.profile);
      this.render();
      this.note(theme === undefined ? 'Друзья пришли в гости.' : 'Комната выбрана.');
    }

    renderRoom(profile) {
      const heroId = Model.roomHero(profile);
      const room = Model.roomOf(profile);
      const theme = Model.ROOM_THEMES.find(item => item.id === room.theme);
      const card = this.heroCards.get(heroId);
      const name = card ? card.querySelector('.token').alt : '';
      if (this.room) this.room.dataset.theme = theme.id;
      if (this.roomTitle) this.roomTitle.textContent = 'В гостях: ' + name;
      if (this.roomThemeName) this.roomThemeName.textContent = theme.name;
      if (this.roomFriends) for (const button of this.roomFriends.children) {
        button.setAttribute('aria-pressed', String(Number(button.dataset.roomHero) === heroId));
      }
      if (this.roomOptions) for (const button of this.roomOptions.children) {
        button.setAttribute('aria-pressed', String(button.dataset.roomTheme === theme.id));
        button.querySelector('.room-native').textContent = button.dataset.roomTheme === Model.ROOM_THEMES[heroId - 1].id ? 'Родная' : 'Бесплатно';
      }
      for (const [id, hero] of this.heroCards) hero.classList.toggle('is-host', id === heroId);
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

    openDialog(dialog) {
      if (!dialog) return;
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    }

    closeDialog(dialog) {
      if (!dialog) return;
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }

    // --- API для 2T ---

    // Точки комнаты в порядке индекса (те же узлы, что в разметке).
    spots() {
      return this.spotNodes.slice();
    }

    // Поставить уже купленный декор на точку index (точка занята — обмен). index === null — снять в лоток.
    placeItem(itemId, index) {
      const profile = this.profile();
      if (!profile) return { ok: false, reason: 'Нет профиля.' };
      const item = this.shop.byId(itemId);
      if (!item || item.cat !== 'decor') return { ok: false, reason: 'Это не вещь.' };
      if (Model.ownedCount(profile.owned, itemId) <= 0) return { ok: false, reason: 'Ещё не куплено.' };

      const toTray = index === null || index === undefined;
      const placed = Model.roomPlaced(profile);
      const result = toTray ? Model.toTray(placed, itemId) : Model.placeAt(placed, itemId, index);
      if (!result.ok) return { ok: false, reason: result.reason };

      const before = Model.spotMap(placed).join('|');
      const after = Model.spotMap(result.placed).join('|');
      if (before !== after) this.store.update(Model.withRoomPlaced(profile, result.placed));
      // Предмет на точке — «теперь в комнате», предмет в лотке — «ждёт в лотке» (в том числе если он уже стоял на этой точке).
      this.thank(item, !toTray);
      return { ok: true, reason: '' };
    }

    // --- отрисовка ---

    render() {
      const profile = this.profile();
      if (!profile || !this.doc) return;
      if (this.drag && this.drag.moved) { this.dirty = true; return; }
      this.dirty = false;
      this.renderShelf(profile);
      this.renderRoom(profile);
      this.renderSpots(profile);
      this.renderTrays(profile);
      this.renderHeroes(profile);
      this.renderDream(profile);
    }

    renderShelf(profile) {
      if (!this.shelf) return;
      const doc = this.doc;
      const won = new Set(profile.trophies);
      // Превью показывает призы в порядке доски славы (первые места), затем непобеждённых боссов.
      const layout = Model.hallLayout(profile.hall, profile.trophies);
      const ordered = [];
      const seen = new Set();
      for (const key of layout) {
        if (!key) continue;
        const boss = this.bosses.byId(Number(key));
        if (!boss || !won.has(boss.id) || seen.has(boss.id)) continue;
        seen.add(boss.id);
        ordered.push(boss);
      }
      for (const boss of this.bosses.slots) {
        if (seen.has(boss.id)) continue;
        ordered.push(boss);
      }
      const fragment = doc.createDocumentFragment();
      for (const boss of ordered) {
        const pedestal = doc.createElement('div');
        const has = won.has(boss.id);
        pedestal.className = 'pedestal' + (has ? ' won' : '');
        pedestal.dataset.slot = String(boss.id);
        pedestal.setAttribute('role', 'button');
        pedestal.setAttribute('tabindex', '0');
        pedestal.setAttribute('aria-label', (has ? 'Трофей: ' : 'Пустое место: ') + boss.name);
        // Игрушка-босс — спрайт вида босса (работа 3B-2): в цвете вида и с тёмным контуром.
        if (has) pedestal.innerHTML = '<img class="token" alt="" src="' + Model.escapeHtml(Model.prizeArtSrc ? Model.prizeArtSrc(boss) : Model.artSrc('boss-species-' + boss.speciesId)) + '">';
        fragment.append(pedestal);
      }
      this.shelf.replaceChildren(fragment);
      if (this.trophyCount) this.trophyCount.textContent = profile.trophies.length + ' из 50';
      this.revealLastTrophy();
    }

    // Последний полученный трофей виден сразу; при этом экран может быть скрыт — тогда раскроем при показе.
    revealLastTrophy() {
      const strip = this.shelf;
      const profile = this.profile();
      if (!strip || !profile || !profile.trophies.length) return;
      const last = profile.trophies[profile.trophies.length - 1];
      const layout = Model.hallLayout(profile.hall, profile.trophies);
      const seat = layout.indexOf(String(last));
      const key = profile.trophies.length + ':' + last + ':' + seat;
      if (key === this.revealedKey || !strip.clientWidth) return;
      const node = strip.querySelector('.pedestal[data-slot="' + last + '"]');
      if (!node || typeof node.getBoundingClientRect !== 'function') return;
      const stripBox = strip.getBoundingClientRect();
      const nodeBox = node.getBoundingClientRect();
      this.revealedKey = key;
      strip.scrollLeft = Math.max(0, strip.scrollLeft + nodeBox.left - stripBox.left - (stripBox.width - nodeBox.width) / 2);
    }

    renderSpots(profile) {
      const map = Model.spotMap(Model.roomPlaced(profile));
      for (const spot of this.spotNodes) {
        const index = Number(spot.dataset.spot);
        const itemId = map[index];
        const item = itemId ? this.shop.byId(itemId) : null;
        const shown = this.spotItems.get(spot) || '';
        if (item) {
          if (shown !== item.id) {
            spot.innerHTML = '<span class="spot-art">' + Model.artHtml(item, this.icon) + '</span>';
            spot.dataset.itemId = item.id;
            this.spotItems.set(spot, item.id);
          }
          spot.classList.add('filled');
          spot.setAttribute('aria-label', 'Вещь: ' + item.name);
        } else {
          if (shown) {
            spot.innerHTML = this.icon('i-plus');
            delete spot.dataset.itemId;
            this.spotItems.set(spot, '');
          }
          spot.classList.remove('filled');
          spot.setAttribute('aria-label', 'Место для вещи ' + (index + 1));
        }
      }
    }

    renderTrays(profile) {
      const doc = this.doc;
      if (this.foodBox) {
        const food = Model.foodItems(this.shop.items, profile.owned);
        if (this.selectedFood && !food.some(entry => entry.item.id === this.selectedFood)) this.selectedFood = null;
        const fragment = doc.createDocumentFragment();
        for (const entry of food) {
          const chip = doc.createElement('div');
          chip.className = 'tray-item food';
          chip.dataset.foodId = entry.item.id;
          chip.setAttribute('role', 'button');
          chip.setAttribute('tabindex', '0');
          chip.setAttribute('aria-pressed', this.selectedFood === entry.item.id ? 'true' : 'false');
          chip.setAttribute('aria-label', entry.item.name + ', ' + entry.count + ' шт.');
          chip.innerHTML = Model.artHtml(entry.item, this.icon) + '<span class="count">' + entry.count + '</span>';
          fragment.append(chip);
        }
        this.foodBox.replaceChildren(fragment);
        this.foodBox.hidden = food.length === 0;
        if (this.foodEmpty) this.foodEmpty.hidden = food.length > 0;
      }
      if (this.decorBox) {
        const tray = Model.trayItems(this.shop.items, profile.owned, Model.roomPlaced(profile));
        const fragment = doc.createDocumentFragment();
        for (const item of tray) {
          const chip = doc.createElement('div');
          chip.className = 'tray-item decor-item';
          chip.dataset.decorId = item.id;
          chip.setAttribute('role', 'button');
          chip.setAttribute('tabindex', '0');
          chip.setAttribute('aria-label', item.name);
          chip.innerHTML = Model.artHtml(item, this.icon);
          fragment.append(chip);
        }
        this.decorBox.replaceChildren(fragment);
        if (this.decorTray) this.decorTray.hidden = tray.length === 0 && !this.drag;
      }
    }

    renderHeroes(profile) {
      const day = Model.today(this.now());
      for (const [heroId, card] of this.heroCards) {
        const active = heroId === profile.heroId;
        card.classList.toggle('is-active', active);
        const button = card.querySelector('.hero-fight');
        if (button) button.setAttribute('aria-pressed', active ? 'true' : 'false');
        const badge = card.querySelector('.fed');
        if (badge) badge.hidden = !Model.isFed(profile, heroId, day);
        this.renderWorn(card, profile, heroId);
      }
    }

    // Надетые вещи в комнате: спина — под героем, голова/шея/глаза — поверх, с посадкой по фигуре.
    renderWorn(card, profile, heroId) {
      const box = card.querySelector('.hero-token');
      if (!box) return;
      let backLayer = box.querySelector('.worn-layer-back');
      let frontLayer = box.querySelector('.worn-layer-front');
      if (!backLayer) {
        backLayer = this.doc.createElement('div');
        backLayer.className = 'worn-layer worn-layer-back';
        backLayer.setAttribute('aria-hidden', 'true');
        box.append(backLayer);
      }
      if (!frontLayer) {
        frontLayer = this.doc.createElement('div');
        frontLayer.className = 'worn-layer worn-layer-front';
        frontLayer.setAttribute('aria-hidden', 'true');
        box.append(frontLayer);
      }
      const outfit = Model.getOutfit(profile, heroId);
      let back = '';
      let front = '';
      for (const slot of Model.OUTFIT_SLOTS) {
        const item = outfit[slot] ? this.shop.byId(outfit[slot]) : null;
        if (!item) continue;
        const fit = Model.wornFit(heroId, item);
        const html = '<span class="worn worn-' + slot + '" data-item="' + Model.escapeHtml(item.id) +
          '" style="left:' + fit.x + '%;top:' + fit.y + '%;width:' + fit.w + '%">' + Model.artHtml(item, this.icon) + '</span>';
        if (fit.layer === 'back') back += html; else front += html;
      }
      if (backLayer.innerHTML !== back) backLayer.innerHTML = back;
      if (frontLayer.innerHTML !== front) frontLayer.innerHTML = front;
    }

    renderDream(profile) {
      const item = profile.dream ? this.shop.byId(profile.dream) : null;
      const info = Model.dreamInfo(profile, item);
      if (this.dreamArt) this.dreamArt.innerHTML = item ? Model.artHtml(item, this.icon) : this.icon('i-heart');
      if (this.dreamName) this.dreamName.textContent = item ? 'Мечта: ' + item.name : 'Мечта';
      if (this.dreamBar) this.dreamBar.style.width = info.percent + '%';
      if (this.dreamProgress) this.dreamProgress.setAttribute('aria-valuenow', String(info.percent));
      if (this.dreamText) this.dreamText.textContent = info.text;
      if (this.dream) this.dream.setAttribute('aria-label', 'Копилка-мечта. ' + (item ? item.name + '. ' : '') + info.text);
    }

    // --- покупки: сброс мечты и «спасибо» за декор ---

    onPurchase(info) {
      const itemId = info && typeof info.itemId === 'string' ? info.itemId : '';
      const item = this.shop.byId(itemId);
      if (!item) return;
      if (item.cat === 'decor') this.thanks = { id: item.id, at: Date.now() };
      const after = Model.afterPurchase(this.profile(), itemId);
      if (!after.cleared) return;
      this.store.update(after.profile);
      this.emit('dreamChanged', { itemId: null });
    }

    // «Спасибо!» — один раз и только для только что купленного декора, который встал в комнату.
    thank(item, placed) {
      const pending = this.thanks;
      if (!pending || pending.id !== item.id || Date.now() - pending.at > THANKS_MS) return;
      this.thanks = null;
      this.note(placed ? 'Теперь в комнате!' : 'Вещь — в лотке.');
    }

    // --- полка, герои, еда ---

    onShelfClick(event) {
      const node = event.target && event.target.closest ? event.target.closest('.pedestal[data-slot]') : null;
      if (!node || !this.shelf || !this.shelf.contains(node)) return;
      this.onTrophyTap(Number(node.dataset.slot), node);
    }

    onTrophyTap(slotId, node) {
      const boss = this.bosses.byId(slotId);
      if (!boss) return;
      if (this.profile().trophies.indexOf(slotId) < 0) {
        this.play('tap');
        this.note(EMPTY_SPOT_TEXT);
        return;
      }
      const count = this.trophyCounts.get(slotId) || 0;
      const kind = Model.nextReaction(Model.TROPHY_REACTIONS, count);
      this.trophyCounts.set(slotId, count + 1);
      this.play('tap');
      this.flash(node, ['is-lit', 'react-' + kind]);
      this.emit('trophyReaction', { slotId: slotId, kind: kind });
      this.note(boss.name);
    }

    onHeroesClick(event) {
      const target = event.target && event.target.closest ? event.target : null;
      if (!target) return;
      const button = target.closest('.hero-fight[data-fight-hero]');
      if (button) {
        this.onHeroFight(Number(button.dataset.fightHero));
        return;
      }
      const card = target.closest('.hero[data-hero-card]');
      if (card) this.onHeroTap(Number(card.dataset.heroCard), card);
    }

    onHeroTap(heroId, card) {
      if (!this.heroCards.has(heroId)) return;
      if (this.selectedFood) { this.feed(heroId); return; }
      const count = this.heroCounts.get(heroId) || 0;
      const kind = Model.nextReaction(Model.HERO_REACTIONS, count);
      this.heroCounts.set(heroId, count + 1);
      this.play('tap');
      this.flash(card, ['react-' + kind]);
      this.flash(card.querySelector('.hero-token'), ['is-lit']);
      this.emit('heroReaction', { heroId: heroId, kind: kind });
    }

    // Кнопка «в бой» у героя: меняет profile.heroId. Звук кнопки даёт общий обработчик main.js.
    onHeroFight(heroId) {
      const profile = this.profile();
      if (!this.heroCards.has(heroId) || !profile) return;
      this.emit('heroChosen', { heroId: heroId });
      if (profile.heroId !== heroId || Model.roomHero(profile) !== heroId) {
        this.store.update(Object.assign({}, profile, { heroId: heroId, roomHeroId: heroId }));
        this.note('Идёт в бой.');
      } else {
        this.note('Уже в бою.');
      }
    }

    onFoodClick(event) {
      const chip = event.target && event.target.closest ? event.target.closest('.tray-item[data-food-id]') : null;
      if (!chip) return;
      if (this.food && typeof this.food.ignoreClick === 'function' && this.food.ignoreClick()) return;
      this.onFoodTap(chip.dataset.foodId);
    }

    // Тап по чипу еды: живой корм закидывается в центр комнаты; чип выбран для старого способа
    // «тап по еде, затем по герою» — тогда корм полетит к выбранному герою.
    onFoodTap(foodId) {
      const item = this.shop.byId(foodId);
      if (!item) return;
      const profile = this.profile();
      if (!profile || Model.ownedCount(profile.owned, foodId) <= 0) return;
      // Расширенное блюдо запускает свою механику на всех голодных героев, выбирать героя не нужно.
      if (Model.foodKind(item) !== 'base') {
        this.selectedFood = null;
        this.play('tap');
        this.note('');
        if (this.food) this.food.throwToCenter(foodId);
        this.render();
        return;
      }
      this.selectedFood = foodId;
      this.play('tap');
      this.note('Тапни по герою.');
      if (this.food) this.food.throwToCenter(foodId);
      this.render();
    }

    // Тап по еде, затем тап по герою (старый способ): живой корм летит к этому герою
    // и его съедают (или возвращается в лоток, если герой уже сыт сегодня).
    feed(heroId) {
      const profile = this.profile();
      if (!profile) return { ok: false, reason: 'Нет профиля.' };
      const foodId = this.selectedFood;
      if (!foodId || !this.food) {
        this.note('Такой еды нет.');
        this.play('blocked');
        return { ok: false, code: 'no-food', reason: 'Такой еды нет.' };
      }
      const result = this.food.giveToHero(foodId, heroId);
      if (result && (result.ok || result.code === 'no-food')) this.selectedFood = null;
      this.render();
      return result;
    }

    // --- копилка-мечта ---

    openPicker() {
      if (!this.dialogOptions) return;
      const profile = this.profile();
      const dreamItem = profile && profile.dream ? this.shop.byId(profile.dream) : null;
      const dreamInfo = Model.dreamInfo(profile, dreamItem);
      if (dreamItem && dreamInfo.enough) {
        this.play('tap');
        this.note('');
        this.emit('openShop', { itemId: dreamItem.id });
        return;
      }
      const doc = this.doc;
      const candidates = Model.dreamCandidates(this.shop.items, profile.owned, profile.heroId);
      const fragment = doc.createDocumentFragment();
      for (const item of candidates) {
        const option = doc.createElement('button');
        option.type = 'button';
        option.className = 'dream-option';
        option.dataset.dreamId = item.id;
        option.setAttribute('aria-pressed', profile.dream === item.id ? 'true' : 'false');
        option.innerHTML = '<span class="art">' + Model.artHtml(item, this.icon) + '</span>' +
          '<span class="name">' + Model.escapeHtml(item.name) + '</span>' +
          '<span class="price">' + COIN_ICON + item.price + '</span>';
        fragment.append(option);
      }
      this.dialogOptions.replaceChildren(fragment);
      if (this.dialogNote) this.dialogNote.textContent = candidates.length ? '' : 'Всё куплено.';
      this.play('tap');
      this.openDialog(this.dialog);
    }

    onDialogClick(event) {
      const option = event.target && event.target.closest ? event.target.closest('.dream-option[data-dream-id]') : null;
      if (!option) return;
      const item = this.shop.byId(option.dataset.dreamId);
      if (!item) return;
      const profile = this.profile();
      if (profile.dream !== item.id) {
        this.store.update(Object.assign({}, profile, { dream: item.id }));
        this.emit('dreamChanged', { itemId: item.id });
      }
      this.closeDialog(this.dialog);
      this.note(Model.dreamText(this.profile(), item));
    }

    // --- «В бой!» ---

    onFight() {
      const profile = this.profile();
      if (profile) this.emit('heroChosen', { heroId: profile.heroId });
      const boss = this.bosses.recommended(profile.trophies);
      if (this.fight) { this.fight(boss); return; }
      this.emit('fightRequested', { boss: boss });
    }

    // --- перетаскивание указателем: из лотка на точку, с точки на точку, с точки в лоток ---

    onPointerDown(event) {
      if (this.drag) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      const target = event.target && event.target.closest ? event.target : null;
      if (!target) return;
      const node = target.closest('.spot.filled, .decor-item');
      if (!node || !this.section || !this.section.contains(node)) return;
      const itemId = node.dataset.itemId || node.dataset.decorId || '';
      const item = this.shop.byId(itemId);
      if (!item) return;
      this.drag = {
        pointerId: event.pointerId,
        node: node,
        item: item,
        itemId: itemId,
        startX: event.clientX,
        startY: event.clientY,
        moved: false,
        ghost: null,
        target: null
      };
      try { node.setPointerCapture(event.pointerId); } catch (error) { /* указатель мог уже уйти */ }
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
      const target = drag.moved ? this.targetAt(event.clientX, event.clientY) : null;
      const moved = drag.moved;
      this.stopDragging(drag);
      if (!moved) {
        this.tapItem(drag);
        return;
      }
      if (!target) return;   // мимо точек и лотка — предмет остаётся там, где стоял
      if (target.type === 'spot') this.placeItem(drag.itemId, target.index);
      else this.placeItem(drag.itemId, null);
    }

    onPointerCancel(event) {
      const drag = this.drag;
      if (!drag || event.pointerId !== drag.pointerId) return;
      this.stopDragging(drag);
    }

    startDragging(drag) {
      drag.node.classList.add('is-source');
      if (this.decorTray) this.decorTray.hidden = false;   // лоток — место, куда можно снять вещь
      const ghost = this.doc.createElement('div');
      ghost.className = 'base-drag-ghost';
      ghost.setAttribute('aria-hidden', 'true');
      ghost.innerHTML = Model.artHtml(drag.item, this.icon);
      (this.doc.body || this.section).append(ghost);
      drag.ghost = ghost;
      drag.lastY = null;
      drag.scroller = setInterval(() => this.autoScroll(drag), 60);
    }

    // Палец у нижнего или верхнего края окна прокручивает страницу: на телефоне лоток лежит ниже сгиба,
    // и без прокрутки вещь с точки нельзя снять.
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

    // Что под указателем: точка комнаты или лоток нерасставленного.
    targetAt(x, y) {
      if (typeof this.doc.elementFromPoint !== 'function') return null;
      const under = this.doc.elementFromPoint(x, y);
      if (!under || !under.closest) return null;
      const spot = under.closest('#room .spot[data-spot]');
      if (spot) return { type: 'spot', index: Number(spot.dataset.spot), node: spot };
      const tray = under.closest('#decor-tray');
      if (tray) return { type: 'tray', node: tray };
      return null;
    }

    setDropTarget(drag, target) {
      const previous = drag.target;
      if (previous && previous.node) previous.node.classList.remove('is-drop');
      drag.target = target;
      if (target && target.node) target.node.classList.add('is-drop');
    }

    stopDragging(drag) {
      if (drag.scroller) { clearInterval(drag.scroller); drag.scroller = null; }
      this.setDropTarget(drag, null);
      drag.node.classList.remove('is-source');
      if (drag.ghost && drag.ghost.parentNode) drag.ghost.parentNode.removeChild(drag.ghost);
      try { drag.node.releasePointerCapture(drag.pointerId); } catch (error) { /* указатель уже отпущен */ }
      this.drag = null;
      this.render();
    }

    // Тап по предмету без перетаскивания: короткая реакция и звук.
    tapItem(drag) {
      this.play('tap');
      if (drag.node.classList.contains('spot')) this.flash(drag.node, ['is-lit', 'react']);
      else this.flash(drag.node, ['is-lit']);
    }
  }

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.Base = Base;
  if (typeof module !== 'undefined') module.exports = { Base: Base };
})(globalThis);
