(function(root) {
  'use strict';
  // Единственный кошелёк и единственная запись профиля: docs/briefs/2d.md, docs/ARCH-2.md §4.
  // Все деньги приходят только из Progress — Store лишь сохраняет результат и публикует события.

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

  class Store {
    constructor({ storage, events } = {}) {
      this.storage = storage || null;
      this.events = events || null;
      this.saved = true;
      this.profile = this.read();
    }

    read() {
      const State = dependency('State', './state.js');
      let loaded = null;
      try {
        loaded = this.storage && typeof this.storage.load === 'function' ? this.storage.load() : null;
      } catch (error) {
        loaded = null;
      }
      return State.sanitize(loaded);
    }

    // Санитизация → запись → profileChanged { profile } → walletChanged { coins }.
    // Принимает и next === store.profile: профиль всё равно пересобирается заново.
    update(next) {
      const State = dependency('State', './state.js');
      const source = next === undefined || next === null ? this.profile : next;
      const profile = State.sanitize(source);
      this.profile = profile;
      try {
        this.saved = this.storage && typeof this.storage.save === 'function' ? !!this.storage.save(profile) : false;
      } catch (error) {
        this.saved = false;
      }
      if (this.events) {
        this.events.emit('profileChanged', { profile: profile });
        this.events.emit('walletChanged', { coins: profile.coins });
      }
      return profile;
    }

    buy(item) {
      const Progress = dependency('Progress', './progress.js');
      const result = Progress.purchase(this.profile, item);
      if (result.ok) {
        this.update(result.profile);
        if (this.events) this.events.emit('purchase', { itemId: item.id, price: item.price });
      }
      return { ok: result.ok, reason: result.reason };
    }
  }

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.Store = Store;
  if (typeof module !== 'undefined') module.exports = { Store };
})(globalThis);
