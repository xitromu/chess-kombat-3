(function(root) {
  'use strict';
  // Хранение — docs/ARCH-2.md §4. При загрузке не обращается ни к window, ни к localStorage:
  // бэкенд выбирается в конструкторе, по умолчанию — root.localStorage.
  const KEY = 'chess-kombat-3';
  const RESUME_KEY = 'chess-kombat-3-resume';
  const EXPORT_PREFIX = 'CK3-V';
  const EXPORT_VERSION = '1';
  const QUOTA_TRIM = 10;
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const B64_REVERSE = new Map();
  for (let i = 0; i < B64.length; i++) B64_REVERSE.set(B64.charAt(i), i);

  // Сообщения об ошибках хранилища — не длиннее трёх слов (работа 2H, F-8).
  const TEXT = {
    empty: 'Вставь код сохранения.',
    foreign: 'Это не код.',
    version: 'Код другой версии.',
    broken: 'Код повреждён.',
    notProfile: 'Это не профиль.',
    nothing: 'Нет профиля.',
    cannotPack: 'Код не собран.'
  };

  function isPlain(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function utf8Encode(text) {
    const bytes = [];
    for (let i = 0; i < text.length; i++) {
      let code = text.charCodeAt(i);
      if (code >= 0xD800 && code <= 0xDBFF && i + 1 < text.length) {
        const next = text.charCodeAt(i + 1);
        if (next >= 0xDC00 && next <= 0xDFFF) {
          code = 0x10000 + ((code - 0xD800) << 10) + (next - 0xDC00);
          i++;
        }
      }
      if (code < 0x80) bytes.push(code);
      else if (code < 0x800) bytes.push(0xC0 | (code >> 6), 0x80 | (code & 0x3F));
      else if (code < 0x10000) bytes.push(0xE0 | (code >> 12), 0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F));
      else bytes.push(0xF0 | (code >> 18), 0x80 | ((code >> 12) & 0x3F), 0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F));
    }
    return bytes;
  }

  function utf8Decode(bytes) {
    const chars = [];
    for (let i = 0; i < bytes.length;) {
      const lead = bytes[i];
      let code;
      let size;
      if (lead < 0x80) { code = lead; size = 1; }
      else if ((lead & 0xE0) === 0xC0) { code = lead & 0x1F; size = 2; }
      else if ((lead & 0xF0) === 0xE0) { code = lead & 0x0F; size = 3; }
      else if ((lead & 0xF8) === 0xF0) { code = lead & 0x07; size = 4; }
      else throw new Error('bad lead byte');
      if (i + size > bytes.length) throw new Error('truncated sequence');
      for (let j = 1; j < size; j++) {
        const part = bytes[i + j];
        if ((part & 0xC0) !== 0x80) throw new Error('bad continuation byte');
        code = (code << 6) | (part & 0x3F);
      }
      i += size;
      if (code > 0xFFFF) {
        code -= 0x10000;
        chars.push(String.fromCharCode(0xD800 + (code >> 10), 0xDC00 + (code & 0x3FF)));
      } else {
        chars.push(String.fromCharCode(code));
      }
    }
    return chars.join('');
  }

  function base64Encode(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const b0 = bytes[i];
      const has1 = i + 1 < bytes.length;
      const has2 = i + 2 < bytes.length;
      const b1 = has1 ? bytes[i + 1] : 0;
      const b2 = has2 ? bytes[i + 2] : 0;
      out += B64.charAt(b0 >> 2);
      out += B64.charAt(((b0 & 3) << 4) | (b1 >> 4));
      out += has1 ? B64.charAt(((b1 & 15) << 2) | (b2 >> 6)) : '=';
      out += has2 ? B64.charAt(b2 & 63) : '=';
    }
    return out;
  }

  function base64Decode(text) {
    if (typeof text !== 'string' || text.length % 4 !== 0) throw new Error('bad base64 length');
    const bytes = [];
    for (let i = 0; i < text.length; i += 4) {
      const last = i + 4 === text.length;
      const c0 = B64_REVERSE.get(text.charAt(i));
      const c1 = B64_REVERSE.get(text.charAt(i + 1));
      const c2 = text.charAt(i + 2) === '=' ? -1 : B64_REVERSE.get(text.charAt(i + 2));
      const c3 = text.charAt(i + 3) === '=' ? -1 : B64_REVERSE.get(text.charAt(i + 3));
      if (c0 === undefined || c1 === undefined || c2 === undefined || c3 === undefined) throw new Error('bad base64 char');
      if (c2 === -1 && c3 !== -1) throw new Error('bad base64 padding');
      if ((c2 === -1 || c3 === -1) && !last) throw new Error('base64 padding in the middle');
      bytes.push((c0 << 2) | (c1 >> 4));
      if (c2 !== -1) bytes.push(((c1 & 15) << 4) | (c2 >> 2));
      if (c3 !== -1) bytes.push(((c2 & 3) << 6) | c3);
    }
    return bytes;
  }

  class Storage {
    constructor(backend) {
      let fallback = null;
      try { fallback = root.localStorage || null; } catch (error) { fallback = null; }
      this.backend = backend === undefined ? fallback : backend;
    }

    state() {
      const ns = root.ChessKombat;
      if (ns && ns.State) return ns.State;
      if (typeof require === 'function') return require('./state.js');
      throw new Error('Не подключён модуль State (src/state.js).');
    }

    load() {
      const State = this.state();
      if (!this.backend || typeof this.backend.getItem !== 'function') return State.defaults();
      let text = null;
      try { text = this.backend.getItem(KEY); } catch (error) { return State.defaults(); }
      if (typeof text !== 'string' || !text) return State.defaults();
      let parsed = null;
      try { parsed = JSON.parse(text); } catch (error) { return State.defaults(); }
      return State.sanitize(State.migrate(parsed));
    }

    // true при успехе. Квота: удаляем самые старые записи журнала и повторяем; не помогло — false.
    save(profile) {
      if (!this.backend || typeof this.backend.setItem !== 'function' || !isPlain(profile)) return false;
      let working = profile;
      for (;;) {
        try {
          this.backend.setItem(KEY, JSON.stringify(working));
          return true;
        } catch (error) {
          const journal = Array.isArray(working.journal) ? working.journal : [];
          if (!journal.length) return false;
          const trimmed = journal.slice(0, Math.max(0, journal.length - QUOTA_TRIM));
          working = Object.assign({}, working, { journal: trimmed });
        }
      }
    }

    export(profile) {
      if (!isPlain(profile)) throw new Error(TEXT.nothing);
      let json;
      try { json = JSON.stringify(profile); } catch (error) { throw new Error(TEXT.cannotPack); }
      if (typeof json !== 'string') throw new Error(TEXT.cannotPack);
      return EXPORT_PREFIX + EXPORT_VERSION + ':' + base64Encode(utf8Encode(json));
    }

    import(text) {
      const State = this.state();
      if (typeof text !== 'string' || !text.trim()) throw new Error(TEXT.empty);
      const clean = text.replace(/\s+/g, '');
      const match = new RegExp('^' + EXPORT_PREFIX + '(\\d+):(.*)$').exec(clean);
      if (!match) throw new Error(TEXT.foreign);
      if (match[1] !== EXPORT_VERSION) throw new Error(TEXT.version);
      let parsed;
      try {
        parsed = JSON.parse(utf8Decode(base64Decode(match[2])));
      } catch (error) {
        throw new Error(TEXT.broken);
      }
      if (!isPlain(parsed)) throw new Error(TEXT.notProfile);
      return State.sanitize(State.migrate(parsed));
    }

    // Незавершённая партия для продолжения: отдельный ключ, профиль и экспорт не меняются.
    loadResume() {
      if (!this.backend || typeof this.backend.getItem !== 'function') return null;
      let text = null;
      try { text = this.backend.getItem(RESUME_KEY); } catch (error) { return null; }
      if (typeof text !== 'string' || !text) return null;
      let parsed = null;
      try { parsed = JSON.parse(text); } catch (error) { return null; }
      return isPlain(parsed) ? parsed : null;
    }

    saveResume(snapshot) {
      if (!this.backend || typeof this.backend.setItem !== 'function' || !isPlain(snapshot)) return false;
      try {
        this.backend.setItem(RESUME_KEY, JSON.stringify(snapshot));
        return true;
      } catch (error) { return false; }
    }

    clearResume() {
      if (!this.backend || typeof this.backend.removeItem !== 'function') return false;
      try {
        this.backend.removeItem(RESUME_KEY);
        return true;
      } catch (error) { return false; }
    }
  }

  Storage.KEY = KEY;
  Storage.RESUME_KEY = RESUME_KEY;
  Storage.EXPORT_PREFIX = EXPORT_PREFIX + EXPORT_VERSION + ':';

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.Storage = Storage;
  if (typeof module !== 'undefined') module.exports = { Storage, KEY, RESUME_KEY };
})(globalThis);
