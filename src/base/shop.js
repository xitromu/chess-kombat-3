(function(root) {
  'use strict';
  // Магазин — работа 2C-2 (docs/briefs/2c.md, docs/ARCH-2.md §9).
  // Деньги — только через store.buy; профиль — только через store.update.
  // Событие purchase публикует Store.buy — второй раз его не публикуем.
  // Раскраску доски, салюты, следы и финалы не рисуем: это этап 3.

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

  class ShopScreen {
    constructor(options) {
      const opts = options || {};
      this.store = opts.store || null;
      this.events = opts.events || null;
      this.audio = opts.audio || null;
      this.doc = opts.doc || root.document || null;
      this.icon = typeof opts.icon === 'function' ? opts.icon : Model.icon;
      this.shop = opts.shop || dependency('Shop', '../../shop.js');
      this.base = opts.base || null;                                        // комната: ставит купленный декор
      this.confirm = typeof opts.confirm === 'function' ? opts.confirm : null; // диалог #confirmation

      this.tab = 'hero';

      this.bind();
      this.render();
    }

    // --- разметка и слушатели ---

    bind() {
      const doc = this.doc;
      if (!doc || typeof doc.getElementById !== 'function') return;
      this.tabsBox = doc.getElementById('shop-tabs');
      this.grid = doc.getElementById('shop-grid');
      this.noteNode = doc.getElementById('shop-note');

      if (this.tabsBox) this.tabsBox.addEventListener('click', event => this.onTabClick(event));
      if (this.grid) this.grid.addEventListener('click', event => this.onGridClick(event));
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

    // --- отрисовка ---

    render() {
      const profile = this.profile();
      if (!profile || !this.doc) return;
      if (this.tabsBox) {
        for (const tab of this.tabsBox.querySelectorAll('.tab[data-tab]')) {
          tab.setAttribute('aria-pressed', tab.dataset.tab === this.tab ? 'true' : 'false');
        }
      }
      if (!this.grid) return;
      const doc = this.doc;
      const fragment = doc.createDocumentFragment();
      const itemState = item => {
        const state = Model.shopCard(profile, item);
        const setting = Model.settingState(profile, item);
        if (setting) {
          state.selected = setting.selected;
          if (state.owned) state.tag = setting.selected
            ? (item.cat === 'theme' ? 'Выбрано' : 'Включено')
            : (item.cat === 'theme' ? 'Доступно' : 'Выключено');
        }
        return state;
      };
      const victoryCard = item => {
        const state = profile ? Model.victoryState(profile, profile.heroId, item) : Model.shopCard(profile, item);
        return this.card(item, state);
      };
      const list = this.shop.byTab(this.tab);
      if (this.tab === 'useful') {
        // «Полезное»: советы отдельно, боевые эффекты — в подразделе «Finish Him».
        for (const item of list) {
          if (item.kind === 'victory') continue;
          fragment.append(this.card(item, itemState(item)));
        }
        const battles = list.filter(item => item.kind === 'victory');
        if (battles.length) {
          const section = doc.createElement('section');
          section.className = 'shop-subsection finish-him';
          section.setAttribute('aria-labelledby', 'finish-him-title');
          const title = doc.createElement('h3');
          title.id = 'finish-him-title';
          title.className = 'finish-him-title';
          title.textContent = 'Finish Him';
          const grid = doc.createElement('div');
          grid.className = 'finish-him-grid';
          fragment.append(section);
          section.append(title, grid);
          for (const item of battles) grid.append(victoryCard(item));
        }
      } else {
        for (const item of list) {
          // Цвета продаются на конкретного героя — в витрине только набор текущего героя,
          // иначе пять рядов одинаковых «Алых».
          if (item.cat === 'color' && profile && Number(item.heroId) !== Number(profile.heroId)) continue;
          fragment.append(this.card(item, itemState(item)));
        }
      }
      this.grid.replaceChildren(fragment);
    }

    card(item, state) {
      const doc = this.doc;
      const victory = item.kind === 'victory';
      const available = victory ? (state.native || state.owned) : state.owned;
      const card = doc.createElement('div');
      card.className = 'item tile' + (available ? ' is-owned' : '') + (available && !state.repeatable ? ' is-done' : '') + (state.soon ? ' is-soon' : '') + (state.selected ? ' is-selected' : '');
      card.dataset.itemId = item.id;
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', '0');
      card.setAttribute('aria-label', item.name + (state.tag ? ', ' + state.tag.toLowerCase() : ', цена ' + item.price));

      const art = doc.createElement('div');
      art.className = 'art';
      art.innerHTML = Model.artHtml(item, this.icon);
      const name = doc.createElement('span');
      name.className = 'item-name';
      name.textContent = item.name;
      card.append(art, name);

      if (state.tag) {
        const tag = doc.createElement('span');
        tag.className = 'tag';
        tag.textContent = state.tag;
        card.append(tag);
      }
      // Свои непродовольственные позиции больше не продаются: ценник не показываем. У «скоро» ценника тоже нет.
      const showPrice = victory ? !state.soon && !state.native && !state.owned : !state.soon && (!state.owned || state.repeatable);
      if (showPrice) {
        const price = doc.createElement('span');
        price.className = 'price';
        price.innerHTML = COIN_ICON;
        price.append(doc.createTextNode(String(item.price)));
        card.append(price);
      }
      return card;
    }

    // --- вкладки ---

    onTabClick(event) {
      const tab = event.target && event.target.closest ? event.target.closest('.tab[data-tab]') : null;
      if (!tab || !this.tabsBox || !this.tabsBox.contains(tab)) return;
      const id = tab.dataset.tab;
      if (!this.shop.TABS.some(entry => entry.id === id)) return;
      this.tab = id;
      this.note('');
      this.render();
    }

    // --- покупка ---

    onGridClick(event) {
      const card = event.target && event.target.closest ? event.target.closest('[data-item-id]') : null;
      if (!card || !this.grid || !this.grid.contains(card)) return;
      const item = this.shop.byId(card.dataset.itemId);
      if (!item) return;
      this.play('tap');
      if (item.kind === 'victory') {
        this.tapVictory(item);
        return;
      }
      const profile = this.profile();
      const setting = Model.settingState(profile, item);
      if (setting && setting.owned) {
        const switched = Model.toggleSetting(profile, item);
        if (!switched.ok) { this.note(switched.reason); return; }
        if (switched.changed) {
          this.store.update(switched.profile);
          this.note(item.cat === 'theme'
            ? (switched.active ? 'Тема выбрана.' : 'Обычная тема.')
            : (switched.active ? 'Эффект включён.' : 'Эффект выключен.'));
        } else this.note('Уже выбрано.');
        this.render();
        return;
      }
      const state = Model.shopCard(profile, item);
      if (state.soon) {
        this.note('Появится позже.');
        return;
      }
      if (state.owned && !state.repeatable) {
        this.note('Это уже куплено.');
        return;
      }
      const ask = () => this.buy(item);
      if (!this.confirm) { ask(); return; }
      this.confirm(Model.confirmText(item), '', ask, 'Отмена');
    }

    // Эффект после мата: родной или купленный выбирается сразу для активного героя,
    // новый — сначала покупается (после покупки applyPurchase сразу его выбирает).
    tapVictory(item) {
      const profile = this.profile();
      if (!profile) return null;
      const state = Model.victoryState(profile, profile.heroId, item);
      if (state.available) {
        const result = Model.useVictory(profile, profile.heroId, item);
        if (!result.ok) { this.note(result.reason); this.play('blocked'); return result; }
        if (result.changed) this.store.update(result.profile);
        this.note(result.changed ? 'Эффект выбран.' : 'Уже выбран.');
        this.render();
        return result;
      }
      const ask = () => this.buy(item);
      if (!this.confirm) return ask();
      return this.confirm(Model.confirmText(item), '', ask, 'Отмена');
    }

    // После покупки предмет сразу виден: на герое, в комнате или в настройке.
    buy(item) {
      if (!item) return { ok: false, reason: 'Не знаю предмет.' };
      const result = this.store.buy(item);
      if (!result.ok) {
        // Причина словами из Progress.purchase; ничего не меняем.
        this.note(result.reason);
        this.play('blocked');
        return result;
      }

      const applied = Model.applyPurchase(this.profile(), item);
      if (applied.changed) this.store.update(applied.profile);
      const effect = applied.effect;

      if (effect.kind === 'wear') this.emit('outfitChanged', { heroId: effect.heroId });
      if (effect.kind === 'paint' && effect.applies) this.emit('outfitChanged', { heroId: effect.heroId });
      if (effect.kind === 'place' && this.base) {
        // Первая свободная точка; свободных нет — предмет остаётся в лотке. «Спасибо!» показывает Base.
        this.base.placeItem(item.id, effect.spot >= 0 ? effect.spot : null);
      }

      this.note(this.thanks(item, effect));
      this.render();
      return result;
    }

    thanks(item, effect) {
      switch (effect.kind) {
        case 'place':
          return effect.spot >= 0 ? 'Теперь в комнате!' : 'Вещь — в лотке.';
        case 'wear':
          return 'Теперь на герое.';
        case 'paint':
          return effect.applies ? 'Цвет на герое.' : 'Цвет куплен.';
        case 'stock':
          return 'Еда — в лотке.';
        case 'setting':
          return 'Настройка готова.';
        case 'advice':
          return 'Советов больше.';
        case 'victory':
          return 'Эффект выбран.';
        default:
          return 'Спасибо!';
      }
    }
  }

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.ShopScreen = ShopScreen;
  if (typeof module !== 'undefined') module.exports = { ShopScreen: ShopScreen };
})(globalThis);
