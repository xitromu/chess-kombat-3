(function(root) {
  'use strict';
  // Числа контракта docs/ARCH-2.md §7 и docs/TZ.md §8.5. Менять только вместе с документами.
  const RULES = Object.freeze({
    denoms: Object.freeze([25, 5, 1]),  // номиналы монеток
    maxCoins: 25,                       // не больше 25 монеток на экран
    hitHalf: 32,                        // зона нажатия 64×64 px вокруг монетки
    coinRadius: 16,                     // монетка 32 px
    bagRadius: 26,                      // «мешок» с остатком
    gravity: 3400,                      // px/с²
    restitution: 0.35,                  // отскок от пола
    maxBounce: 420,                     // px/с: быстрее монетка от пола не взлетает (успокоение ≈ 1 с)
    wallBounce: 0.5,                    // отскок от стен и потолка
    floorFriction: 0.7,                 // трение об пол при отскоке
    bounceStop: 60,                     // px/с: ниже — монетка не отскакивает
    slideStop: 30,                      // px/с: ниже — монетка лежит
    autoCollect: 8,                     // с: не собранное улетает в кошелёк само
    flyTime: 0.45,                      // с: полёт в кошелёк
    comboWindow: 0.4,                   // с: серия тапов чаще — тон выше на полтона
    comboMax: 12,                       // до октавы
    sparkLife: 0.35,                    // с: искра
    sparkCount: 6,
    maxStep: 0.1,                       // с: шаг цикла не длиннее (вкладка была скрыта)
    walletInset: 32                     // px: кошелёк по умолчанию — правый верхний угол
  });
  const COIN_STYLE = {
    1: { fill: '#c8823f', edge: '#8a5322', ink: '#3d240f' },
    5: { fill: '#c3ccd1', edge: '#7f8a90', ink: '#263236' },
    25: { fill: '#f4c534', edge: '#b8891a', ink: '#4a3208' }
  };
  const BAG_STYLE = { fill: '#9c6b3f', edge: '#5e3d1f', ink: '#fff6e0' };
  const SPARK_STYLE = '#ffd24a';

  // Сумма → монетки. Сумма номиналов всегда равна amount, монеток не больше 25.
  // Что не покрывается 25 монетками (amount > 625 или «неудобный» остаток) — один мешок.
  function splitAmount(amount) {
    if (!Number.isInteger(amount) || amount < 0) throw new Error('Coins: неверная сумма ' + String(amount));
    const plan = [];
    let rest = amount;
    let coins = 0;
    for (const denom of RULES.denoms) {
      const take = Math.min(Math.floor(rest / denom), RULES.maxCoins - coins);
      for (let index = 0; index < take; index += 1) plan.push({ kind: 'coin', value: denom });
      rest -= take * denom;
      coins += take;
    }
    if (rest > 0) plan.push({ kind: 'bag', value: rest });
    return plan;
  }

  // Пределы, в которых монетка остаётся внутри холста.
  function limits(radius, bounds) {
    const halfX = bounds.width / 2;
    const halfY = bounds.height / 2;
    return {
      minX: Math.min(radius, halfX), maxX: Math.max(bounds.width - radius, halfX),
      minY: Math.min(radius, halfY), maxY: Math.max(bounds.height - radius, halfY)
    };
  }

  // Шаг физики: гравитация, стены, потолок, отскок от пола, успокоение. Холст не нужен.
  function stepPiece(piece, dt, bounds) {
    const box = limits(piece.r, bounds);
    piece.vy += RULES.gravity * dt;
    piece.x += piece.vx * dt;
    piece.y += piece.vy * dt;
    if (piece.x < box.minX) { piece.x = box.minX; piece.vx = Math.abs(piece.vx) * RULES.wallBounce; }
    else if (piece.x > box.maxX) { piece.x = box.maxX; piece.vx = -Math.abs(piece.vx) * RULES.wallBounce; }
    if (piece.y < box.minY) { piece.y = box.minY; piece.vy = Math.abs(piece.vy) * RULES.wallBounce; }
    if (piece.y >= box.maxY) {
      piece.y = box.maxY;
      if (piece.vy > 0) { piece.vy = -Math.min(piece.vy * RULES.restitution, RULES.maxBounce); piece.vx *= RULES.floorFriction; }
      if (Math.abs(piece.vy) < RULES.bounceStop) {
        piece.vy = 0;
        piece.vx *= 0.5;
        if (Math.abs(piece.vx) < RULES.slideStop) { piece.vx = 0; piece.state = 'resting'; }
      }
    }
    return piece;
  }

  // Модель монеток без холста: физика, тапы, самосбор, суммы. Рисует её Coins.
  class CoinsModel {
    constructor(options) {
      const opts = options || {};
      this.width = opts.width || 0;
      this.height = opts.height || 0;
      this.random = opts.random || Math.random;
      this.onCollected = opts.onCollected || function() {};
      this.onTap = opts.onTap || function() {};
      this.time = 0;
      this.collected = 0;
      this.pieces = [];
      this.sparks = [];
      this.lastTap = -Infinity;
      this.combo = 0;
      this.nextId = 1;
    }
    get busy() { return this.pieces.length > 0 || this.sparks.length > 0; }
    walletPoint(wallet) {
      if (wallet) return { x: wallet.x, y: wallet.y };
      return { x: Math.max(0, this.width - RULES.walletInset), y: Math.max(0, Math.min(RULES.walletInset, this.height)) };
    }
    setBounds(width, height) {
      this.width = width;
      this.height = height;
      for (const piece of this.pieces) {
        if (piece.state !== 'flying' && piece.state !== 'resting') continue;
        const box = limits(piece.r, this);
        piece.x = Math.min(box.maxX, Math.max(box.minX, piece.x));
        piece.y = Math.min(box.maxY, Math.max(box.minY, piece.y));
      }
    }
    // Сколько монеток высыпалось. amount — целое ≥ 0; origin и wallet — точки в координатах холста.
    burst(options) {
      const opts = options || {};
      const plan = splitAmount(opts.amount);
      const origin = opts.origin || { x: this.width / 2, y: this.height / 2 };
      const start = limits(RULES.bagRadius, this);
      const x = Math.min(start.maxX, Math.max(start.minX, origin.x));
      const y = Math.min(start.maxY, Math.max(start.minY, origin.y));
      const wallet = opts.wallet ? { x: opts.wallet.x, y: opts.wallet.y } : null;
      for (const item of plan) {
        const angle = Math.PI * (1.12 + 0.76 * this.random());  // радиальный старт вверх
        const speed = 380 + 340 * this.random();
        this.pieces.push({
          id: this.nextId++, kind: item.kind, value: item.value,
          r: item.kind === 'bag' ? RULES.bagRadius : RULES.coinRadius,
          x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
          state: 'flying', age: 0, fly: 0, fromX: x, fromY: y, targetX: x, targetY: y, wallet
        });
      }
      // Сумма 0: монеток нет, событие выходит сразу.
      if (!plan.length) this.onCollected(opts.amount);
      return plan.length;
    }
    // Монетка улетает в кошелёк. Событие coinsCollected выходит на каждую монетку (работа 2H, §8.5):
    // сумма событий равна сумме пачки, ни одна не пропадает.
    take(piece) {
      if (piece.state !== 'flying' && piece.state !== 'resting') return;
      const target = this.walletPoint(piece.wallet);
      piece.state = 'collecting';
      piece.fromX = piece.x;
      piece.fromY = piece.y;
      piece.targetX = target.x;
      piece.targetY = target.y;
      piece.fly = 0;
      this.collected += piece.value;
      this.onCollected(piece.value);
    }
    // Тап в точку холста: ближайшая монетка в зоне нажатия улетает в кошелёк. Возвращает её или null.
    tap(x, y) {
      let best = null;
      let bestDistance = Infinity;
      for (const piece of this.pieces) {
        if (piece.state !== 'flying' && piece.state !== 'resting') continue;
        const half = Math.max(RULES.hitHalf, piece.r);
        if (Math.abs(x - piece.x) > half || Math.abs(y - piece.y) > half) continue;
        const distance = (x - piece.x) * (x - piece.x) + (y - piece.y) * (y - piece.y);
        if (distance < bestDistance) { best = piece; bestDistance = distance; }
      }
      if (!best) return null;
      this.combo = this.time - this.lastTap <= RULES.comboWindow ? Math.min(RULES.comboMax, this.combo + 1) : 0;
      this.lastTap = this.time;
      this.spark(best.x, best.y);
      this.onTap({ piece: best, step: this.combo });
      this.take(best);
      return best;
    }
    spark(x, y) {
      for (let index = 0; index < RULES.sparkCount; index += 1) {
        const angle = (Math.PI * 2 * index) / RULES.sparkCount + this.random() * 0.6;
        const speed = 120 + 140 * this.random();
        this.sparks.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, age: 0, life: RULES.sparkLife });
      }
    }
    step(dt) {
      this.time += dt;
      for (const piece of this.pieces.slice()) {
        piece.age += dt;
        if (piece.state === 'flying') {
          stepPiece(piece, dt, this);
          if (piece.state === 'flying' && piece.age >= RULES.autoCollect) this.take(piece);
        } else if (piece.state === 'resting') {
          if (piece.age >= RULES.autoCollect) this.take(piece);
        } else if (piece.state === 'collecting') {
          piece.fly = Math.min(1, piece.fly + dt / RULES.flyTime);
          const k = piece.fly * piece.fly;
          piece.x = piece.fromX + (piece.targetX - piece.fromX) * k;
          piece.y = piece.fromY + (piece.targetY - piece.fromY) * k;
          if (piece.fly >= 1) piece.state = 'gone';
        }
      }
      if (this.pieces.some(piece => piece.state === 'gone')) this.pieces = this.pieces.filter(piece => piece.state !== 'gone');
      for (const spark of this.sparks) {
        spark.age += dt;
        spark.x += spark.vx * dt;
        spark.y += spark.vy * dt;
      }
      if (this.sparks.some(spark => spark.age >= spark.life)) this.sparks = this.sparks.filter(spark => spark.age < spark.life);
    }
    // Всё не собранное уходит в кошелёк: награда не теряется.
    flush() {
      for (const piece of this.pieces.slice()) this.take(piece);
      this.pieces = [];
      this.sparks = [];
    }
  }

  function drawPiece(context, piece) {
    const shrink = piece.state === 'collecting' ? 1 - 0.35 * piece.fly : 1;
    const r = piece.r * shrink;
    const style = piece.kind === 'bag' ? BAG_STYLE : (COIN_STYLE[piece.value] || COIN_STYLE[1]);
    const label = String(piece.value);
    context.globalAlpha = piece.state === 'collecting' ? 1 - 0.5 * piece.fly : 1;
    context.beginPath();
    context.arc(piece.x, piece.y, r, 0, Math.PI * 2);
    context.fillStyle = style.fill;
    context.fill();
    context.lineWidth = 2;
    context.strokeStyle = style.edge;
    context.stroke();
    if (piece.kind === 'bag') {
      context.beginPath();
      context.rect(piece.x - r * 0.35, piece.y - r * 1.2, r * 0.7, r * 0.35);
      context.fillStyle = style.fill;
      context.fill();
      context.stroke();
    }
    context.fillStyle = style.ink;
    // Цифры на монетках — встроенный Nunito (работа 2H, D-9): системный Trebuchet MS убран.
    context.font = '700 ' + Math.round(r * (label.length > 3 ? 0.55 : 0.85)) + 'px Nunito, Verdana, sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(label, piece.x, piece.y);
    context.globalAlpha = 1;
  }

  function drawSpark(context, spark) {
    const left = Math.max(0, 1 - spark.age / spark.life);
    context.globalAlpha = left;
    context.fillStyle = SPARK_STYLE;
    context.beginPath();
    context.arc(spark.x, spark.y, 2 + 3 * left, 0, Math.PI * 2);
    context.fill();
    context.globalAlpha = 1;
  }

  // Слой монеток на холсте. new Coins(canvas, { audio, events }).
  class Coins {
    constructor(canvas, options) {
      const opts = options || {};
      this.canvas = canvas;
      this.audio = opts.audio || null;
      this.events = opts.events || null;
      this.context = canvas.getContext ? canvas.getContext('2d') : null;
      this.model = new CoinsModel({
        onCollected: amount => { if (this.events) this.events.emit('coinsCollected', { amount }); },
        onTap: info => { if (this.audio && typeof this.audio.play === 'function') this.audio.play('coin', { step: info.step }); }
      });
      this.width = 0;
      this.height = 0;
      this.ratio = 1;
      this.handle = 0;
      this.lastTime = 0;
      this.needsMeasure = true;
      this.destroyed = false;
      this.request = root.requestAnimationFrame ? root.requestAnimationFrame.bind(root) : null;
      this.cancel = root.cancelAnimationFrame ? root.cancelAnimationFrame.bind(root) : null;
      this.onPointerDown = event => {
        const rect = this.canvas.getBoundingClientRect();
        const scaleX = rect.width ? this.model.width / rect.width : 1;
        const scaleY = rect.height ? this.model.height / rect.height : 1;
        this.tap((event.clientX - rect.left) * scaleX, (event.clientY - rect.top) * scaleY);
      };
      this.onResize = () => { this.needsMeasure = true; this.measure(); };
      this.frame = timestamp => {
        this.handle = 0;
        if (this.destroyed) return;
        if (this.needsMeasure) this.measure();
        const dt = this.lastTime ? Math.min(RULES.maxStep, Math.max(0, (timestamp - this.lastTime) / 1000)) : 0;
        this.lastTime = timestamp;
        this.model.step(dt);
        this.draw();
        if (this.model.busy) this.handle = this.request(this.frame);
        else {
          this.lastTime = 0;
          if (this.canvas.classList) this.canvas.classList.remove('coins-busy');
        }
      };
      if (canvas.classList) canvas.classList.add('coins-layer');
      if (canvas.addEventListener) canvas.addEventListener('pointerdown', this.onPointerDown);
      if (root.addEventListener) root.addEventListener('resize', this.onResize);
      this.measure();
    }
    // Сумма собранного за жизнь экземпляра.
    get collected() { return this.model.collected; }
    // Холст под размер контейнера и devicePixelRatio.
    measure() {
      const box = this.canvas.parentElement || this.canvas;
      const width = Math.max(0, Math.floor(box.clientWidth || 0));
      const height = Math.max(0, Math.floor(box.clientHeight || 0));
      const ratio = Math.max(1, root.devicePixelRatio || 1);
      if (!width || !height) { this.needsMeasure = true; return; }
      this.needsMeasure = false;
      if (width === this.width && height === this.height && ratio === this.ratio) return;
      this.width = width;
      this.height = height;
      this.ratio = ratio;
      this.canvas.style.width = width + 'px';
      this.canvas.style.height = height + 'px';
      this.canvas.width = Math.round(width * ratio);
      this.canvas.height = Math.round(height * ratio);
      this.model.setBounds(width, height);
      this.draw();
    }
    start() {
      if (this.handle || !this.request) return;
      this.lastTime = 0;
      this.handle = this.request(this.frame);
    }
    // Монетки высыпаются из origin и улетают в wallet (по умолчанию — правый верхний угол).
    burst(options) {
      if (this.destroyed) throw new Error('Coins: экземпляр уничтожен.');
      this.measure();
      const count = this.model.burst(options);
      if (count) {
        if (this.canvas.classList) this.canvas.classList.add('coins-busy');
        this.start();
      }
      return count;
    }
    // Тап в координатах холста. Возвращает собранную монетку или null.
    tap(x, y) { return this.model.tap(x, y); }
    draw() {
      const context = this.context;
      if (!context || !this.width || !this.height) return;
      context.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
      context.clearRect(0, 0, this.width, this.height);
      for (const piece of this.model.pieces) drawPiece(context, piece);
      for (const spark of this.model.sparks) drawSpark(context, spark);
    }
    // Снять слушатели и остановить цикл. Не собранное уходит в кошелёк: награда не теряется.
    destroy() {
      if (this.destroyed) return;
      this.destroyed = true;
      this.model.flush();
      if (this.handle && this.cancel) this.cancel(this.handle);
      this.handle = 0;
      if (this.canvas.removeEventListener) this.canvas.removeEventListener('pointerdown', this.onPointerDown);
      if (root.removeEventListener) root.removeEventListener('resize', this.onResize);
      if (this.canvas.classList) { this.canvas.classList.remove('coins-layer'); this.canvas.classList.remove('coins-busy'); }
      this.draw();
    }
  }

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.Coins = Coins;
  root.ChessKombat.CoinsModel = CoinsModel;
  if (typeof module !== 'undefined') module.exports = { Coins, CoinsModel, splitAmount, stepPiece, RULES };
})(globalThis);
