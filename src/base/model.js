(function(root) {
  'use strict';
  // Чистые правила Базы (комната, копилка, кормление, покупки) — docs/briefs/2c.md, docs/ARCH-2.md §9.
  // Модуль не знает про окно и хранилище: ни document, ни localStorage, ни Store.
  // Входные профиль и расстановка не меняются — возвращаются новые объекты.

  const State = root.ChessKombat && root.ChessKombat.State || (typeof require === 'function' ? require('../state.js') : null);
  const ROOM_THEMES = State.ROOM_THEMES;
  const SPOT_COUNT = 10;
  const HERO_COUNT = 5;
  const HALL_SLOTS = 50;       // доска славы: 50 мест, 5 полочек по 10 (на телефоне 10 по 5)
  const LIVE_FOOD_MAX = 3;     // одновременно в комнате не больше трёх живых кормов
  const EAT_DELAY = 4500;      // мс: через сколько после отпускания корм съедают (4–5 с)
  // Расширенные блюда (после MVP): у каждого своя механика кормления.
  const MEAL_KINDS = Object.freeze(['pizza', 'mandarins', 'candy', 'baguette', 'wings']);
  const CANDY_COUNT = 9;       // конфет в фейерверке
  const MANDARIN_MIN = 12;     // мандаринок в ведре
  const MANDARIN_MAX = 15;
  // docs/briefs/2c.md: шесть реакций героя и три реакции трофея, виды чередуются.
  const HERO_REACTIONS = Object.freeze(['giggle', 'jump', 'dance', 'scare', 'sleep', 'tongue']);
  const TROPHY_REACTIONS = Object.freeze(['wiggle', 'spin', 'bow']);
  // Четыре новых эмодзи из shop.js на старых устройствах могут не отрисоваться (решение владельца
  // 2026-12-15): при выводе значка позиции подменяем их символами спрайта. Кодовые точки записаны
  // через \u{}, чтобы в коде 2C самих эмодзи не было.
  const ART_ICONS = Object.freeze({
    '\u{1FA90}': 'i-planet',
    '\u{1FAB4}': 'i-plant',
    '\u{1FABD}': 'i-wing',
    '\u{1F7EB}': 'i-mat'
  });
  const FX_KEYS = Object.freeze({ firework: 'firework', trail: 'trail', finale: 'finale' });
  const VICTORY_BY_HERO = Object.freeze({ 1: 'victory-3', 2: 'victory-2', 3: 'victory-1', 4: 'victory-5', 5: 'victory-4' });
  const VICTORY_IDS = Object.freeze(['victory-1', 'victory-2', 'victory-3', 'victory-4', 'victory-5', 'victory-6', 'victory-7', 'victory-8', 'victory-9', 'victory-10']);
  const OUTFIT_SLOTS = Object.freeze(['head', 'neck', 'eyes', 'back']);

  const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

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

  function toCount(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return 0;
    return Math.max(0, Math.trunc(number));
  }

  function toIndex(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return -1;
    const index = Math.trunc(number);
    return index >= 0 && index < SPOT_COUNT ? index : -1;
  }

  function toHeroId(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return 0;
    const id = Math.trunc(number);
    return id >= 1 && id <= HERO_COUNT ? id : 0;
  }

  function pad2(value) { return String(value).padStart(2, '0'); }

  // --- значки ---

  // Разметка значка спрайта — та же, что у icon() в src/main.js.
  function icon(name) {
    return '<svg class="icon" aria-hidden="true"><use href="#' + name + '"/></svg>';
  }

  function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, ch => ESCAPES[ch]);
  }

  // Адрес спрайта из ArtData (data URI) или пустая строка — для жетонов героев и боссов.
  function artSrc(key, artData) {
    const data = artData === undefined ? (root.ChessKombat && root.ChessKombat.ArtData) : artData;
    if (!data || typeof data !== 'object' || typeof key !== 'string' || !key) return '';
    const value = Object.prototype.hasOwnProperty.call(data, key) ? data[key] : '';
    return typeof value === 'string' ? value : '';
  }

  // Спрайт врага зависит от яруса: 1 — как есть, 2 — пластилин, 3 — плюш, 4 — вязка, 5 — мультфильм.
  function bossSpriteKey(boss) {
    const species = Math.max(1, Math.trunc(Number(boss && boss.speciesId) || 1));
    const tier = Math.min(5, Math.max(1, Math.trunc(Number(boss && boss.tier) || 1)));
    return tier >= 2 ? 'boss-t' + tier + '-species-' + species : 'boss-species-' + species;
  }

  function bossArtSrc(boss, artData) {
    const key = bossSpriteKey(boss);
    const src = artSrc(key, artData);
    if (src) return src;
    const species = Math.max(1, Math.trunc(Number(boss && boss.speciesId) || 1));
    return artSrc('boss-species-' + species, artData);
  }

  // Картинка приза (трофея) — отдельный «пиксаровский» предмет за каждый слот, не портрет врага.
  function prizeSpriteKey(boss) {
    const species = Math.max(1, Math.trunc(Number(boss && boss.speciesId) || 1));
    const tier = Math.min(5, Math.max(1, Math.trunc(Number(boss && boss.tier) || 1)));
    return 'prize-t' + tier + '-species-' + species;
  }

  function prizeArtSrc(boss, artData) {
    const src = artSrc(prizeSpriteKey(boss), artData);
    if (src) return src;
    return bossArtSrc(boss, artData);
  }

  // Единственное место, которое выводит значок позиции (работа 3B-2, docs/briefs/3b2.md):
  // спрайт из ArtData → <img>; иначе цвет — рисованный кружок, эффекты/темы/советы — символы
  // спрайта, прочее — прежний запасной вариант (четыре новых эмодзи — символами, остальное — art).
  // Без artData (третий параметр не передан и ChessKombat.ArtData нет) — прежнее поведение.
  function artHtml(item, iconFn, artData) {
    const make = typeof iconFn === 'function' ? iconFn : icon;
    const art = item && typeof item.art === 'string' ? item.art : '';
    const data = artData === undefined ? (root.ChessKombat && root.ChessKombat.ArtData) : artData;
    if (data && typeof data === 'object') {
      const id = item && typeof item.id === 'string' ? item.id : '';
      let src = id && Object.prototype.hasOwnProperty.call(data, id) ? data[id] : '';
      const colorKey = item && item.cat === 'color' && /^color-\d+-(scarlet|amber|lime|azure|lilac)$/.exec(id);
      if (!src && colorKey) src = data['color-' + colorKey[1]];
      if (typeof src === 'string' && src) {
        return '<img class="icon art-img" alt="" draggable="false" src="' + escapeHtml(src) + '">';
      }
      const cat = item && typeof item.cat === 'string' ? item.cat : '';
      if (cat === 'color') {
        const rawHex = String(item.hex || '').trim();
        const hex = /^#[0-9a-f]{6}$/i.test(rawHex) ? rawHex : '#ffc23c';
        return '<i class="icon color-art" style="background:' + hex + '" aria-hidden="true"></i>';
      }
      if (cat === 'fx') return make('i-spark');
      if (cat === 'theme') return make('i-pawn');
      if (cat === 'utility') return make('i-bulb');
    }
    const symbol = Object.prototype.hasOwnProperty.call(ART_ICONS, art) ? ART_ICONS[art] : null;
    if (symbol) return make(symbol);
    return escapeHtml(art);
  }

  // --- слова ---

  function plural(count, forms) {
    const abs = Math.abs(count) % 100;
    const last = abs % 10;
    if (abs > 10 && abs < 20) return forms[2];
    if (last > 1 && last < 5) return forms[1];
    if (last === 1) return forms[0];
    return forms[2];
  }

  function coinsWord(count) { return plural(count, ['монетка', 'монетки', 'монеток']); }

  // --- точки комнаты ---

  // Индекс точки -> itemId (или null). В точке не больше одного предмета; при споре побеждает
  // первый по порядку ключей. Индексы вне 0…9 и нечисла считаются «не стоит».
  function spotMap(placed) {
    const map = new Array(SPOT_COUNT).fill(null);
    if (!isPlain(placed)) return map;
    for (const key of Object.keys(placed)) {
      if (key === '__proto__') continue;
      const index = toIndex(placed[key]);
      if (index < 0 || map[index]) continue;
      map[index] = key;
    }
    return map;
  }

  function placedFromMap(map) {
    const out = {};
    for (let index = 0; index < map.length; index++) {
      if (map[index]) out[map[index]] = index;
    }
    return out;
  }

  // Расстановка без мусора: только то, что действительно стоит на точках 0…9.
  function normalizePlaced(placed) {
    return placedFromMap(spotMap(placed));
  }

  function firstFreeSpot(placed) {
    return spotMap(placed).indexOf(null);
  }

  function roomHero(profile) {
    return toHeroId(profile && profile.roomHeroId) || toHeroId(profile && profile.heroId) || 1;
  }

  function roomOf(profile, heroId) {
    const id = toHeroId(heroId) || roomHero(profile);
    const room = profile && profile.rooms && profile.rooms[id];
    return room || { theme: ROOM_THEMES[id - 1].id, placed: {} };
  }

  function roomPlaced(profile) {
    return roomOf(profile).placed;
  }

  function withRoomPlaced(profile, placed) {
    const next = clone(profile);
    const id = roomHero(profile);
    if (!isPlain(next.rooms)) next.rooms = {};
    next.rooms[id] = Object.assign({}, roomOf(profile, id), { placed: normalizePlaced(placed) });
    return next;
  }

  function changeRoom(profile, heroId, theme) {
    const id = toHeroId(heroId);
    const fail = reason => ({ ok: false, reason: reason, profile: profile });
    if (!id) return fail('Не знаю друга.');
    if (theme !== undefined && !ROOM_THEMES.some(room => room.id === theme)) return fail('Нет такой комнаты.');
    const next = clone(profile);
    next.roomHeroId = id;
    if (!isPlain(next.rooms)) next.rooms = {};
    next.rooms[id] = Object.assign({}, roomOf(profile, id));
    if (theme !== undefined) next.rooms[id].theme = theme;
    return { ok: true, reason: '', profile: next };
  }

  function itemAtSpot(placed, index) {
    const target = toIndex(index);
    return target < 0 ? null : spotMap(placed)[target];
  }

  // --- доска славы (работа 2I) ---

  function toHallIndex(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return -1;
    const index = Math.trunc(number);
    return index >= 0 && index < HALL_SLOTS ? index : -1;
  }

  function hallKey(bossId) {
    if (typeof bossId === 'number' && Number.isFinite(bossId)) return String(Math.trunc(bossId));
    if (typeof bossId === 'string' && bossId) return bossId;
    return '';
  }

  // Индекс места 0…49 -> id босса (или null). В месте не больше одного приза;
  // индексы вне 0…49 и нечисла считаются «пусто».
  function hallMap(hall) {
    const map = new Array(HALL_SLOTS).fill(null);
    if (!isPlain(hall)) return map;
    for (const key of Object.keys(hall)) {
      if (key === '__proto__') continue;
      const index = toHallIndex(hall[key]);
      if (index < 0 || map[index]) continue;
      map[index] = key;
    }
    return map;
  }

  function hallObject(map) {
    const out = {};
    if (!Array.isArray(map)) return out;
    for (let index = 0; index < HALL_SLOTS && index < map.length; index++) {
      const key = hallKey(map[index]);
      if (key) out[key] = index;
    }
    return out;
  }

  function normalizeHall(hall) {
    return hallObject(hallMap(hall));
  }

  function firstFreeHall(hall) {
    return hallMap(hall).indexOf(null);
  }

  // Раскладка с учётом всех призов: приз, которого нет на доске, встаёт на первое свободное
  // место; чужое (не приз) с доски убирается. Призов больше 50 — лишний ждёт в trophies.
  function hallLayout(hall, trophies) {
    const map = hallMap(hall);
    const won = [];
    const source = Array.isArray(trophies) ? trophies : [];
    for (const id of source) {
      const key = hallKey(id);
      if (key && won.indexOf(key) < 0) won.push(key);
    }
    const seated = new Set(won);
    for (let index = 0; index < HALL_SLOTS; index++) {
      if (map[index] && !seated.has(map[index])) map[index] = null;
    }
    for (const key of won) {
      if (map.indexOf(key) >= 0) continue;
      const free = map.indexOf(null);
      if (free < 0) break;
      map[free] = key;
    }
    return map;
  }

  // Переставить приз: на свободное место — перенос, на занятое — обмен.
  function hallPlaceAt(hall, bossId, index) {
    const map = hallMap(hall);
    const key = hallKey(bossId);
    const fail = reason => ({ ok: false, reason: reason, hall: hallObject(map), from: -1, swapped: null });
    if (!key) return fail('Не знаю приз.');
    const target = toHallIndex(index);
    if (target < 0) return fail('Нет такого места.');
    const from = map.indexOf(key);
    if (from === target) return { ok: true, reason: '', hall: hallObject(map), from: from, swapped: null };
    const swapped = map[target];
    if (from < 0 && swapped) return fail('Место занято.');
    const next = map.slice();
    next[target] = key;
    if (from >= 0) next[from] = swapped;
    return { ok: true, reason: '', hall: hallObject(next), from: from, swapped: swapped };
  }

  // Одинаковые ли раскладки по местам (порядок ключей не важен, мусор отброшен).
  function hallSame(left, right) {
    const a = normalizeHall(left);
    const b = normalizeHall(right);
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    for (const key of keys) {
      if (a[key] !== b[key]) return false;
    }
    return true;
  }

  // Поставить предмет на точку. С точки на точку — перенос или обмен; из лотка на занятую точку —
  // прежний хозяин уезжает в лоток. Возвращает { ok, reason, placed, from, swapped }.
  function placeAt(placed, itemId, index) {
    const map = spotMap(placed);
    const fail = reason => ({ ok: false, reason: reason, placed: placedFromMap(map), from: -1, swapped: null });
    if (typeof itemId !== 'string' || !itemId) return fail('Не знаю предмет.');
    const target = toIndex(index);
    if (target < 0) return fail('Нет такой точки.');
    const from = map.indexOf(itemId);
    if (from === target) return { ok: true, reason: '', placed: placedFromMap(map), from: from, swapped: null };
    const swapped = map[target];
    const next = map.slice();
    next[target] = itemId;
    if (from >= 0) next[from] = swapped;
    return { ok: true, reason: '', placed: placedFromMap(next), from: from, swapped: swapped };
  }

  // Снять предмет с точки в лоток. Предмет, который и так не стоит, — не ошибка, просто ничего.
  function toTray(placed, itemId) {
    const map = spotMap(placed);
    const from = typeof itemId === 'string' ? map.indexOf(itemId) : -1;
    if (from < 0) return { ok: true, reason: '', placed: placedFromMap(map), from: -1 };
    const next = map.slice();
    next[from] = null;
    return { ok: true, reason: '', placed: placedFromMap(next), from: from };
  }

  function ownedCount(owned, itemId) {
    return isPlain(owned) ? toCount(owned[itemId]) : 0;
  }

  // Купленный декор, который не стоит ни на одной точке, — в порядке магазина.
  function trayItems(items, owned, placed) {
    const map = spotMap(placed);
    const list = Array.isArray(items) ? items : [];
    const out = [];
    for (const item of list) {
      if (!item || item.cat !== 'decor' || !item.place) continue;
      if (ownedCount(owned, item.id) <= 0) continue;
      if (map.indexOf(item.id) >= 0) continue;
      out.push(item);
    }
    return out;
  }

  // Еда с количеством: [{ item, count }], в порядке магазина.
  function foodItems(items, owned) {
    const list = Array.isArray(items) ? items : [];
    const out = [];
    for (const item of list) {
      if (!item || item.cat !== 'food') continue;
      const count = ownedCount(owned, item.id);
      if (count > 0) out.push({ item: item, count: count });
    }
    return out;
  }

  // --- копилка-мечта ---

  function dreamText(profile, item) {
    const coins = isPlain(profile) ? toCount(profile.coins) : 0;
    if (!item) return 'Выбери мечту';
    const price = Math.max(0, Math.floor(Number(item.price) || 0));
    if (coins >= price) return 'Хватает! В магазин';
    const left = price - coins;
    return 'Ещё ' + left + ' ' + coinsWord(left);
  }

  // Всё, что нужно нарисовать в копилке: { item, coins, price, ratio, percent, left, enough, text }.
  function dreamInfo(profile, item) {
    const coins = isPlain(profile) ? toCount(profile.coins) : 0;
    const price = item ? Math.max(0, Math.floor(Number(item.price) || 0)) : 0;
    const ratio = item && price > 0 ? Math.min(1, coins / price) : (item ? 1 : 0);
    return {
      item: item || null,
      coins: coins,
      price: price,
      ratio: ratio,
      percent: Math.round(ratio * 100),
      left: item ? Math.max(0, price - coins) : 0,
      enough: !!item && coins >= price,
      text: dreamText(profile, item)
    };
  }

  // Из чего можно выбрать мечту: ещё не купленные позиции, сначала дешевле.
  // Кандидаты мечты: некупленное, по цене. Цвета — только текущего героя: у каждого героя
  // свой набор из пяти, иначе в списке четыре одинаковых «Алых».
  function dreamCandidates(items, owned, heroId) {
    const hero = Number(heroId);
    const list = Array.isArray(items) ? items : [];
    const out = [];
    for (const item of list) {
      if (!item || typeof item.id !== 'string' || !item.id) continue;
      if (item.cat === 'color' && Number.isFinite(hero) && Number(item.heroId) !== hero) continue;
      if (ownedCount(owned, item.id) > 0) continue;
      out.push(item);
    }
    return out
      .map((item, order) => ({ item: item, order: order }))
      .sort((a, b) => (Math.floor(Number(a.item.price) || 0) - Math.floor(Number(b.item.price) || 0)) || (a.order - b.order))
      .map(entry => entry.item);
  }

  // Сброс мечты после покупки: профиль не меняется, если мечта другая.
  function afterPurchase(profile, itemId) {
    const source = isPlain(profile) ? profile : {};
    if (!source.dream || source.dream !== itemId) return { profile: source, cleared: false };
    const next = clone(source);
    next.dream = null;
    return { profile: next, cleared: true };
  }

  // --- эффекты сокрушения короля после мата ---

  function isVictoryItem(item) {
    return !!item && item.cat === 'utility' && item.kind === 'victory' && VICTORY_IDS.indexOf(item.id) >= 0;
  }

  function victoryItems(items) {
    const list = Array.isArray(items) ? items : [];
    return list.filter(isVictoryItem);
  }

  function nativeVictory(heroId) {
    const id = toHeroId(heroId);
    return id ? VICTORY_BY_HERO[id] : '';
  }

  // Эффект героя: родной всегда доступен, купленный — любому герою. Чужой некупленный не активен.
  function getVictory(profile, heroId) {
    const id = toHeroId(heroId);
    if (!id) return '';
    const stored = isPlain(profile) && isPlain(profile.victory) && typeof profile.victory[id] === 'string' ? profile.victory[id] : '';
    const native = VICTORY_BY_HERO[id];
    if (!stored || VICTORY_IDS.indexOf(stored) < 0) return native;
    if (stored === native || isOwned(profile, stored)) return stored;
    return native;
  }

  function victoryState(profile, heroId, item) {
    const id = toHeroId(heroId);
    const valid = isVictoryItem(item);
    const native = valid && !!id && Number(item.heroId) === id;
    const owned = valid && isOwned(profile, item.id);
    const selected = valid && !!id && getVictory(profile, id) === item.id;
    return {
      native: native, owned: owned, selected: selected, available: native || owned,
      tag: selected ? 'Выбран' : native ? 'Свой' : owned ? 'Куплено' : ''
    };
  }

  // Применить эффект к герою: родной — можно сразу, покупной — только если он куплен.
  function useVictory(profile, heroId, item) {
    const source = isPlain(profile) ? profile : {};
    const id = toHeroId(heroId);
    const fail = reason => ({ ok: false, reason: reason, profile: source, changed: false, heroId: id, itemId: item && item.id || '' });
    if (!id) return fail('Не знаю героя.');
    if (!isVictoryItem(item)) return fail('Не знаю эффект.');
    if (Number(item.heroId) !== id && !isOwned(source, item.id)) return fail('Сначала купи эффект.');
    const next = clone(source);
    if (!isPlain(next.victory)) next.victory = {};
    const current = getVictory(source, id);
    next.victory[id] = item.id;
    return { ok: true, reason: '', profile: next, changed: current !== item.id, heroId: id, itemId: item.id };
  }

  // --- что делает покупка каждой категории ---

  function outfitOf(profile, heroId) {
    if (!isPlain(profile.outfits)) profile.outfits = {};
    if (!isPlain(profile.outfits[heroId])) profile.outfits[heroId] = {};
    return profile.outfits[heroId];
  }

  // Описание последствия покупки (без изменения профиля).
  function purchaseEffect(profile, item) {
    const source = isPlain(profile) ? profile : {};
    const cat = item && typeof item.cat === 'string' ? item.cat : '';
    const id = item && typeof item.id === 'string' ? item.id : '';
    if (cat === 'decor') return { kind: 'place', itemId: id, spot: firstFreeSpot(roomPlaced(source)) };
    if (cat === 'wardrobe') {
      const heroId = toHeroId(source.heroId) || 1;
      const slot = OUTFIT_SLOTS.indexOf(item.slot) >= 0 ? item.slot : null;
      return { kind: 'wear', itemId: id, heroId: heroId, slot: slot };
    }
    if (cat === 'color') {
      const heroId = toHeroId(item.heroId);
      return { kind: 'paint', itemId: id, heroId: heroId, hue: Number(item.hue) || 0, applies: heroId > 0 && heroId === toHeroId(source.heroId) };
    }
    if (cat === 'food') return { kind: 'stock', itemId: id };
    if (cat === 'theme') return { kind: 'setting', itemId: id, key: 'boardTheme', value: id };
    if (cat === 'fx') {
      const key = Object.prototype.hasOwnProperty.call(FX_KEYS, item.kind) ? FX_KEYS[item.kind] : null;
      return { kind: 'setting', itemId: id, key: key, value: id };
    }
    if (cat === 'utility') {
      if (item.kind === 'victory') return { kind: 'victory', itemId: id, heroId: toHeroId(source.heroId) || 1 };
      return { kind: 'advice', itemId: id, slotIndex: toCount(item.slotIndex) };
    }
    return { kind: 'none', itemId: id };
  }

  // Профиль после покупки: декор — на первую свободную точку (нет свободных — в лоток),
  // вещь — на героя profile.heroId, цвет — если он героя profile.heroId, тема и эффекты — в настройки.
  // Еда и слоты советов здесь ничего не делают: количество и adviceSlots уже учёл Progress.purchase.
  function applyPurchase(profile, item) {
    const source = isPlain(profile) ? profile : {};
    const effect = purchaseEffect(source, item);
    const next = clone(source);
    let changed = false;

    if (effect.kind === 'place' && effect.spot >= 0 && spotMap(roomPlaced(next)).indexOf(effect.itemId) < 0) {
      const placed = Object.assign({}, roomPlaced(next), { [effect.itemId]: effect.spot });
      next.rooms = withRoomPlaced(next, placed).rooms;
      changed = true;
    } else if (effect.kind === 'wear' && effect.slot) {
      outfitOf(next, effect.heroId)[effect.slot] = effect.itemId;
      changed = true;
    } else if (effect.kind === 'paint' && effect.applies) {
      outfitOf(next, effect.heroId).color = effect.itemId;
      changed = true;
    } else if (effect.kind === 'setting' && effect.key) {
      if (!isPlain(next.settings)) next.settings = {};
      next.settings[effect.key] = effect.value;
      changed = true;
    } else if (effect.kind === 'victory' && effect.heroId) {
      if (!isPlain(next.victory)) next.victory = {};
      next.victory[effect.heroId] = effect.itemId;
      changed = true;
    }

    const dream = afterPurchase(next, effect.itemId);
    if (dream.cleared) {
      next.dream = null;
      effect.dreamCleared = true;
      changed = true;
    }

    return { profile: next, effect: effect, changed: changed };
  }

  // --- наряд героя: гардероб и перекраска (работа 2C-2) ---

  // Посадка вещей на героя: x/y — центр в процентах поля жетона, w — ширина в процентах.
  // Для каждого героя свои ориентиры головы, глаз, шеи и спины; у вещей — поправки по форме.
  const WORN_BASE = Object.freeze({
    1: Object.freeze({ head: [50, 12, 37], eyes: [50, 38, 47], neck: [50, 55, 27], back: [50, 55, 78] }),
    2: Object.freeze({ head: [50, 11, 36], eyes: [49, 29, 50], neck: [50, 44, 28], back: [50, 54, 80] }),
    3: Object.freeze({ head: [50, 11, 37], eyes: [51, 29, 45], neck: [51, 47, 27], back: [50, 56, 80] }),
    4: Object.freeze({ head: [47, 10, 36], eyes: [43, 34, 44], neck: [43, 45, 26], back: [46, 55, 80] }),
    5: Object.freeze({ head: [49, 9, 36], eyes: [47, 43, 60], neck: [48, 63, 25], back: [50, 60, 76] })
  });
  const WORN_ADJUST = Object.freeze({
    'wardrobe-head-1': [0, 0.5, 1.03], 'wardrobe-head-2': [0, 1.5, 1.14], 'wardrobe-head-3': [1, 1.5, 0.96],
    'wardrobe-head-4': [0, 1, 0.96], 'wardrobe-head-5': [0, -1, 0.72], 'wardrobe-head-6': [0, 1, 0.95], 'wardrobe-head-7': [0, 3, 0.98],
    'wardrobe-neck-1': [0, 0, 1], 'wardrobe-neck-2': [0, 0, 1.12], 'wardrobe-neck-3': [0, 5, 0.48], 'wardrobe-neck-4': [0, -1, 1.10],
    'wardrobe-eyes-1': [0, 0, 1], 'wardrobe-eyes-2': [0, 0, 1.02], 'wardrobe-eyes-3': [15, 6, 0.66],
    'wardrobe-back-1': [0, 0, 1.20], 'wardrobe-back-2': [0, 1, 1.24], 'wardrobe-back-3': [0, 0, 1.22],
    'wardrobe-back-4': [0, 1, 1.22], 'wardrobe-back-5': [0, -4, 1.38], 'wardrobe-back-6': [0, -5, 1.42]
  });

  function roundFit(value) {
    return Math.round(value * 100) / 100;
  }

  // Геометрия надетой вещи для конкретного героя. Спина рисуется под героем, остальное — поверх.
  function wornFit(heroId, item) {
    const hero = toHeroId(heroId) || 1;
    const slot = item && OUTFIT_SLOTS.indexOf(item.slot) >= 0 ? item.slot : 'head';
    const base = WORN_BASE[hero][slot];
    const adjust = item && WORN_ADJUST[item.id] ? WORN_ADJUST[item.id] : [0, 0, 1];
    return {
      heroId: hero, slot: slot, layer: slot === 'back' ? 'back' : 'front',
      x: roundFit(base[0] + adjust[0]), y: roundFit(base[1] + adjust[1]), w: roundFit(base[2] * adjust[2])
    };
  }

  // Наряд героя без мусора: { head, neck, eyes, back, color } — только строковые значения.
  function getOutfit(profile, heroId) {
    const source = isPlain(profile) && isPlain(profile.outfits) ? profile.outfits[toHeroId(heroId)] : null;
    const out = {};
    if (!isPlain(source)) return out;
    for (const slot of OUTFIT_SLOTS) {
      if (typeof source[slot] === 'string' && source[slot]) out[slot] = source[slot];
    }
    if (typeof source.color === 'string' && source.color) out.color = source.color;
    return out;
  }

  function nextOutfits(profile, heroId) {
    const next = clone(profile);
    if (!isPlain(next.outfits)) next.outfits = {};
    if (!isPlain(next.outfits[heroId])) next.outfits[heroId] = {};
    return next;
  }

  // Надеть или снять вещь: тап по надетой — снять, по любой другой — надеть.
  // Возвращает { ok, reason, profile, changed, worn, slot, itemId }; входной профиль не меняется.
  function wear(profile, heroId, item) {
    const source = isPlain(profile) ? profile : {};
    const id = toHeroId(heroId);
    const slot = item && OUTFIT_SLOTS.indexOf(item.slot) >= 0 ? item.slot : '';
    const itemId = item && typeof item.id === 'string' ? item.id : '';
    const fail = reason => ({ ok: false, reason: reason, profile: source, changed: false, worn: false, slot: slot, itemId: itemId });
    if (!id) return fail('Не знаю героя.');
    if (!slot || !itemId) return fail('Не знаю вещь.');

    const worn = getOutfit(source, id)[slot] !== itemId;
    const next = nextOutfits(source, id);
    if (worn) next.outfits[id][slot] = itemId;
    else delete next.outfits[id][slot];
    return { ok: true, reason: '', profile: next, changed: true, worn: worn, slot: slot, itemId: itemId };
  }

  // Цвет героя: 'base' (или пусто) — свой цвет, ключ удаляется; иначе ID позиции.
  function paint(profile, heroId, colorId) {
    const source = isPlain(profile) ? profile : {};
    const id = toHeroId(heroId);
    const value = typeof colorId === 'string' && colorId && colorId !== 'base' ? colorId : '';
    if (!id) return { ok: false, reason: 'Не знаю героя.', profile: source, changed: false, color: '' };

    const next = nextOutfits(source, id);
    if (value) next.outfits[id].color = value;
    else delete next.outfits[id].color;
    return { ok: true, reason: '', profile: next, changed: true, color: value };
  }

  // Градусы hue-rotate для цвета: 0 — свой цвет героя.
  function colorHue(item) {
    return item && item.cat === 'color' && Number.isFinite(Number(item.hue)) ? Number(item.hue) : 0;
  }

  function parseHex(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }

  function hexHue(hex) {
    const rgb = parseHex(hex);
    if (!rgb) return null;
    const r = rgb.r / 255; const g = rgb.g / 255; const b = rgb.b / 255;
    const max = Math.max(r, g, b); const min = Math.min(r, g, b); const span = max - min;
    if (!span) return null;
    let h;
    if (max === r) h = ((g - b) / span) % 6;
    else if (max === g) h = (b - r) / span + 2;
    else h = (r - g) / span + 4;
    return (h * 60 + 360) % 360;
  }

  // Поворот от собственного цвета героя к целевому цвету покупки.
  function colorRotation(item, baseHex) {
    if (!item || item.cat !== 'color') return 0;
    const target = hexHue(item.hex); const base = hexHue(baseHex);
    if (target === null || base === null) return colorHue(item);
    let delta = (target - base + 360) % 360;
    if (delta > 180) delta -= 360;
    return Math.round(delta);
  }

  // Вещи одного слота гардероба в порядке магазина.
  function wardrobeItems(items, slot) {
    const list = Array.isArray(items) ? items : [];
    return list.filter(item => item && item.cat === 'wardrobe' && item.slot === slot);
  }

  // Пять покупаемых цветов одного героя в порядке магазина.
  function heroColors(items, heroId) {
    const list = Array.isArray(items) ? items : [];
    return list.filter(item => item && item.cat === 'color' && toHeroId(item.heroId) === toHeroId(heroId));
  }

  function isOwned(profile, itemId) {
    return isPlain(profile) && ownedCount(profile.owned, itemId) > 0;
  }

  // --- магазин: карточка и подтверждение ---

  // Свои непродовольственные позиции помечены «Куплено», еда показывает количество.
  // С 3E продаются все 100 позиций: эффекты (салюты, следы, финалы) рисует src/fx/fx.js,
  // темы доски с 3C сразу меняют клетки. Метка «Скоро» больше никому не ставится;
  // функция оставлена в контракте BaseModel и всегда возвращает false (shopCard отдаёт soon: false).
  function isSoon() {
    return false;
  }

  // Настройка, которой управляет купленный товар: тема доски или эффект боя.
  function settingOf(item) {
    if (!item) return null;
    if (item.cat === 'theme') return { key: 'boardTheme', off: 'confetti', value: item.id };
    if (item.cat === 'fx' && Object.prototype.hasOwnProperty.call(FX_KEYS, item.kind)) {
      return { key: FX_KEYS[item.kind], off: null, value: item.id };
    }
    return null;
  }

  function settingState(profile, item) {
    const setting = settingOf(item);
    if (!setting) return null;
    const owned = isOwned(profile, item.id);
    const current = isPlain(profile) && isPlain(profile.settings) ? profile.settings[setting.key] : setting.off;
    return {
      owned: owned,
      selected: owned && current === setting.value,
      defaultTheme: setting.key === 'boardTheme'
    };
  }

  // Клик по уже купленному оформлению: выбрать его или вернуть обычный вид.
  function toggleSetting(profile, item) {
    const setting = settingOf(item);
    const state = settingState(profile, item);
    const fail = reason => ({ ok: false, reason: reason, profile: profile, changed: false, active: false });
    if (!setting) return fail('Это не оформление.');
    if (!state.owned) return fail('Это ещё не куплено.');
    const next = clone(profile);
    if (!isPlain(next.settings)) next.settings = {};
    const active = !state.selected;
    next.settings[setting.key] = active ? setting.value : setting.off;
    return {
      ok: true,
      reason: '',
      profile: next,
      changed: next.settings[setting.key] !== (isPlain(profile) && isPlain(profile.settings) ? profile.settings[setting.key] : setting.off),
      active: active
    };
  }

  function shopCard(profile, item) {
    const count = isPlain(profile) ? ownedCount(profile.owned, item && item.id) : 0;
    const repeatable = !!item && (item.repeatable === true || item.cat === 'food');
    const soon = isSoon(item);
    return {
      owned: count > 0,
      count: count,
      repeatable: repeatable,
      soon: soon,
      tag: soon ? 'Скоро' : count > 0 ? (repeatable ? 'Есть: ' + count : 'Куплено') : ''
    };
  }

  // Подтверждение покупки: «Купить: N монеток» — не длиннее трёх слов (работа 2H, F-8).
  // Название позиции остаётся на карточке и в aria-label.
  function confirmText(item) {
    const price = Math.max(0, Math.floor(Number(item && item.price) || 0));
    return 'Купить: ' + price + ' ' + plural(price, ['монетку', 'монетки', 'монеток']);
  }

  // --- кормление ---

  // Календарный день устройства: 'YYYY-MM-DD'.
  function today(value) {
    const date = value instanceof Date ? value : new Date(value === undefined || value === null ? Date.now() : Number(value));
    const safe = Number.isFinite(date.getTime()) ? date : new Date();
    return safe.getFullYear() + '-' + pad2(safe.getMonth() + 1) + '-' + pad2(safe.getDate());
  }

  function isFed(profile, heroId, day) {
    return !!isPlain(profile) && !!isPlain(profile.fed) && profile.fed[heroId] === day;
  }

  // Покормить: списывает одну единицу еды и отмечает героя сытым на день.
  // Возвращает { ok, code, reason, profile }; при отказе профиль тот же.
  function feed(profile, foodId, heroId, day) {
    const source = isPlain(profile) ? profile : {};
    const fail = (code, reason) => ({ ok: false, code: code, reason: reason, profile: source });
    if (typeof foodId !== 'string' || !foodId) return fail('no-food', 'Такой еды нет.');
    if (!toHeroId(heroId)) return fail('no-hero', 'Не знаю героя.');
    if (ownedCount(source.owned, foodId) <= 0) return fail('no-food', 'Такой еды нет.');
    if (isFed(source, heroId, day)) return fail('full', 'Уже сыт сегодня.');

    const next = clone(source);
    if (!isPlain(next.owned)) next.owned = {};
    if (!isPlain(next.fed)) next.fed = {};
    const left = ownedCount(next.owned, foodId) - 1;
    if (left > 0) next.owned[foodId] = left;
    else delete next.owned[foodId];
    next.fed[heroId] = day;
    return { ok: true, code: '', reason: '', profile: next };
  }

  // --- живой корм (работа 2I) ---

  // Кто съест корм: герой, над которым отпустили, иначе тот, кто идёт в бой; запасной — первый.
  function foodTarget(profile, heroId) {
    const explicit = toHeroId(heroId);
    if (explicit) return explicit;
    const active = isPlain(profile) ? toHeroId(profile.heroId) : 0;
    return active || 1;
  }

  // Положить корм в список живых. Сверх лимита самый старый возвращается в лоток (evicted).
  function addLiveFood(list, entry, max) {
    const limit = Math.max(1, Math.trunc(Number(max)) || LIVE_FOOD_MAX);
    const next = Array.isArray(list) ? list.slice() : [];
    next.push(entry);
    let evicted = null;
    while (next.length > limit) {
      const old = next.shift();
      if (!evicted) evicted = old;
    }
    return { list: next, evicted: evicted };
  }

  // Убрать живой корм из списка (вернуть в лоток, съесть, уйти с Базы). Вход не меняется.
  function dropLiveFood(list, id) {
    const source = Array.isArray(list) ? list : [];
    const next = [];
    let removed = null;
    for (const entry of source) {
      if (!removed && entry && typeof entry === 'object' && entry.id === id) {
        removed = entry;
        continue;
      }
      next.push(entry);
    }
    return { list: next, removed: removed };
  }

  // Съесть живой корм: кто ест, списание, «уже сыт» — те же правила, что у feed().
  function eatLive(profile, foodId, heroId, day) {
    const source = isPlain(profile) ? profile : {};
    const target = foodTarget(source, heroId);
    const result = feed(source, foodId, target, day);
    return { ok: result.ok, code: result.code, reason: result.reason, profile: result.profile, heroId: target };
  }

  // --- расширенные блюда: общие правила (после MVP) ---

  // Вид механики позиции еды: 'base' — живой корм, иначе одно из расширенных блюд.
  function foodKind(item) {
    const kind = isPlain(item) ? item.foodKind : '';
    return MEAL_KINDS.indexOf(kind) >= 0 ? kind : 'base';
  }

  // Кто ещё не ел сегодня — их и угощают расширенные блюда.
  function hungryHeroes(profile, day) {
    const out = [];
    for (let id = 1; id <= HERO_COUNT; id++) {
      if (!isFed(profile, id, day)) out.push(id);
    }
    return out;
  }

  function heroPointList(heroPoints) {
    const list = [];
    if (Array.isArray(heroPoints)) {
      for (const entry of heroPoints) {
        if (!isPlain(entry)) continue;
        const id = toHeroId(entry.id);
        if (id) list.push({ id: id, x: Number(entry.x), y: Number(entry.y) });
      }
    } else if (isPlain(heroPoints)) {
      for (const key of Object.keys(heroPoints)) {
        const entry = heroPoints[key];
        const id = toHeroId(key);
        if (id && isPlain(entry)) list.push({ id: id, x: Number(entry.x), y: Number(entry.y) });
      }
    }
    return list;
  }

  // Ближайший герой к точке (при равном расстоянии — с меньшим id). allowedIds — кого можно выбирать.
  function nearestHero(point, heroPoints, allowedIds) {
    if (!isPlain(point)) return 0;
    const x = Number(point.x);
    const y = Number(point.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return 0;
    let allowed = null;
    if (Array.isArray(allowedIds)) {
      allowed = {};
      for (const raw of allowedIds) {
        const id = toHeroId(raw);
        if (id) allowed[id] = true;
      }
    }
    let best = 0;
    let bestDist = Infinity;
    for (const hero of heroPointList(heroPoints)) {
      if (!Number.isFinite(hero.x) || !Number.isFinite(hero.y)) continue;
      if (allowed && !allowed[hero.id]) continue;
      const dx = hero.x - x;
      const dy = hero.y - y;
      const dist = dx * dx + dy * dy;
      if (dist < bestDist - 1e-9 || (Math.abs(dist - bestDist) <= 1e-9 && (!best || hero.id < best))) {
        best = hero.id;
        bestDist = dist;
      }
    }
    return best;
  }

  // Раздача порций по точкам приземления: каждая точка — ближайшему герою из allowedIds.
  // Возвращает { heroId: сколько досталось }; нулевых героев в ответе нет.
  function assignMeal(points, heroPoints, allowedIds) {
    const counts = {};
    const allowed = Array.isArray(allowedIds) ? allowedIds.map(toHeroId).filter(Boolean) : null;
    if (allowed && !allowed.length) return counts;
    const list = Array.isArray(points) ? points : [];
    for (const point of list) {
      const id = nearestHero(point, heroPoints, allowed);
      if (id) counts[id] = (counts[id] || 0) + 1;
    }
    return counts;
  }

  // Сколько мандаринок высыпать: 12…15 — по случайному числу random() в [0, 1).
  function mandarinCount(random) {
    const raw = typeof random === 'function' ? Number(random()) : Math.random();
    const r = Number.isFinite(raw) ? Math.min(0.999999999, Math.max(0, raw)) : 0;
    return MANDARIN_MIN + Math.floor(r * (MANDARIN_MAX - MANDARIN_MIN + 1));
  }

  // Шаг баллистики конфеты/мандаринки: гравитация, отражение от стен с потерей скорости, пол.
  // ball: { x, y, vx, vy, r, bounced?, rest? } — меняется на месте; возвращает тот же объект.
  function stepBallistic(ball, dt, bounds, options) {
    if (!isPlain(ball) || !isPlain(bounds)) return ball;
    const step = Number(dt);
    if (!Number.isFinite(step) || step <= 0) return ball;
    const opts = isPlain(options) ? options : {};
    const gravity = Number.isFinite(Number(opts.gravity)) ? Number(opts.gravity) : 1200;
    const wallRest = Number.isFinite(Number(opts.wallRest)) ? Number(opts.wallRest) : 0.6;
    const floorRest = Number.isFinite(Number(opts.floorRest)) ? Number(opts.floorRest) : 0.35;
    const r = Math.max(0, Number(ball.r) || 0);
    const minX = Number(bounds.minX) + r;
    const maxX = Number(bounds.maxX) - r;
    const minY = Number(bounds.minY) + r;
    const maxY = Number(bounds.maxY) - r;
    let x = Number(ball.x) || 0;
    let y = Number(ball.y) || 0;
    let vx = Number(ball.vx) || 0;
    let vy = Number(ball.vy) || 0;
    let bounced = false;
    let wallHit = false;
    vy += gravity * step;
    x += vx * step;
    y += vy * step;
    if (minX <= maxX) {
      if (x < minX) { x = minX; vx = Math.abs(vx) * wallRest; bounced = true; wallHit = true; }
      else if (x > maxX) { x = maxX; vx = -Math.abs(vx) * wallRest; bounced = true; wallHit = true; }
    }
    if (minY <= maxY) {
      if (y < minY) { y = minY; vy = Math.abs(vy) * wallRest; bounced = true; wallHit = true; }
      else if (y > maxY) {
        y = maxY;
        if (vy > 45) { vy = -vy * floorRest; bounced = true; }
        else { vy = 0; vx *= 0.75; }
      }
    }
    const onFloor = maxY >= minY && y >= maxY - 0.01;
    if (onFloor && Math.abs(vy) < 45) {
      vy = 0;
      vx *= Math.pow(0.02, step);
      if (Math.abs(vx) < 6) vx = 0;
    }
    ball.x = x;
    ball.y = y;
    ball.vx = vx;
    ball.vy = vy;
    ball.bounced = !!ball.bounced || bounced;
    ball.wall = !!ball.wall || wallHit;
    ball.rest = onFloor && vy === 0 && vx === 0;
    return ball;
  }

  // Общее блюдо на нескольких героев: списывается одна порция, сытыми становятся те,
  // кто ещё не ел сегодня; уже сытые попадают в full и еду не трогают.
  function shareMeal(profile, foodId, heroIds, day) {
    const source = isPlain(profile) ? profile : {};
    const fail = (code, reason, full) => ({ ok: false, code: code, reason: reason, profile: source, fed: [], full: full || [], served: 0 });
    if (typeof foodId !== 'string' || !foodId) return fail('no-food', 'Такой еды нет.');
    if (ownedCount(source.owned, foodId) <= 0) return fail('no-food', 'Такой еды нет.');
    const list = [];
    if (Array.isArray(heroIds)) {
      for (const raw of heroIds) {
        const id = toHeroId(raw);
        if (id && list.indexOf(id) < 0) list.push(id);
      }
    }
    if (!list.length) return fail('no-hero', 'Не знаю героя.');
    const fed = [];
    const full = [];
    for (const id of list) {
      if (isFed(source, id, day)) full.push(id);
      else fed.push(id);
    }
    if (!fed.length) return fail('full', 'Уже сыты сегодня.', full);
    const next = clone(source);
    if (!isPlain(next.owned)) next.owned = {};
    if (!isPlain(next.fed)) next.fed = {};
    const left = ownedCount(next.owned, foodId) - 1;
    if (left > 0) next.owned[foodId] = left;
    else delete next.owned[foodId];
    for (const id of fed) next.fed[id] = day;
    return { ok: true, code: '', reason: '', profile: next, fed: fed, full: full, served: fed.length };
  }

  // --- реакции ---

  // Виды чередуются по кругу: счётчик — сколько раз уже показывали.
  function nextReaction(kinds, counter) {
    const list = Array.isArray(kinds) && kinds.length ? kinds : HERO_REACTIONS;
    const n = Math.max(0, Math.trunc(Number(counter) || 0));
    return list[n % list.length];
  }

  const BaseModel = Object.freeze({
    SPOT_COUNT: SPOT_COUNT,
    HERO_COUNT: HERO_COUNT,
    HALL_SLOTS: HALL_SLOTS,
    LIVE_FOOD_MAX: LIVE_FOOD_MAX,
    EAT_DELAY: EAT_DELAY,
    MEAL_KINDS: MEAL_KINDS,
    CANDY_COUNT: CANDY_COUNT,
    MANDARIN_MIN: MANDARIN_MIN,
    MANDARIN_MAX: MANDARIN_MAX,
    HERO_REACTIONS: HERO_REACTIONS,
    TROPHY_REACTIONS: TROPHY_REACTIONS,
    OUTFIT_SLOTS: OUTFIT_SLOTS,
    VICTORY_BY_HERO: VICTORY_BY_HERO,
    VICTORY_IDS: VICTORY_IDS,
    ART_ICONS: ART_ICONS,
    icon: icon,
    escapeHtml: escapeHtml,
    artSrc: artSrc,
    bossSpriteKey: bossSpriteKey,
    bossArtSrc: bossArtSrc,
    prizeSpriteKey: prizeSpriteKey,
    prizeArtSrc: prizeArtSrc,
    artHtml: artHtml,
    plural: plural,
    coinsWord: coinsWord,
    ROOM_THEMES: ROOM_THEMES,
    roomHero: roomHero,
    roomOf: roomOf,
    roomPlaced: roomPlaced,
    withRoomPlaced: withRoomPlaced,
    changeRoom: changeRoom,
    spotMap: spotMap,
    normalizePlaced: normalizePlaced,
    firstFreeSpot: firstFreeSpot,
    itemAtSpot: itemAtSpot,
    hallMap: hallMap,
    hallObject: hallObject,
    normalizeHall: normalizeHall,
    firstFreeHall: firstFreeHall,
    hallLayout: hallLayout,
    hallPlaceAt: hallPlaceAt,
    hallSame: hallSame,
    placeAt: placeAt,
    toTray: toTray,
    ownedCount: ownedCount,
    trayItems: trayItems,
    foodItems: foodItems,
    dreamText: dreamText,
    dreamInfo: dreamInfo,
    dreamCandidates: dreamCandidates,
    afterPurchase: afterPurchase,
    purchaseEffect: purchaseEffect,
    applyPurchase: applyPurchase,
    getOutfit: getOutfit,
    WORN_BASE: WORN_BASE,
    WORN_ADJUST: WORN_ADJUST,
    wornFit: wornFit,
    wear: wear,
    paint: paint,
    colorHue: colorHue,
    colorRotation: colorRotation,
    wardrobeItems: wardrobeItems,
    heroColors: heroColors,
    isVictoryItem: isVictoryItem,
    victoryItems: victoryItems,
    nativeVictory: nativeVictory,
    getVictory: getVictory,
    victoryState: victoryState,
    useVictory: useVictory,
    isOwned: isOwned,
    isSoon: isSoon,
    shopCard: shopCard,
    settingOf: settingOf,
    settingState: settingState,
    toggleSetting: toggleSetting,
    confirmText: confirmText,
    today: today,
    isFed: isFed,
    feed: feed,
    foodTarget: foodTarget,
    addLiveFood: addLiveFood,
    dropLiveFood: dropLiveFood,
    eatLive: eatLive,
    foodKind: foodKind,
    hungryHeroes: hungryHeroes,
    nearestHero: nearestHero,
    assignMeal: assignMeal,
    mandarinCount: mandarinCount,
    stepBallistic: stepBallistic,
    shareMeal: shareMeal,
    nextReaction: nextReaction
  });

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.BaseModel = BaseModel;
  if (typeof module !== 'undefined') module.exports = BaseModel;
})(globalThis);
