(function(root) {
  'use strict';
  // Гардероб — работа 2C-2 (docs/briefs/2c.md, docs/ARCH-2.md §9).
  // Деньги — только через store.buy; профиль — только через store.update.
  // Выбор героя, слота и примерка — локальные: в профиль не пишутся.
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
  const COIN_ICON = '<svg class="coin" aria-hidden="true"><use href="#i-coin"/></svg>';

  class Wardrobe {
    constructor(options) {
      const opts = options || {};
      this.store = opts.store || null;
      this.events = opts.events || null;
      this.audio = opts.audio || null;
      this.doc = opts.doc || root.document || null;
      this.icon = typeof opts.icon === 'function' ? opts.icon : Model.icon;
      this.confirm = typeof opts.confirm === 'function' ? opts.confirm : null;
      this.shop = opts.shop || dependency('Shop', '../../shop.js');
      this.heroes = Array.isArray(opts.heroes) && opts.heroes.length
        ? opts.heroes
        : [{ id: 1, name: 'Герой', color: '#ffb238' }];

      this.picked = null;     // выбранный герой; пока не выбрали — profile.heroId
      this.slot = 'head';     // выбранный слот наряда
      this.tryItem = null;    // примеряемая вещь (ID позиции) или null
      this.tryColor = null;   // примеряемый цвет (ID позиции) или null

      this.bind();
      this.render();
    }

    // --- разметка и слушатели ---

    bind() {
      const doc = this.doc;
      if (!doc || typeof doc.getElementById !== 'function') return;
      const byId = id => doc.getElementById(id);

      this.token = byId('wardrobe-hero');
      this.wornBack = byId('wardrobe-worn-back');
      this.worn = byId('wardrobe-worn');
      this.picker = byId('wardrobe-heroes');
      this.slotsBox = byId('wardrobe-slots');
      this.swatches = byId('wardrobe-swatches');
      this.victoryBox = byId('wardrobe-victory');
      this.itemsBox = byId('wardrobe-items');
      this.noteNode = byId('wardrobe-note');

      if (this.picker) this.picker.addEventListener('click', event => this.onPickerClick(event));
      if (this.slotsBox) this.slotsBox.addEventListener('click', event => this.onSlotClick(event));
      if (this.swatches) this.swatches.addEventListener('click', event => this.onSwatchClick(event));
      if (this.victoryBox) this.victoryBox.addEventListener('click', event => this.onVictoryClick(event));
      if (this.itemsBox) this.itemsBox.addEventListener('click', event => this.onItemsClick(event));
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

    // Пока героя не выбрали руками, показываем того, кто идёт в бой.
    heroId() {
      const profile = this.profile();
      return this.picked || Model.roomHero(profile);
    }

    hero(heroId) {
      return this.heroes.find(hero => Number(hero.id) === Number(heroId)) || this.heroes[0];
    }

    // Примерка сбрасывается, когда примерять больше нечего: вещь куплена, слот сменился, герой сменился.
    cleanTry(profile, heroId) {
      if (this.tryItem) {
        const item = this.shop.byId(this.tryItem);
        if (!item || item.slot !== this.slot || Model.isOwned(profile, item.id)) this.tryItem = null;
      }
      if (this.tryColor) {
        const color = this.shop.byId(this.tryColor);
        if (!color || color.cat !== 'color' || Number(color.heroId) !== heroId || Model.isOwned(profile, color.id)) this.tryColor = null;
      }
    }

    // --- отрисовка ---

    render() {
      const profile = this.profile();
      if (!profile || !this.doc) return;
      const heroId = this.heroId();
      const hero = this.hero(heroId);
      this.cleanTry(profile, heroId);
      const outfit = Model.getOutfit(profile, heroId);

      this.renderToken(hero, outfit);
      this.renderPicker(hero);
      this.renderSlots();
      this.renderSwatches(profile, hero, outfit);
      this.renderVictory(profile, heroId);
      this.renderItems(profile, heroId, outfit);
    }

    // Токен героя: спрайт героя, цвет через --hue, надетые вещи — на своих местах, примерка — полупрозрачно.
    renderToken(hero, outfit) {
      if (this.token) {
        this.token.dataset.hero = String(hero.id);
        this.token.src = Model.artSrc('hero-' + hero.id);
        this.token.alt = hero.name;
        this.token.setAttribute('aria-label', hero.name);
        const colorId = this.tryColor || outfit.color || '';
        const colorItem = colorId ? this.shop.byId(colorId) : null;
        this.token.style.setProperty('--hue', Model.colorRotation(colorItem, hero.color) + 'deg');
        this.token.classList.toggle('is-trying', !!this.tryColor);
      }
      if (!this.worn && !this.wornBack) return;
      const tried = this.tryItem ? this.shop.byId(this.tryItem) : null;
      let back = '';
      let front = '';
      for (const slot of Model.OUTFIT_SLOTS) {
        const trying = !!tried && tried.slot === slot;
        const itemId = trying ? tried.id : outfit[slot];
        const item = itemId ? this.shop.byId(itemId) : null;
        if (!item) continue;
        const fit = Model.wornFit(hero.id, item);
        const html = '<span class="worn worn-' + slot + (trying ? ' is-trying' : '') + '" data-item="' + Model.escapeHtml(item.id) +
          '" style="left:' + fit.x + '%;top:' + fit.y + '%;width:' + fit.w + '%">' + Model.artHtml(item, this.icon) + '</span>';
        if (fit.layer === 'back') back += html; else front += html;
      }
      if (this.wornBack) this.wornBack.innerHTML = back;
      if (this.worn) this.worn.innerHTML = front;
    }

    renderPicker(hero) {
      if (!this.picker) return;
      if (!this.picker.childElementCount) {
        const fragment = this.doc.createDocumentFragment();
        for (const own of this.heroes) {
          const button = this.doc.createElement('button');
          button.type = 'button';
          button.className = 'pick';
          button.dataset.pickHero = String(own.id);
          button.setAttribute('aria-label', own.name);
          button.innerHTML = '<img class="token" data-hero="' + own.id + '" alt="" aria-hidden="true" src="' +
            Model.escapeHtml(Model.artSrc('hero-' + own.id)) + '">';
          fragment.append(button);
        }
        this.picker.replaceChildren(fragment);
      }
      for (const button of this.picker.querySelectorAll('.pick[data-pick-hero]')) {
        button.setAttribute('aria-pressed', Number(button.dataset.pickHero) === Number(hero.id) ? 'true' : 'false');
      }
    }

    renderSlots() {
      if (!this.slotsBox) return;
      for (const chip of this.slotsBox.querySelectorAll('.chip[data-slot]')) {
        chip.setAttribute('aria-pressed', chip.dataset.slot === this.slot ? 'true' : 'false');
      }
    }

    swatch(colorId, hero, item, owned, applied, trying, label) {
      const swatch = this.doc.createElement('button');
      swatch.type = 'button';
      swatch.className = 'swatch' + (owned ? ' is-owned' : '') + (trying ? ' is-trying' : '');
      swatch.dataset.color = colorId;
      swatch.style.setProperty('--swatch-base', hero.color);
      if (item) {
        swatch.style.setProperty('--swatch-hue', Model.colorRotation(item, hero.color) + 'deg');
        if (/^#[0-9a-f]{6}$/i.test(String(item.hex || ''))) swatch.style.setProperty('--swatch-color', item.hex);
      }
      swatch.setAttribute('aria-pressed', applied ? 'true' : 'false');
      swatch.setAttribute('aria-label', label);
      swatch.innerHTML = item ? Model.artHtml(item, this.icon) : '<i aria-hidden="true"></i>';
      return swatch;
    }

    buyButton(item) {
      const buy = this.doc.createElement('button');
      buy.type = 'button';
      buy.className = 'btn buy';
      buy.dataset.buy = item.id;
      buy.innerHTML = 'Купить · ' + item.price + COIN_ICON;
      buy.setAttribute('aria-label', 'Купить ' + item.name + ' за ' + item.price + ' монеток');
      return buy;
    }

    swatchLabel(text) {
      const label = this.doc.createElement('span');
      label.className = 'swatch-name';
      label.textContent = text;
      return label;
    }

    renderSwatches(profile, hero, outfit) {
      if (!this.swatches) return;
      const fragment = this.doc.createDocumentFragment();

      const own = this.doc.createElement('div');
      own.className = 'swatch-box';
      own.append(this.swatch('base', hero, null, true, !outfit.color, false, 'Свой цвет'), this.swatchLabel('Свой'));
      fragment.append(own);

      for (const item of Model.heroColors(this.shop.items, hero.id)) {
        const owned = Model.isOwned(profile, item.id);
        const trying = this.tryColor === item.id;
        const box = this.doc.createElement('div');
        box.className = 'swatch-box';
        box.append(this.swatch(item.id, hero, item, owned, outfit.color === item.id, trying,
          item.name + (owned ? ', куплено' : ', цена ' + item.price)), this.swatchLabel(item.name));
        // Чужой цвет — примерка; кнопка «Купить · N» рядом с ним.
        if (!owned && trying) box.append(this.buyButton(item));
        fragment.append(box);
      }
      this.swatches.replaceChildren(fragment);
    }

    // Эффект победы: родной у героя и все купленные; некупленный чужой — только подсказка о магазине.
    renderVictory(profile, heroId) {
      if (!this.victoryBox) return;
      const doc = this.doc;
      const fragment = doc.createDocumentFragment();
      for (const item of Model.victoryItems(this.shop.items)) {
        const state = Model.victoryState(profile, heroId, item);
        const button = doc.createElement('button');
        button.type = 'button';
        button.className = 'victory-pick' + (state.available ? ' is-available' : ' is-locked') + (state.selected ? ' is-selected' : '');
        button.dataset.victoryId = item.id;
        button.setAttribute('aria-pressed', state.selected ? 'true' : 'false');
        button.setAttribute('aria-label', item.name + (state.selected ? ', выбран' : state.native ? ', свой эффект' : state.owned ? ', куплен' : ', купить за ' + item.price + ' монеток'));
        const tag = state.selected ? 'Выбран' : state.native ? 'Свой' : state.owned ? 'Куплено' : 'Купить · ' + item.price;
        button.innerHTML = '<span class="victory-art">' + Model.artHtml(item, this.icon) + '</span>' +
          '<span class="swatch-name">' + Model.escapeHtml(item.name) + '</span>' +
          '<span class="victory-tag">' + Model.escapeHtml(tag) + '</span>';
        fragment.append(button);
      }
      this.victoryBox.replaceChildren(fragment);
    }

    onVictoryClick(event) {
      const button = event.target && event.target.closest ? event.target.closest('[data-victory-id]') : null;
      if (!button || !this.victoryBox || !this.victoryBox.contains(button)) return;
      const item = this.shop.byId(button.dataset.victoryId);
      const profile = this.profile();
      if (!item || !profile) return;
      this.play('tap');
      const heroId = this.heroId();
      const state = Model.victoryState(profile, heroId, item);
      if (!state.available) {
        const buy = () => {
          const bought = this.store.buy(item);
          if (!bought.ok) {
            this.note(bought.reason);
            this.play('blocked');
            return;
          }
          const used = Model.useVictory(this.profile(), heroId, item);
          if (used.ok && used.changed) this.store.update(used.profile);
          this.note('Эффект выбран.');
          this.render();
        };
        if (this.confirm) this.confirm(Model.confirmText(item), 'Он останется навсегда.', buy, 'Отмена');
        else buy();
        return;
      }
      const result = Model.useVictory(profile, heroId, item);
      if (!result.ok) { this.note(result.reason); return; }
      if (result.changed) this.store.update(result.profile);
      this.note(result.changed ? 'Эффект выбран.' : 'Уже выбран.');
      this.render();
    }

    renderItems(profile, heroId, outfit) {
      if (!this.itemsBox) return;
      const doc = this.doc;
      const fragment = doc.createDocumentFragment();
      for (const item of Model.wardrobeItems(this.shop.items, this.slot)) {
        const owned = Model.isOwned(profile, item.id);
        const worn = outfit[this.slot] === item.id;
        const trying = this.tryItem === item.id;

        const card = doc.createElement('div');
        card.className = 'item tile' + (owned ? ' is-owned' : '') + (worn ? ' is-worn' : '') + (trying ? ' trying' : '');
        card.dataset.itemId = item.id;
        card.setAttribute('role', 'button');
        card.setAttribute('tabindex', '0');
        card.setAttribute('aria-pressed', worn ? 'true' : 'false');
        card.setAttribute('aria-label', item.name + (worn ? ', надето' : owned ? ', куплено' : ', цена ' + item.price));

        const art = doc.createElement('div');
        art.className = 'art';
        art.innerHTML = Model.artHtml(item, this.icon);
        const name = doc.createElement('span');
        name.className = 'item-name';
        name.textContent = item.name;
        card.append(art, name);

        if (worn || owned) {
          const tag = doc.createElement('span');
          tag.className = 'tag';
          tag.textContent = worn ? 'Надето' : 'Куплено';
          card.append(tag);
        } else {
          const price = doc.createElement('span');
          price.className = 'price';
          price.innerHTML = COIN_ICON;
          price.append(doc.createTextNode(String(item.price)));
          card.append(price, this.buyButton(item));
        }
        fragment.append(card);
      }
      this.itemsBox.replaceChildren(fragment);
    }

    // --- выбор героя и слота ---

    onPickerClick(event) {
      const button = event.target && event.target.closest ? event.target.closest('.pick[data-pick-hero]') : null;
      if (!button || !this.picker || !this.picker.contains(button)) return;
      const heroId = Number(button.dataset.pickHero);
      if (!this.heroes.some(hero => Number(hero.id) === heroId)) return;
      this.picked = heroId;
      this.tryItem = null;
      this.tryColor = null;
      const profile = this.profile();
      if (profile && Model.roomHero(profile) !== heroId) {
        const moved = Model.changeRoom(profile, heroId);
        if (moved.ok) this.store.update(moved.profile);
      }
      this.note('');
      this.render();
    }

    onSlotClick(event) {
      const chip = event.target && event.target.closest ? event.target.closest('.chip[data-slot]') : null;
      if (!chip || !this.slotsBox || !this.slotsBox.contains(chip)) return;
      if (Model.OUTFIT_SLOTS.indexOf(chip.dataset.slot) < 0) return;
      this.slot = chip.dataset.slot;
      this.tryItem = null;
      this.note('');
      this.render();
    }

    // --- вещи: свои надеваются и снимаются, чужие — примерка с кнопкой «Купить · N» ---

    onItemsClick(event) {
      const target = event.target && event.target.closest ? event.target : null;
      if (!target || !this.itemsBox) return;
      const buy = target.closest('[data-buy]');
      if (buy && this.itemsBox.contains(buy)) {
        this.buyItem(this.shop.byId(buy.dataset.buy));
        return;
      }
      const card = target.closest('[data-item-id]');
      if (card && this.itemsBox.contains(card)) this.onItemTap(this.shop.byId(card.dataset.itemId));
    }

    onItemTap(item) {
      const profile = this.profile();
      if (!item || item.cat !== 'wardrobe' || !profile) return;
      const heroId = this.heroId();
      this.play('tap');
      if (!Model.isOwned(profile, item.id)) {
        this.tryItem = this.tryItem === item.id ? null : item.id;
        this.note(this.tryItem ? 'Примерка.' : '');
        this.render();
        return;
      }
      const result = Model.wear(profile, heroId, item);
      if (!result.ok) { this.note(result.reason); return; }
      this.tryItem = null;
      this.store.update(result.profile);
      this.emit('outfitChanged', { heroId: heroId });
      this.note(result.worn ? 'Надето.' : 'Снято.');
      this.render();
    }

    buyItem(item) {
      const profile = this.profile();
      if (!item || item.cat !== 'wardrobe' || !profile) return;
      const heroId = this.heroId();
      const result = this.store.buy(item);
      if (!result.ok) {
        this.note(result.reason);
        this.play('blocked');
        return;
      }
      // Покупка сразу надевает вещь.
      const worn = Model.wear(this.profile(), heroId, item);
      if (worn.ok) {
        this.store.update(worn.profile);
        this.emit('outfitChanged', { heroId: heroId });
      }
      this.tryItem = null;
      this.note('Теперь на герое.');
      this.render();
    }

    // --- цвет: свой применяется, чужой — примерка с кнопкой «Купить · N» ---

    onSwatchClick(event) {
      const target = event.target && event.target.closest ? event.target : null;
      if (!target || !this.swatches) return;
      const buy = target.closest('[data-buy]');
      if (buy && this.swatches.contains(buy)) {
        this.buyColor(this.shop.byId(buy.dataset.buy));
        return;
      }
      const swatch = target.closest('.swatch[data-color]');
      if (!swatch || !this.swatches.contains(swatch)) return;
      this.onColorTap(swatch.dataset.color);
    }

    onColorTap(colorId) {
      const profile = this.profile();
      if (!profile) return;
      const heroId = this.heroId();
      if (colorId !== 'base') {
        const item = this.shop.byId(colorId);
        if (!item || item.cat !== 'color' || Number(item.heroId) !== heroId) return;
        if (!Model.isOwned(profile, item.id)) {
          this.tryColor = this.tryColor === item.id ? null : item.id;
          this.note(this.tryColor ? 'Примерка.' : '');
          this.render();
          return;
        }
      }
      const result = Model.paint(profile, heroId, colorId);
      if (!result.ok) { this.note(result.reason); return; }
      this.tryColor = null;
      this.store.update(result.profile);
      this.emit('outfitChanged', { heroId: heroId });
      this.note(colorId === 'base' ? 'Свой цвет вернулся.' : 'Цвет на герое.');
      this.render();
    }

    buyColor(item) {
      if (!item || item.cat !== 'color') return;
      const heroId = this.heroId();
      const result = this.store.buy(item);
      if (!result.ok) {
        this.note(result.reason);
        this.play('blocked');
        return;
      }
      const painted = Model.paint(this.profile(), heroId, item.id);
      if (painted.ok) {
        this.store.update(painted.profile);
        this.emit('outfitChanged', { heroId: heroId });
      }
      this.tryColor = null;
      this.note('Теперь на герое.');
      this.render();
    }
  }

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.Wardrobe = Wardrobe;
  if (typeof module !== 'undefined') module.exports = { Wardrobe: Wardrobe };
})(globalThis);
