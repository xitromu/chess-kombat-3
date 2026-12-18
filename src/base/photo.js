(function(root) {
  'use strict';
  // Фото — работа 2C-2 (docs/briefs/2c.md, docs/ARCH-2.md §9); спрайты — 3B-2.
  // Открытка 1200×800 на холсте: фон комнаты, полка с трофеями, герои, предметы, надпись.
  // Спрайты героев, трофеев и вещей (ArtData) рисуются, когда загрузились; до загрузки и без них —
  // прежняя векторная отрисовка. Эмодзи на холст не пишем.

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

  const WIDTH = 1200;
  const HEIGHT = 800;
  const INK = '#1d2b3a';
  const PAPER = '#fff3d6';
  const CARD = '#fffdf6';
  const SKY_TOP = '#cfeeff';
  const SKY_BOTTOM = '#e9f7ff';
  const FLOOR_LIGHT = '#ffe9b0';
  const FLOOR_DARK = '#3f9c8f';
  const CAPTION = 'Волшебные шахматы 3';
  const PALETTE = ['#ff5a47', '#ffc23c', '#27b376', '#2f8ff0', '#ff7eb0', '#8a5cf6', '#e39a12', '#2fb7a5'];
  const BOSS_COLORS = ['#8a5cf6', '#27b376', '#ff5a47', '#2f8ff0', '#ffc23c', '#ff7eb0', '#7a8c99', '#b98cff', '#2fb7a5', '#e39a12'];

  // Места, где на холсте лежат части наряда героя (в координатах жетона 100×120).
  const WORN_PLACES = Object.freeze({ head: [50, 8], eyes: [50, 36], neck: [50, 70], back: [92, 62] });
  // Десять точек комнаты — те же проценты, что в src/css/base.css.
  const SPOT_POINTS = Object.freeze([
    [12, 10], [31, 9], [50, 11], [69, 9], [88, 10],
    [12, 34], [31, 36], [50, 33], [69, 36], [88, 34]
  ]);

  const FRAME = Object.freeze({ left: 24, top: 24, width: 1152, height: 752 });
  const SHELF = Object.freeze({ left: 24, top: 24, width: 1152, height: 126 });
  const ROOM = Object.freeze({ left: 24, top: 162, width: 1152, height: 494 });
  const CAPTION_Y = 728;

  function hash(text) {
    let value = 0;
    const source = String(text || '');
    for (let i = 0; i < source.length; i++) value = (value * 31 + source.charCodeAt(i)) >>> 0;
    return value;
  }

  function roundRect(ctx, x, y, width, height, radius) {
    const r = Math.min(radius, width / 2, height / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + width - r, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + r);
    ctx.lineTo(x + width, y + height - r);
    ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
    ctx.lineTo(x + r, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  class Photo {
    constructor(options) {
      const opts = options || {};
      this.store = opts.store || null;
      this.audio = opts.audio || null;
      this.doc = opts.doc || root.document || null;
      this.shop = opts.shop || dependency('Shop', '../../shop.js');
      this.bosses = opts.bosses || dependency('Bosses', '../../bosses.js');
      this.heroes = Array.isArray(opts.heroes) && opts.heroes.length
        ? opts.heroes
        : [{ id: 1, name: 'Герой', color: '#ffb238' }];
      this.now = typeof opts.now === 'function' ? opts.now : function() { return new Date(); };

      this.lastFile = '';
      this.images = new Map();   // ключ спрайта → { img, ok }
      this.bind();
    }

    // --- спрайты (работа 3B-2) ---

    // Загруженная картинка спрайта или null. Первый вызов запускает загрузку из ArtData;
    // когда картинка готова, открытка перерисовывается (пока не загрузилась — вектор).
    imageFor(key) {
      if (!key) return null;
      const cached = this.images.get(key);
      if (cached) return cached.ok ? cached.img : null;
      const src = Model.artSrc(key);
      if (!src || typeof root.Image !== 'function') return null;
      const img = new root.Image();
      const entry = { img: img, ok: false };
      this.images.set(key, entry);
      img.onload = () => {
        entry.ok = (img.naturalWidth || img.width) > 0;
        this.redraw();
      };
      img.onerror = () => { entry.ok = false; };
      img.src = src;
      if (img.complete && (img.naturalWidth || img.width) > 0) entry.ok = true;
      return entry.ok ? img : null;
    }

    redraw() {
      if (!this.dialog || !this.dialog.open) return;
      this.draw();
    }

    // Вписать картинку в прямоугольник без искажений (object-fit: contain).
    drawFit(ctx, img, x, y, width, height) {
      const iw = img.naturalWidth || img.width;
      const ih = img.naturalHeight || img.height;
      if (!iw || !ih) return false;
      const scale = Math.min(width / iw, height / ih);
      const w = iw * scale;
      const h = ih * scale;
      ctx.drawImage(img, x + (width - w) / 2, y + (height - h) / 2, w, h);
      return true;
    }

    // --- разметка и слушатели ---

    bind() {
      const doc = this.doc;
      if (!doc || typeof doc.getElementById !== 'function') return;
      this.dialog = doc.getElementById('photo-dialog');
      this.canvas = doc.getElementById('photo-canvas');
      this.saveButton = doc.getElementById('photo-save');
      this.closeButton = doc.getElementById('photo-close');
      this.noteNode = doc.getElementById('photo-note');

      if (this.saveButton) this.saveButton.addEventListener('click', () => this.save());
      if (this.closeButton) this.closeButton.addEventListener('click', () => this.close());
      if (this.dialog) {
        this.dialog.addEventListener('click', event => {
          if (event.target === this.dialog) this.close();
        });
      }
    }

    profile() { return this.store ? this.store.profile : null; }

    play(name) {
      if (this.audio && typeof this.audio.play === 'function') this.audio.play(name);
    }

    note(text) {
      if (this.noteNode) this.noteNode.textContent = text || '';
    }

    // --- диалог ---

    open() {
      if (!this.dialog) return false;
      this.note('');
      if (!this.draw()) {
        this.note('Открытка не готова.');
        return false;
      }
      this.play('tap');
      if (typeof this.dialog.showModal === 'function') this.dialog.showModal();
      else this.dialog.setAttribute('open', '');
      // Встроенные шрифты могли ещё не загрузиться — перерисуем, когда будут готовы.
      const fonts = this.doc && this.doc.fonts;
      if (fonts && fonts.ready && typeof fonts.ready.then === 'function') {
        fonts.ready.then(() => { if (this.dialog && this.dialog.open) this.draw(); }).catch(() => { /* без шрифта тоже открытка */ });
      }
      return true;
    }

    close() {
      if (!this.dialog) return;
      if (typeof this.dialog.close === 'function') this.dialog.close();
      else this.dialog.removeAttribute('open');
    }

    // --- открытка ---

    draw() {
      const canvas = this.canvas;
      if (!canvas || typeof canvas.getContext !== 'function') return false;
      const ctx = canvas.getContext('2d');
      if (!ctx) return false;
      canvas.width = WIDTH;
      canvas.height = HEIGHT;
      const profile = this.profile() || {};

      ctx.save();
      ctx.fillStyle = PAPER;
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
      this.drawShelf(ctx, profile);
      this.drawRoom(ctx, profile);
      this.drawCaption(ctx);
      ctx.lineWidth = 6;
      ctx.strokeStyle = INK;
      ctx.lineJoin = 'round';
      roundRect(ctx, FRAME.left - 12, FRAME.top - 12, FRAME.width + 24, FRAME.height + 24, 26);
      ctx.stroke();
      ctx.restore();
      return true;
    }

    drawShelf(ctx, profile) {
      ctx.save();
      ctx.fillStyle = CARD;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 5;
      ctx.lineJoin = 'round';
      roundRect(ctx, SHELF.left, SHELF.top, SHELF.width, SHELF.height, 20);
      ctx.fill();
      ctx.stroke();

      const slots = this.bosses && Array.isArray(this.bosses.slots) ? this.bosses.slots : [];
      const won = new Set(Array.isArray(profile.trophies) ? profile.trophies : []);
      const count = slots.length || 50;
      const cell = Math.min(22, Math.floor((SHELF.width - 40) / count));
      const startX = SHELF.left + (SHELF.width - cell * count) / 2;
      const y = SHELF.top + 30;
      const box = cell - 4;

      for (let i = 0; i < count; i++) {
        const boss = slots[i];
        const has = !!boss && won.has(boss.id);
        const x = startX + i * cell + 2;
        if (has) {
          ctx.fillStyle = '#ffc23c';
          ctx.strokeStyle = INK;
          ctx.lineWidth = 2;
          roundRect(ctx, x, y, box, box, 5);
          ctx.fill();
          ctx.stroke();
          const sprite = this.imageFor('boss-species-' + boss.speciesId);
          if (!sprite || !this.drawFit(ctx, sprite, x + box * 0.04, y - box * 0.25, box * 0.92, box * 1.25)) {
            this.drawTrophy(ctx, x + box / 2, y + box, box * 0.34, BOSS_COLORS[(boss.speciesId - 1) % BOSS_COLORS.length]);
          }
        } else {
          ctx.save();
          ctx.setLineDash([4, 3]);
          ctx.strokeStyle = '#cdbb8f';
          ctx.lineWidth = 2;
          roundRect(ctx, x, y, box, box, 5);
          ctx.stroke();
          ctx.restore();
        }
      }
      // Полка-планка под пьедесталами.
      ctx.fillStyle = INK;
      ctx.fillRect(SHELF.left + 20, y + box + 8, SHELF.width - 40, 6);
      ctx.restore();
    }

    // Маленькая фигурка босса: голова с рожками, тело, подставка.
    drawTrophy(ctx, cx, bottom, size, color) {
      ctx.save();
      ctx.fillStyle = color;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.ellipse(cx, bottom - size * 0.2, size * 0.9, size * 0.25, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - size * 0.8, bottom - size * 0.3);
      ctx.lineTo(cx - size * 0.5, bottom - size * 1.5);
      ctx.lineTo(cx + size * 0.5, bottom - size * 1.5);
      ctx.lineTo(cx + size * 0.8, bottom - size * 0.3);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, bottom - size * 1.9, size * 0.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - size * 0.55, bottom - size * 2.2);
      ctx.lineTo(cx - size * 0.75, bottom - size * 2.9);
      ctx.lineTo(cx - size * 0.2, bottom - size * 2.45);
      ctx.moveTo(cx + size * 0.55, bottom - size * 2.2);
      ctx.lineTo(cx + size * 0.75, bottom - size * 2.9);
      ctx.lineTo(cx + size * 0.2, bottom - size * 2.45);
      ctx.fill();
      ctx.restore();
    }

    drawRoom(ctx, profile) {
      ctx.save();
      roundRect(ctx, ROOM.left, ROOM.top, ROOM.width, ROOM.height, 20);
      ctx.clip();

      const horizon = ROOM.top + ROOM.height * 0.55;
      const sky = ctx.createLinearGradient(0, ROOM.top, 0, horizon);
      sky.addColorStop(0, SKY_TOP);
      sky.addColorStop(1, SKY_BOTTOM);
      ctx.fillStyle = sky;
      ctx.fillRect(ROOM.left, ROOM.top, ROOM.width, horizon - ROOM.top);

      // Пол — шахматная доска.
      const size = 62;
      const rows = Math.ceil((ROOM.top + ROOM.height - horizon) / size);
      const cols = Math.ceil(ROOM.width / size) + 1;
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          ctx.fillStyle = (row + col) % 2 === 0 ? FLOOR_LIGHT : FLOOR_DARK;
          ctx.fillRect(ROOM.left + col * size - size / 2, horizon + row * size, size, size);
        }
      }
      ctx.fillStyle = INK;
      ctx.fillRect(ROOM.left, horizon - 3, ROOM.width, 6);

      // Предметы на точках — простые цветные фигуры.
      const map = Model.spotMap(profile.placed);
      for (let index = 0; index < SPOT_POINTS.length; index++) {
        const itemId = map[index];
        if (!itemId) continue;
        const item = this.shop.byId(itemId);
        if (!item) continue;
        const point = SPOT_POINTS[index];
        const x = ROOM.left + ROOM.width * point[0] / 100;
        const y = ROOM.top + ROOM.height * point[1] / 100;
        this.drawPlate(ctx, x, y, 34);
        const sprite = this.imageFor(item.id);
        if (!sprite || !this.drawFit(ctx, sprite, x - 24, y - 24, 48, 48)) this.drawItem(ctx, item, x, y, 44, 4);
      }

      // Пять героев в ряд.
      const heroes = this.heroes;
      for (let i = 0; i < heroes.length; i++) {
        const hero = heroes[i];
        const x = ROOM.left + ROOM.width * (0.1 + 0.2 * i);
        const y = ROOM.top + ROOM.height - 18;
        this.drawHero(ctx, hero, x, y, 132, profile);
      }
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 5;
      ctx.lineJoin = 'round';
      roundRect(ctx, ROOM.left, ROOM.top, ROOM.width, ROOM.height, 20);
      ctx.stroke();
      ctx.restore();
    }

    drawPlate(ctx, x, y, radius) {
      ctx.save();
      ctx.fillStyle = CARD;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Предмет: цвет и форма зависят от ID позиции; эмодзи не рисуем.
    drawItem(ctx, item, x, y, size, lineWidth) {
      const code = hash(item.id);
      const color = PALETTE[code % PALETTE.length];
      const shape = (code >> 3) % 4;
      const half = size / 2;
      ctx.save();
      ctx.translate(x, y);
      ctx.fillStyle = color;
      ctx.strokeStyle = INK;
      ctx.lineWidth = lineWidth || 3;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      if (shape === 0) {
        ctx.arc(0, 0, half, 0, Math.PI * 2);
      } else if (shape === 1) {
        roundRect(ctx, -half, -half, size, size, size * 0.22);
      } else if (shape === 2) {
        ctx.moveTo(0, -half);
        ctx.lineTo(half, half);
        ctx.lineTo(-half, half);
        ctx.closePath();
      } else {
        ctx.moveTo(0, -half);
        ctx.lineTo(half, 0);
        ctx.lineTo(0, half);
        ctx.lineTo(-half, 0);
        ctx.closePath();
      }
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Жетон героя: спрайт hero-N, если загрузился; иначе прежние формы (координаты 100×120).
    drawHero(ctx, hero, x, bottom, height, profile) {
      const scale = height / 120;
      const outfit = Model.getOutfit(profile, hero.id);
      const colorItem = outfit.color ? this.shop.byId(outfit.color) : null;
      const hue = Model.colorRotation(colorItem, hero.color);

      ctx.save();
      ctx.translate(x - 50 * scale, bottom - 120 * scale);
      ctx.scale(scale, scale);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      const sprite = this.imageFor('hero-' + hero.id);
      if (sprite) {
        const filtered = hue && typeof ctx.filter === 'string';
        if (filtered) ctx.filter = 'hue-rotate(' + hue + 'deg)';
        this.drawFit(ctx, sprite, 0, 0, 100, 120);
        if (filtered) ctx.filter = 'none';
      } else {
        ctx.fillStyle = INK;
        ctx.beginPath();
        ctx.ellipse(50, 110, 40, 8, 0, 0, Math.PI * 2);
        ctx.fill();

        const filtered = hue && typeof ctx.filter === 'string';
        if (filtered) ctx.filter = 'hue-rotate(' + hue + 'deg)';
        ctx.fillStyle = hero.color;
        ctx.strokeStyle = INK;
        ctx.lineWidth = 4;

        ctx.beginPath();
        ctx.moveTo(20, 106);
        ctx.bezierCurveTo(20, 92, 26, 76, 34, 66);
        ctx.lineTo(66, 66);
        ctx.bezierCurveTo(74, 76, 80, 92, 80, 106);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        for (const [cx, cy, r] of [[27, 17, 10], [73, 17, 10], [50, 40, 28]]) {
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
        if (filtered) ctx.filter = 'none';

        ctx.fillStyle = INK;
        for (const cx of [40, 60]) {
          ctx.beginPath();
          ctx.arc(cx, 38, 4.2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.beginPath();
        ctx.moveTo(41, 49);
        ctx.quadraticCurveTo(50, 57, 59, 49);
        ctx.lineWidth = 3.5;
        ctx.stroke();
      }

      // Надетые вещи — на своих местах: спрайт позиции, если загрузился, иначе прежняя фигура.
      for (const slot of Model.OUTFIT_SLOTS) {
        const itemId = outfit[slot];
        if (!itemId) continue;
        const item = this.shop.byId(itemId);
        const place = WORN_PLACES[slot];
        if (!item || !place) continue;
        const worn = this.imageFor(item.id);
        if (!worn || !this.drawFit(ctx, worn, place[0] - 17, place[1] - 17, 34, 34)) {
          this.drawItem(ctx, item, place[0], place[1], 26, 3);
        }
      }
      ctx.restore();
    }

    drawCaption(ctx) {
      ctx.save();
      ctx.font = "700 54px Comfortaa, Nunito, 'Trebuchet MS', Verdana, sans-serif";
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 12;
      ctx.strokeStyle = INK;
      ctx.strokeText(CAPTION, WIDTH / 2, CAPTION_Y);
      ctx.fillStyle = '#ff5a47';
      ctx.fillText(CAPTION, WIDTH / 2, CAPTION_Y);
      ctx.restore();
    }

    // --- сохранение ---

    fileName() {
      return Model.photoFileName(Model.today(this.now()));
    }

    save() {
      const canvas = this.canvas;
      if (!canvas || typeof canvas.toBlob !== 'function') {
        this.note('Открытка не сохранена.');
        return '';
      }
      const name = this.fileName();
      canvas.toBlob(blob => {
        if (!blob) {
          this.note('Открытка не сохранена.');
          return;
        }
        const doc = this.doc;
        const url = root.URL.createObjectURL(blob);
        const link = doc.createElement('a');
        link.href = url;
        link.download = name;
        link.rel = 'noopener';
        (doc.body || doc.documentElement).append(link);
        link.click();
        link.remove();
        setTimeout(() => root.URL.revokeObjectURL(url), 30000);
        this.lastFile = name;
        this.note('Фото сохранено.');
      }, 'image/png');
      return name;
    }
  }

  Photo.WIDTH = WIDTH;
  Photo.HEIGHT = HEIGHT;
  Photo.CAPTION = CAPTION;
  Photo.SPOT_POINTS = SPOT_POINTS;
  Photo.WORN_PLACES = WORN_PLACES;

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.Photo = Photo;
  if (typeof module !== 'undefined') module.exports = { Photo: Photo };
})(globalThis);
