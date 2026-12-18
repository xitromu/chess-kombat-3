(function(root) {
  'use strict';
  class Events {
    constructor() { this.listeners = new Map(); }
    on(name, fn) {
      if (!this.listeners.has(name)) this.listeners.set(name, new Set());
      this.listeners.get(name).add(fn);
      return () => this.listeners.get(name).delete(fn);
    }
    emit(name, value) { for (const fn of this.listeners.get(name) || []) fn(value); }
  }
  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.Events = Events;
  if (typeof module !== 'undefined') module.exports = { Events };
})(globalThis);
