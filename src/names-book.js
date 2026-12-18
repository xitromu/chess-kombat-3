(function(root) {
  'use strict';
  // Книга названий в игре — docs/briefs/4f.md, часть 4F-1, пункты 1 и 4 (награда B-4, docs/TZ.md §12 B-4).
  // Чистые правила без DOM и без хранилища: распознать название по SAN и выдать награду один раз за название.
  // «Новое в этой партии» — название глубже предыдущего (за партию игра идёт по одной ветке, и глубокая
  // запись перекрывает короткую). «Один раз навсегда» — проверка по profile.names (ключ — название).

  const NAME_COINS = 5;                 // +5 монет за каждое новое название (ТЗ §12 B-4)
  const MAX_NAME_LENGTH = 120;          // страховка от мусора в ключе
  const DATE_TEXT = /^\d{4}-\d{2}-\d{2}/;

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

  // names.js может отсутствовать в сборке или быть повреждён — игра не должна падать (бриф 4F-1, п. 1).
  function soft(name, path) {
    try { return dependency(name, path); } catch (error) { return null; }
  }

  function isPlain(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function clone(value) {
    if (Array.isArray(value)) return value.map(clone);
    if (isPlain(value)) {
      const out = {};
      for (const key of Object.keys(value)) {
        if (key === '__proto__') continue;
        out[key] = clone(value[key]);
      }
      return out;
    }
    return value;
  }

  function toCount(value, max) {
    const number = Number(value);
    if (!Number.isFinite(number)) return 0;
    const count = Math.max(0, Math.trunc(number));
    return max === undefined ? count : Math.min(max, count);
  }

  function pad2(value) { return String(value).padStart(2, '0'); }

  // 'YYYY-MM-DD' из Date / числа-миллисекунд / строки. Строка с датой возвращается как есть —
  // иначе часовой пояс сдвинет запись. Ничего не подходящее — пустая строка.
  function isoDate(value) {
    let date;
    if (value === undefined || value === null) date = new Date();
    else if (value instanceof Date) date = value;
    else if (typeof value === 'string') {
      const text = value.trim();
      if (DATE_TEXT.test(text)) return text.slice(0, 10);
      const numeric = Number(text);
      date = Number.isFinite(numeric) ? new Date(numeric) : new Date(text);
    } else date = new Date(Number(value));
    if (!Number.isFinite(date.getTime())) return '';
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
  }

  // Значение книги — только дата. Всё остальное (числа, объекты, пустые строки, битый формат) — выбрасывается.
  function dateValue(value) {
    if (typeof value !== 'string') return undefined;
    const text = value.trim();
    if (!DATE_TEXT.test(text)) return undefined;
    const year = Number(text.slice(0, 4));
    const month = Number(text.slice(5, 7));
    const day = Number(text.slice(8, 10));
    if (!Number.isFinite(year) || month < 1 || month > 12 || day < 1 || day > 31) return undefined;
    return text.slice(0, 10);
  }

  // profile.names → объект «название → ISO-дата». Ключи-мусор и значения-не-даты исчезают.
  function sanitizeNames(value) {
    if (!isPlain(value)) return {};
    const out = {};
    for (const key of Object.keys(value)) {
      if (key === '__proto__') continue;
      const name = key.trim();
      if (!name || name.length > MAX_NAME_LENGTH) continue;
      const date = dateValue(value[key]);
      if (date !== undefined) out[name] = date;
    }
    return out;
  }

  // Список распознанных за партию названий → чистый массив без повторов, в порядке встречи.
  function cleanNames(list) {
    const source = Array.isArray(list) ? list : (typeof list === 'string' ? [list] : []);
    const out = [];
    for (const item of source) {
      const name = typeof item === 'string' ? item.trim()
        : (isPlain(item) && typeof item.name === 'string' ? String(item.name).trim() : '');
      if (!name || name.length > MAX_NAME_LENGTH) continue;
      if (out.indexOf(name) === -1) out.push(name);
    }
    return out;
  }

  // Глубина записи книги = число полуходов линии.
  function entryDepth(entry) {
    if (!isPlain(entry)) return 0;
    return Array.isArray(entry.moves) ? entry.moves.length : 0;
  }

  function entryName(entry) {
    return isPlain(entry) && typeof entry.name === 'string' ? entry.name.trim() : '';
  }

  class NamesBook {
    // options.Names — внедрённая книга (для тестов); options.day / options.now — дата награды.
    constructor(options) {
      const opts = isPlain(options) ? options : {};
      this.names = opts.Names || null;
      this.day = typeof opts.day === 'string' && opts.day ? opts.day : '';
      this.now = typeof opts.now === 'function' ? opts.now : null;
    }

    // Книга подключается лениво: в сборке имена модулей идут по порядку MODULES, а без names.js живём тихо.
    dict() {
      if (this.names) return this.names;
      const found = soft('Names', '../names.js');
      this.names = found && typeof found.lookup === 'function' ? found : null;
      return this.names;
    }

    today() {
      const fixed = this.day ? isoDate(this.day) : isoDate(this.now ? this.now() : undefined);
      return fixed || isoDate(new Date());
    }

    // Глубина уже показанного названия: по объекту { name, depth } или по имени из книги.
    depthOf(prevName) {
      if (isPlain(prevName)) {
        const number = Number(prevName.depth);
        if (Number.isFinite(number) && number > 0) return Math.trunc(number);
        const nested = isPlain(prevName.opening) ? prevName.opening : null;
        if (nested) return this.depthOf(nested);
        prevName = entryName(prevName) || (typeof prevName.text === 'string' ? prevName.text : '');
      }
      if (typeof prevName !== 'string') return 0;
      const wanted = prevName.trim();
      if (!wanted) return 0;
      const Names = this.dict();
      if (!Names) return 0;
      try {
        if (typeof Names.byName === 'function') return entryDepth(Names.byName(wanted));
      } catch (error) { return 0; }
      return 0;
    }

    // recognize(san, prevName) → { name, depth, eco } только если название ГЛУБЖЕ предыдущего в этой партии.
    // san — строка SAN или массив полуходов; prevName — строка-имя или { name, depth } (можно null).
    recognize(san, prevName) {
      const Names = this.dict();
      if (!Names || typeof Names.lookup !== 'function') return null;
      let entry = null;
      try {
        entry = Names.lookup(san);
      } catch (error) { return null; }
      const name = entryName(entry);
      if (!name) return null;
      const depth = entryDepth(entry);
      if (depth <= 0) return null;
      if (depth <= this.depthOf(prevName)) return null;
      const hit = { name: name, depth: depth };
      if (typeof entry.eco === 'string' && entry.eco) hit.eco = entry.eco;
      return hit;
    }

    // Есть ли название в книге профиля.
    known(profile, name) {
      const book = sanitizeNames(isPlain(profile) ? profile.names : profile);
      return typeof name === 'string' && Object.prototype.hasOwnProperty.call(book, name.trim());
    }

    entries(profile) {
      return sanitizeNames(isPlain(profile) ? profile.names : profile);
    }

    // award(profile, names, store) → { profile, coins, added, day }.
    // Каждое новое название: profile.names[name] = 'YYYY-MM-DD' и +5 монет; повторы — 0 монет и 0 записей.
    // Входной профиль не меняется: возвращается новый, как в Progress и ZoneModel.
    // store (необязателен) — единственный кошелёк приложения: если передан, результат пишется через
    // store.update (как это делает Session после Progress). Без store возвращается только новый профиль.
    // Мусор на входе (profile не объект, names не массив) не бросает исключений.
    award(profile, names, store) {
      const source = isPlain(profile) ? profile : (root.ChessKombat && root.ChessKombat.State
        ? root.ChessKombat.State.defaults() : {});
      const list = cleanNames(names);
      const book = sanitizeNames(source.names);
      const day = this.today();
      const added = [];
      for (const name of list) {
        if (Object.prototype.hasOwnProperty.call(book, name)) continue;
        book[name] = day;
        added.push(name);
      }
      if (added.length === 0) return { profile: source, coins: 0, added: [], day: day };
      const coins = added.length * NAME_COINS;
      const next = clone(source);
      next.names = book;
      next.coins = toCount(next.coins) + coins;
      if (store && typeof store.update === 'function') {
        try { store.update(next); } catch (error) { /* хранилище недоступно — профиль всё равно возвращён */ }
      }
      return { profile: next, coins: coins, added: added, day: day };
    }
  }

  // Общий экземпляр: статический вызов NamesBook.recognize / NamesBook.award — как у других модулей.
  const shared = new NamesBook();

  root.ChessKombat = root.ChessKombat || {};
  NamesBook.NAME_COINS = NAME_COINS;
  NamesBook.MAX_NAME_LENGTH = MAX_NAME_LENGTH;
  NamesBook.shared = shared;
  NamesBook.recognize = function(san, prevName) { return shared.recognize(san, prevName); };
  NamesBook.award = function(profile, names, store) { return shared.award(profile, names, store); };
  NamesBook.known = function(profile, name) { return shared.known(profile, name); };
  NamesBook.sanitizeNames = sanitizeNames;
  NamesBook.cleanNames = cleanNames;
  NamesBook.isoDate = isoDate;
  root.ChessKombat.NamesBook = NamesBook;
  if (typeof module !== 'undefined' && module.exports) module.exports = NamesBook;
})(globalThis);
