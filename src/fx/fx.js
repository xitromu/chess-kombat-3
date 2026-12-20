(function(root) {
  'use strict';
  // Слой эффектов-покупок (работа 3E, docs/TZ.md §8.3, §10, docs/briefs/3e.md):
  // 8 салютов, 4 следа за фигурой, 3 финала победы. Рисует фигурами canvas (без картинок),
  // работает только пока есть частицы (rAF), не перехватывает ввод, уважает
  // prefers-reduced-motion и выключенный звук. При загрузке к DOM не обращается.
  const TAU = Math.PI * 2;
  const MAX_PARTICLES = 200;
  const MAX_DT = 0.1;
  const REDUCED_QUERY = '(prefers-reduced-motion: reduce)';

  // Палитра игры (src/art, герои, доска): тёплые и яркие цвета, читаемые на светлом и тёмном.
  const C = Object.freeze({
    gold: '#ffd24a', sun: '#ffb238', lemon: '#ffe97a', orange: '#ff8a3d',
    coral: '#ff5a47', pink: '#ff7eb0', rose: '#ff9cc8',
    violet: '#8a5cf6', lilac: '#b98cff', indigo: '#5b5be0',
    sky: '#2f8ff0', blue: '#5aa9ff', teal: '#2fb7a8', mint: '#27b376',
    white: '#fff8e7', snow: '#e8f6ff', ice: '#bfe9ff',
    cream: '#efe6d2', dust: '#c9bca4', dustDark: '#9c9282'
  });
  const RAINBOW = Object.freeze(['#ff5a47', '#ff8a3d', '#ffd24a', '#27b376', '#2f8ff0', '#5b5be0', '#b98cff']);
  const FESTIVE = Object.freeze([C.gold, C.coral, C.sky, C.mint, C.pink, C.lemon, C.violet, C.orange]);

  function between(fx, a, b) { return a + (b - a) * fx.random(); }
  function choose(fx, list) { return list[Math.floor(fx.random() * list.length) % list.length]; }

  function originOf(fx, origin) {
    if (origin && Number.isFinite(Number(origin.x)) && Number.isFinite(Number(origin.y))) {
      return { x: Number(origin.x), y: Number(origin.y) };
    }
    return { x: fx.width / 2, y: fx.height / 2 };
  }

  // --- рисование частиц ---

  function drawStar(ctx, p) {
    const outer = Math.max(1, p.size);
    const inner = outer * 0.45;
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? outer : inner;
      const a = (p.rot || 0) + (Math.PI * i) / 5 - Math.PI / 2;
      const x = p.x + Math.cos(a) * r;
      const y = p.y + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = p.color;
    ctx.fill();
  }

  function drawHeart(ctx, p) {
    const scale = Math.max(0.3, p.size / 8);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot || 0);
    ctx.scale(scale, scale);
    ctx.beginPath();
    ctx.moveTo(0, 4.5);
    ctx.bezierCurveTo(-8, -2.5, -4.5, -8.5, 0, -4);
    ctx.bezierCurveTo(4.5, -8.5, 8, -2.5, 0, 4.5);
    ctx.closePath();
    ctx.fillStyle = p.color;
    ctx.fill();
    ctx.restore();
  }

  function drawFlake(ctx, p) {
    const r = Math.max(1, p.size);
    ctx.strokeStyle = p.color;
    ctx.fillStyle = p.color;
    ctx.lineWidth = Math.max(1, r * 0.28);
    ctx.beginPath();
    ctx.arc(p.x, p.y, r * 2.4, 0, TAU);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(p.x - r, p.y);
    ctx.lineTo(p.x + r, p.y);
    ctx.moveTo(p.x, p.y - r);
    ctx.lineTo(p.x, p.y + r);
    ctx.stroke();
  }

  function drawParticle(ctx, p, fade) {
    switch (p.shape) {
      case 'puff':
      case 'dot':
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(0.5, p.size), 0, TAU);
        ctx.fillStyle = p.color;
        ctx.fill();
        break;
      case 'ring':
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(0.6, p.size), 0, TAU);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(1, p.size * 0.32);
        ctx.stroke();
        break;
      case 'star':
        drawStar(ctx, p);
        break;
      case 'heart':
        drawHeart(ctx, p);
        break;
      case 'flake':
        drawFlake(ctx, p);
        break;
      case 'confetti':
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot || 0);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size * 0.3, p.size, p.size * 0.6);
        ctx.restore();
        break;
      case 'ray': {
        const len = Math.hypot(p.vx, p.vy) || 1;
        const nx = p.vx / len;
        const ny = p.vy / len;
        ctx.beginPath();
        ctx.moveTo(p.x - nx * p.size, p.y - ny * p.size);
        ctx.lineTo(p.x, p.y);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(1.5, p.size * 0.2);
        ctx.lineCap = 'round';
        ctx.stroke();
        break;
      }
      case 'spark': {
        const len = Math.hypot(p.vx, p.vy) || 1;
        const nx = p.vx / len;
        const ny = p.vy / len;
        const back = Math.max(2, p.size * 1.8);
        ctx.beginPath();
        ctx.moveTo(p.x - nx * back, p.y - ny * back);
        ctx.lineTo(p.x, p.y);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(1.2, p.size * 0.5);
        ctx.lineCap = 'round';
        ctx.stroke();
        break;
      }
      case 'comet': {
        const len = Math.hypot(p.vx, p.vy) || 1;
        const nx = p.vx / len;
        const ny = p.vy / len;
        ctx.beginPath();
        ctx.moveTo(p.x - nx * p.size * 5, p.y - ny * p.size * 5);
        ctx.lineTo(p.x, p.y);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(1.5, p.size * 0.7);
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(1, p.size * 0.8), 0, TAU);
        ctx.fillStyle = C.white;
        ctx.fill();
        break;
      }
      case 'arc':
        ctx.beginPath();
        ctx.arc(p.ox, p.oy, Math.max(1, p.r), p.a0, p.a1);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(1, p.size);
        ctx.lineCap = 'round';
        ctx.stroke();
        break;
      case 'bolt': {
        const points = p.points;
        if (!points || points.length < 2) break;
        ctx.beginPath();
        ctx.moveTo(points[0].x, points[0].y);
        for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(1, p.size) * (0.5 + 0.5 * fade);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
        break;
      }
      default:
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(0.5, p.size), 0, TAU);
        ctx.fillStyle = p.color;
        ctx.fill();
        break;
    }
  }

  // --- 8 салютов ---

  function fireworkStar(fx, o) {
    const colors = [C.gold, C.lemon, C.white, C.sun, C.sky];
    const count = 44;
    for (let i = 0; i < count; i++) {
      const angle = (TAU * i) / count + between(fx, -0.06, 0.06);
      const star = i % 2 === 0;
      const speed = star ? between(fx, 220, 320) : between(fx, 140, 220);
      fx.spawn({
        x: o.x, y: o.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        shape: star ? 'star' : 'ray', size: star ? between(fx, 4, 8) : between(fx, 8, 14),
        color: colors[i % colors.length], life: between(fx, 1.2, 1.5),
        gravity: 110, drag: 1.5, rot: between(fx, 0, TAU), vr: between(fx, -3, 3)
      });
    }
    fx.spawn({ x: o.x, y: o.y, shape: 'ring', size: 10, grow: 170, color: C.white, life: 0.35, alpha: 0.8 });
  }

  function fireworkRing(fx, o) {
    const colors = [C.sky, C.mint, C.gold, C.pink, C.white];
    const count = 40;
    for (let i = 0; i < count; i++) {
      const angle = (TAU * i) / count;
      const speed = 215;
      fx.spawn({
        x: o.x, y: o.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        shape: 'dot', size: between(fx, 4, 6), color: colors[i % colors.length],
        life: between(fx, 1.3, 1.5), gravity: 35, drag: 1.1
      });
    }
    fx.spawn({ x: o.x, y: o.y, shape: 'ring', size: 8, grow: 150, color: C.white, life: 0.3, alpha: 0.7 });
  }

  function fireworkHeart(fx, o) {
    const colors = [C.pink, C.coral, C.rose, C.white, C.gold];
    const count = 44;
    const scale = Math.max(3.5, Math.min(8, Math.min(fx.width, fx.height) / 100));
    const drag = 3.2;
    for (let i = 0; i < count; i++) {
      const t = (TAU * i) / count;
      const hx = 16 * Math.pow(Math.sin(t), 3);
      const hy = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t));
      const jitter = between(fx, 0.94, 1.05);
      const factor = scale * (drag + 0.08) * jitter;
      const heart = i % 3 === 0;
      fx.spawn({
        x: o.x, y: o.y, vx: hx * factor, vy: hy * factor,
        shape: heart ? 'heart' : 'dot', size: heart ? between(fx, 4, 7) : between(fx, 3, 6),
        color: colors[i % colors.length], life: between(fx, 1.3, 1.6),
        gravity: 30, drag: drag, rot: between(fx, -0.4, 0.4), vr: between(fx, -1.5, 1.5)
      });
    }
    fx.spawn({ x: o.x, y: o.y, shape: 'heart', size: 12, color: C.pink, life: 0.9, drag: 2.5, vx: 0, vy: -30 });
  }

  function fireworkSnow(fx, o) {
    const colors = [C.white, C.snow, '#d8eeff', C.ice];
    const count = 64;
    for (let i = 0; i < count; i++) {
      const angle = between(fx, 0, TAU);
      const speed = between(fx, 35, 130);
      fx.spawn({
        x: o.x, y: o.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        shape: i % 4 === 0 ? 'flake' : 'dot', size: between(fx, 3, 6),
        color: colors[i % colors.length], life: between(fx, 1.5, 1.8),
        gravity: 30, drag: 1.6, rot: between(fx, 0, TAU), vr: between(fx, -1, 1)
      });
    }
  }

  function fireworkRainbow(fx, o) {
    const arcs = [
      { a0: Math.PI + 0.25, a1: TAU - 0.25, dir: 1 },
      { a0: 0.35, a1: Math.PI - 0.35, dir: 0.7 }
    ];
    for (const arch of arcs) {
      for (let band = 0; band < RAINBOW.length; band++) {
        fx.spawn({
          x: o.x, y: o.y, shape: 'arc', arc: true,
          ox: o.x, oy: o.y, r: 22 + band * 8, rv: 120 * arch.dir,
          a0: arch.a0, a1: arch.a1, size: 6, color: RAINBOW[band],
          life: between(fx, 1.5, 1.8), alpha: 0.9
        });
      }
    }
    for (let i = 0; i < 32; i++) {
      const angle = between(fx, 0, TAU);
      const speed = between(fx, 60, 150);
      fx.spawn({
        x: o.x, y: o.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        shape: i % 3 === 0 ? 'star' : 'dot', size: i % 3 === 0 ? between(fx, 4, 6) : between(fx, 3, 5),
        color: RAINBOW[i % RAINBOW.length], life: between(fx, 1.4, 1.7),
        gravity: 25, drag: 1.5, rot: between(fx, 0, TAU), vr: between(fx, -3, 3)
      });
    }
  }

  function fireworkComet(fx, o) {
    const angle = -Math.PI / 3;
    const speed = 280;
    const vx = Math.cos(angle) * speed;
    const vy = Math.sin(angle) * speed;
    const gravity = 80;
    const life = 1.35;
    fx.spawn({
      x: o.x, y: o.y, vx: vx, vy: vy, shape: 'comet', size: 8,
      color: C.gold, life: life, gravity: gravity, drag: 0
    });
    const colors = [C.gold, C.lemon, C.sky, C.pink, C.white];
    for (let i = 0; i < 5; i++) {
      fx.spawn({
        x: o.x, y: o.y, vx: between(fx, -60, 60), vy: between(fx, -80, 20),
        shape: 'dot', size: between(fx, 2, 4), color: colors[i % colors.length],
        life: between(fx, 0.5, 0.8), gravity: 60, drag: 1.5
      });
    }
    for (let k = 0; k < 7; k++) {
      const s = 0.06 + 0.07 * k;
      const px = o.x + vx * s;
      const py = o.y + vy * s + 0.5 * gravity * s * s;
      const headVx = vx;
      const headVy = vy + gravity * s;
      fx.schedule(s, () => {
        for (let i = 0; i < 6; i++) {
          fx.spawn({
            x: px + between(fx, -6, 6), y: py + between(fx, -6, 6),
            vx: -headVx * 0.15 + between(fx, -45, 45),
            vy: -headVy * 0.15 + between(fx, -35, 35),
            shape: i % 2 === 0 ? 'star' : 'dot', size: i % 2 === 0 ? between(fx, 3, 5) : between(fx, 2, 4),
            color: colors[(k + i) % colors.length], life: between(fx, 0.5, 0.85),
            gravity: 60, drag: 1.5, rot: between(fx, 0, TAU), vr: between(fx, -3, 3)
          });
        }
      });
    }
  }

  function fireworkVolcano(fx, o) {
    const colors = [C.orange, C.coral, C.gold, C.sun, C.lemon];
    const wave = () => {
      for (let i = 0; i < 24; i++) {
        fx.spawn({
          x: o.x + between(fx, -8, 8), y: o.y + between(fx, -4, 4),
          vx: between(fx, -135, 135), vy: -between(fx, 170, 430),
          shape: i % 5 === 0 ? 'spark' : 'dot', size: between(fx, 3, 7),
          color: colors[i % colors.length], life: between(fx, 1.15, 1.5),
          gravity: 380, drag: 0.5
        });
      }
    };
    wave();
    fx.schedule(0.15, wave);
    fx.schedule(0.3, wave);
    fx.schedule(0.3, () => {
      fx.spawn({ x: o.x, y: o.y - 6, shape: 'ring', size: 12, grow: 180, color: C.orange, life: 0.45, alpha: 0.7 });
    });
  }

  function fireworkGalaxy(fx, o) {
    const colors = [C.violet, C.lilac, C.sky, C.pink, C.white, C.gold];
    const count = 60;
    for (let i = 0; i < count; i++) {
      const arm = i % 3;
      const k = i / count;
      const angle = (arm * TAU) / 3 + k * 5.2;
      const radius = 8 + k * 105;
      const x = o.x + Math.cos(angle) * radius;
      const y = o.y + Math.sin(angle) * radius;
      const star = i % 3 === 0;
      fx.spawn({
        x: x, y: y, shape: star ? 'star' : 'dot', size: star ? between(fx, 4, 7) : between(fx, 3, 5),
        color: colors[(arm + (i % 2)) % colors.length], life: between(fx, 1.6, 1.8),
        orbit: { ox: o.x, oy: o.y, r: radius, rv: 20 + 14 * k, angle: angle, av: 1.05 + 0.35 * (1 - k) },
        rot: between(fx, 0, TAU), vr: between(fx, -2, 2)
      });
    }
    fx.spawn({ x: o.x, y: o.y, shape: 'ring', size: 8, grow: 60, color: C.white, life: 0.6, alpha: 0.8 });
    fx.spawn({ x: o.x, y: o.y, shape: 'dot', size: 7, color: C.lemon, life: 1.3, alpha: 0.9 });
  }

  // --- 4 следа за фигурой (от клетки from к to) ---

  function trailPoints(fx, from, to, count, jitter) {
    const points = [];
    for (let i = 0; i < count; i++) {
      const t = (i + 0.5) / count;
      const j = jitter ? between(fx, -jitter, jitter) : 0;
      points.push({
        x: from.x + (to.x - from.x) * t + j,
        y: from.y + (to.y - from.y) * t + j
      });
    }
    return points;
  }

  function trailDust(fx, from, to) {
    const colors = [C.dust, C.dustDark, C.cream, C.white];
    const points = trailPoints(fx, from, to, 18, 5);
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      fx.spawn({
        x: p.x, y: p.y, vx: between(fx, -18, 18), vy: between(fx, -32, -8),
        shape: 'puff', size: between(fx, 5, 9), grow: 5, color: colors[i % colors.length],
        life: between(fx, 0.45, 0.7), drag: 1.5, alpha: 0.7, rot: between(fx, 0, TAU)
      });
    }
  }

  function trailBubbles(fx, from, to) {
    const colors = [C.ice, C.blue, C.white, C.lilac];
    const points = trailPoints(fx, from, to, 18, 5);
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      fx.spawn({
        x: p.x, y: p.y, vx: between(fx, -22, 22), vy: between(fx, -55, -18),
        shape: 'ring', size: between(fx, 4, 8), color: colors[i % colors.length],
        life: between(fx, 0.5, 0.8), drag: 1.0
      });
    }
  }

  function trailStars(fx, from, to) {
    const colors = [C.gold, C.lemon, C.pink, C.white, C.lilac];
    const points = trailPoints(fx, from, to, 18, 4);
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      fx.spawn({
        x: p.x, y: p.y, vx: between(fx, -32, 32), vy: between(fx, -32, 32),
        shape: 'star', size: between(fx, 4, 7), color: colors[i % colors.length],
        life: between(fx, 0.45, 0.75), drag: 2, rot: between(fx, 0, TAU), vr: between(fx, -5, 5)
      });
    }
  }

  function trailLightning(fx, from, to) {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const build = (amplitude) => {
      const pts = [];
      const segments = 7;
      for (let i = 0; i <= segments; i++) {
        const t = i / segments;
        const off = i === 0 || i === segments ? 0 : between(fx, -amplitude, amplitude);
        pts.push({ x: from.x + dx * t + nx * off, y: from.y + dy * t + ny * off });
      }
      return pts;
    };
    fx.spawn({
      x: from.x, y: from.y, shape: 'bolt', size: 3.4, color: '#ffe14a',
      life: between(fx, 0.48, 0.6), points: build(14), vx: 0, vy: 0
    });
    fx.spawn({
      x: from.x, y: from.y, shape: 'bolt', size: 2.2, color: '#9be7ff',
      life: between(fx, 0.42, 0.55), points: build(9), vx: 0, vy: 0
    });
    const dots = trailPoints(fx, from, to, 10, 3);
    const colors = ['#fff3a0', '#ffe14a', '#9be7ff', C.white];
    for (let i = 0; i < dots.length; i++) {
      const p = dots[i];
      fx.spawn({
        x: p.x, y: p.y, vx: between(fx, -24, 24), vy: between(fx, -24, 24),
        shape: 'dot', size: between(fx, 2, 4), color: colors[i % colors.length],
        life: between(fx, 0.42, 0.7), drag: 2
      });
    }
  }

  // --- 3 финала победы ---

  function salute(fx, o, colors, count, lifeMin, lifeMax) {
    for (let i = 0; i < count; i++) {
      const angle = (TAU * i) / count + between(fx, -0.1, 0.1);
      const speed = between(fx, 125, 260);
      const star = i % 2 === 0;
      fx.spawn({
        x: o.x, y: o.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        shape: star ? 'star' : 'dot', size: star ? between(fx, 4, 8) : between(fx, 3, 6),
        color: choose(fx, colors), life: between(fx, lifeMin, lifeMax),
        gravity: 110, drag: 1.4, rot: between(fx, 0, TAU), vr: between(fx, -4, 4)
      });
    }
    fx.spawn({ x: o.x, y: o.y, shape: 'ring', size: 8, grow: 130, color: C.white, life: 0.35, alpha: 0.7 });
  }

  function finaleFireworks(fx) {
    const w = fx.width;
    const h = fx.height;
    const spots = [
      [{ x: w * 0.5, y: h * 0.36 }, 0],
      [{ x: w * 0.28, y: h * 0.28 }, 0.65],
      [{ x: w * 0.72, y: h * 0.26 }, 1.3],
      [{ x: w * 0.5, y: h * 0.42 }, 1.95]
    ];
    for (const entry of spots) {
      const o = entry[0];
      const delay = entry[1];
      if (delay === 0) salute(fx, o, FESTIVE, 36, 1.2, 1.5);
      else fx.schedule(delay, () => { salute(fx, o, FESTIVE, 36, 1.2, 1.5); });
    }
  }

  function finaleConfetti(fx) {
    const w = fx.width;
    const wave = () => {
      for (let i = 0; i < 14; i++) {
        fx.spawn({
          x: between(fx, 0, w), y: -12,
          vx: between(fx, -35, 35), vy: between(fx, 130, 230),
          shape: 'confetti', size: between(fx, 7, 12), color: choose(fx, FESTIVE),
          life: between(fx, 1.8, 2.1), gravity: 150, drag: 0.45,
          rot: between(fx, 0, TAU), vr: between(fx, -7, 7)
        });
      }
    };
    for (let k = 0; k < 6; k++) {
      if (k === 0) wave();
      else fx.schedule(0.26 * k, wave);
    }
  }

  function finaleSalute(fx) {
    const w = fx.width;
    const h = fx.height;
    const colors = [C.gold, C.coral, C.sky, C.mint, C.pink, C.lilac, C.white];
    const spots = [
      [{ x: w * 0.08, y: h * 0.42 }, 0],
      [{ x: w * 0.92, y: h * 0.42 }, 0.5],
      [{ x: w * 0.14, y: h * 0.24 }, 1.0],
      [{ x: w * 0.86, y: h * 0.24 }, 1.5],
      [{ x: w * 0.5, y: h * 0.2 }, 1.95]
    ];
    for (const entry of spots) {
      const o = entry[0];
      const delay = entry[1];
      if (delay === 0) salute(fx, o, colors, 32, 1.1, 1.4);
      else fx.schedule(delay, () => { salute(fx, o, colors, 32, 1.1, 1.4); });
    }
  }

  // --- 10 эффектов сокрушения короля после мата (пиксели и искры на холсте) ---

  function mateStars(fx, o, colors, count, speedMax, lifeMin, lifeMax, gravity) {
    for (let i = 0; i < count; i++) {
      const angle = (TAU * i) / count + between(fx, -0.08, 0.08);
      const speed = between(fx, speedMax * 0.35, speedMax);
      const shape = i % 3 === 0 ? 'star' : (i % 3 === 1 ? 'ray' : 'dot');
      fx.spawn({
        x: o.x, y: o.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        shape: shape, size: shape === 'dot' ? between(fx, 3, 6) : (shape === 'star' ? between(fx, 4, 8) : between(fx, 6, 11)),
        color: colors[i % colors.length], life: between(fx, lifeMin, lifeMax),
        gravity: gravity || 0, drag: 1.35, rot: between(fx, 0, TAU), vr: between(fx, -4, 4)
      });
    }
  }

  function matePieceBurst(fx, t, colors) {
    for (let i = 0; i < 10; i++) {
      const angle = (TAU * i) / 10 + between(fx, -0.18, 0.18);
      const speed = between(fx, 55, 190);
      const star = i % 2 === 0;
      fx.spawn({
        x: t.x, y: t.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        shape: star ? 'star' : 'spark', size: star ? between(fx, 3, 6) : between(fx, 3, 5),
        color: colors[i % colors.length], life: between(fx, 0.42, 0.72),
        gravity: 140, drag: 1.1, rot: between(fx, 0, TAU), vr: between(fx, -5, 5)
      });
    }
    fx.spawn({ x: t.x, y: t.y, shape: 'ring', size: Math.max(3, t.size * 0.06), grow: Math.max(55, t.size * 1.1), color: C.white, life: 0.26, alpha: 0.65 });
  }

  function mateFist(fx, o) {
    const colors = [C.gold, C.orange, C.lemon, C.sky, C.white];
    mateStars(fx, o, colors, 46, Math.max(230, o.size * 6), 0.55, 0.9, 170);
    fx.spawn({ x: o.x, y: o.y, shape: 'ring', size: Math.max(8, o.size * 0.1), grow: o.size * 3.6, color: C.white, life: 0.3, alpha: 0.85 });
    fx.schedule(0.07, () => {
      fx.spawn({ x: o.x, y: o.y, shape: 'ring', size: Math.max(6, o.size * 0.12), grow: o.size * 4.4, color: C.gold, life: 0.36, alpha: 0.7 });
    });
  }

  function mateHammer(fx, o) {
    const colors = [C.sky, C.teal, C.gold, C.lemon, C.cream, C.white];
    mateStars(fx, o, colors, 40, Math.max(220, o.size * 5.6), 0.6, 0.95, 210);
    for (let i = 0; i < 12; i++) {
      const angle = (TAU * i) / 12 + between(fx, -0.2, 0.2);
      fx.spawn({
        x: o.x + Math.cos(angle) * o.size * 0.3, y: o.y + Math.sin(angle) * o.size * 0.3,
        vx: Math.cos(angle) * between(fx, 40, 110), vy: Math.sin(angle) * between(fx, 40, 110) - 20,
        shape: 'puff', size: between(fx, Math.max(6, o.size * 0.12), Math.max(10, o.size * 0.22)), grow: 18,
        color: i % 2 === 0 ? C.cream : C.gold, life: between(fx, 0.55, 0.8), drag: 1.6, alpha: 0.65
      });
    }
    fx.spawn({ x: o.x, y: o.y, shape: 'ring', size: Math.max(8, o.size * 0.12), grow: o.size * 3.8, color: C.teal, life: 0.34, alpha: 0.8 });
  }

  function mateWave(fx, o) {
    const colors = [C.coral, C.orange, C.gold, C.mint, C.teal, C.sky, C.violet, C.lilac, C.white];
    const count = 56;
    for (let i = 0; i < count; i++) {
      const angle = between(fx, -1.25, 1.25);
      const speed = between(fx, 110, Math.max(260, o.size * 8));
      const vx = Math.cos(angle) * speed + 125;
      const vy = Math.sin(angle) * speed - 24;
      const star = i % 4 === 0;
      fx.spawn({
        x: o.x + between(fx, -o.size * 0.35, o.size * 0.35), y: o.y + between(fx, -o.size * 0.35, o.size * 0.35),
        vx: vx, vy: vy, shape: star ? 'star' : (i % 3 === 0 ? 'ring' : 'dot'),
        size: star ? between(fx, 4, 8) : between(fx, 3, 7), color: colors[i % colors.length],
        life: between(fx, 0.55, 0.95), gravity: 30, drag: 1.05, rot: between(fx, 0, TAU), vr: between(fx, -4, 4)
      });
    }
    fx.spawn({ x: o.x, y: o.y, shape: 'ring', size: Math.max(8, o.size * 0.1), grow: o.size * 4.5, color: C.white, life: 0.35, alpha: 0.75 });
  }

  function mateYarn(fx, o) {
    const colors = [C.sky, C.pink, C.gold, C.coral, C.white];
    const count = 34;
    for (let i = 0; i < count; i++) {
      const arm = i % 3;
      const k = i / count;
      const radius = Math.max(12, o.size * (0.18 + k * 1.35));
      const angle = (arm * TAU) / 3 + k * 5.6 + between(fx, -0.2, 0.2);
      const star = i % 3 === 0;
      fx.spawn({
        x: o.x + Math.cos(angle) * radius, y: o.y + Math.sin(angle) * radius,
        shape: star ? 'star' : 'dot', size: star ? between(fx, 4, 7) : between(fx, 3, 6),
        color: colors[(arm + (i % 2)) % colors.length], life: between(fx, 0.85, 1.2),
        orbit: { ox: o.x, oy: o.y, r: radius, rv: 28 + 26 * k, angle: angle, av: 3.4 + 0.8 * (1 - k) },
        rot: between(fx, 0, TAU), vr: between(fx, -4, 4)
      });
    }
    mateStars(fx, o, [C.pink, C.sky, C.gold], 20, Math.max(170, o.size * 4.2), 0.5, 0.85, 60);
    fx.spawn({ x: o.x, y: o.y, shape: 'ring', size: Math.max(8, o.size * 0.14), grow: o.size * 3.8, color: C.pink, life: 0.38, alpha: 0.75 });
  }

  function mateLightning(fx, o) {
    const top = o.y - Math.max(o.size * 5.5, 190);
    const bolt = amplitude => {
      const pts = [];
      const segments = 8;
      for (let i = 0; i <= segments; i++) {
        const t = i / segments;
        const off = i === 0 || i === segments ? 0 : between(fx, -amplitude, amplitude);
        pts.push({ x: o.x + off + Math.sin(t * Math.PI) * o.size * 0.25, y: top + (o.y - top) * t });
      }
      return pts;
    };
    for (const [width, color, life] of [[4.4, '#ffe14a', 0.34], [2.6, '#fff8c9', 0.28], [2.0, '#9be7ff', 0.3]]) {
      const points = bolt(o.size * 0.55);
      fx.spawn({ x: o.x, y: o.y, shape: 'bolt', size: width, color: color, life: life, points: points, vx: 0, vy: 0, alpha: 0.95 });
    }
    const colors = ['#ffe14a', '#9be7ff', C.white, C.lemon, C.sky];
    mateStars(fx, o, colors, 44, Math.max(250, o.size * 6.4), 0.45, 0.85, 120);
    fx.spawn({ x: o.x, y: o.y, shape: 'ring', size: Math.max(8, o.size * 0.12), grow: o.size * 4.2, color: '#9be7ff', life: 0.32, alpha: 0.85 });
    fx.schedule(0.06, () => {
      fx.spawn({ x: o.x, y: o.y, shape: 'ring', size: Math.max(6, o.size * 0.1), grow: o.size * 3.3, color: C.white, life: 0.3, alpha: 0.65 });
    });
  }

  function mateEarthquake(fx, o) {
    const colors = [C.gold, C.orange, C.cream, C.teal, C.white];
    mateStars(fx, o, colors, 38, Math.max(220, o.size * 5.4), 0.55, 0.95, 230);
    for (let i = 0; i < 16; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const angle = between(fx, -0.35, 0.35);
      const speed = between(fx, 55, Math.max(160, o.size * 3.2));
      fx.spawn({
        x: o.x + side * o.size * 0.22, y: o.y + o.size * 0.26,
        vx: side * Math.cos(angle) * speed, vy: Math.sin(angle) * speed - between(fx, 10, 50),
        shape: 'puff', size: between(fx, Math.max(6, o.size * 0.1), Math.max(12, o.size * 0.22)), grow: 20,
        color: i % 3 === 0 ? C.cream : (i % 3 === 1 ? C.gold : C.orange),
        life: between(fx, 0.55, 0.9), drag: 1.7, alpha: 0.7
      });
    }
    fx.spawn({ x: o.x, y: o.y + o.size * 0.18, shape: 'ring', size: Math.max(8, o.size * 0.14), grow: o.size * 4.6, color: C.gold, life: 0.36, alpha: 0.85 });
    fx.schedule(0.08, () => {
      fx.spawn({ x: o.x, y: o.y + o.size * 0.18, shape: 'ring', size: Math.max(6, o.size * 0.1), grow: o.size * 3.7, color: C.orange, life: 0.34, alpha: 0.65 });
    });
    fx.schedule(0.16, () => {
      fx.spawn({ x: o.x, y: o.y + o.size * 0.18, shape: 'ring', size: Math.max(5, o.size * 0.08), grow: o.size * 5.2, color: C.cream, life: 0.3, alpha: 0.5 });
    });
    for (let i = 0; i < 10; i++) {
      const angle = between(fx, -Math.PI * 0.85, -Math.PI * 0.15);
      const speed = between(fx, 90, 230);
      fx.spawn({
        x: o.x + between(fx, -o.size * 0.25, o.size * 0.25), y: o.y + o.size * 0.28,
        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, shape: i % 2 === 0 ? 'ray' : 'star',
        size: between(fx, 4, 8), color: i % 2 === 0 ? C.white : C.cream, life: between(fx, 0.5, 0.8),
        gravity: 260, drag: 0.7, rot: between(fx, 0, TAU), vr: between(fx, -5, 5)
      });
    }
  }

  function mateGiant(fx, o) {
    const colors = [C.sky, C.white, C.mint, C.pink, C.lemon];
    for (let i = 0; i < 50; i++) {
      const lane = between(fx, -o.size * 1.3, o.size * 1.3);
      const startX = o.x - o.size * between(fx, 0.5, 1.2);
      const startY = o.y + lane * 0.55;
      const speed = between(fx, Math.max(190, o.size * 4.8), Math.max(320, o.size * 8));
      const shape = i % 4 === 0 ? 'star' : (i % 4 === 1 ? 'ray' : (i % 4 === 2 ? 'puff' : 'dot'));
      fx.spawn({
        x: startX + between(fx, -o.size * 0.4, o.size * 0.4), y: startY,
        vx: speed, vy: between(fx, -0.16, 0.16) * speed - lane * 0.35,
        shape: shape, size: shape === 'puff' ? between(fx, 4, 9) : between(fx, 3, 7),
        color: colors[i % colors.length], life: between(fx, 0.55, 0.95),
        drag: 0.9, alpha: shape === 'puff' ? 0.55 : 0.95,
        rot: between(fx, 0, TAU), vr: between(fx, -4, 4)
      });
    }
    mateStars(fx, o, [C.sky, C.white, C.gold], 22, Math.max(200, o.size * 4.5), 0.5, 0.85, 40);
    fx.spawn({ x: o.x, y: o.y, shape: 'ring', size: Math.max(8, o.size * 0.12), grow: o.size * 4.2, color: C.sky, life: 0.34, alpha: 0.75 });
    fx.schedule(0.07, () => {
      fx.spawn({ x: o.x - o.size * 0.2, y: o.y, shape: 'ring', size: Math.max(6, o.size * 0.08), grow: o.size * 3.4, color: C.white, life: 0.32, alpha: 0.6 });
    });
  }

  function mateVolley(fx, o) {
    const palettes = [
      [C.sky, C.white, C.teal], [C.gold, C.lemon, C.orange], [C.pink, C.white, C.coral],
      [C.mint, C.teal, C.white], [C.violet, C.lilac, C.gold]
    ];
    for (let i = 0; i < 5; i += 1) {
      const palette = palettes[i];
      fx.schedule(i * 0.06, () => {
        const last = i === 4;
        mateStars(fx, o, palette, last ? 34 : 16, last ? Math.max(250, o.size * 6.2) : Math.max(180, o.size * 4.4),
          0.45, last ? 0.95 : 0.72, last ? 150 : 90);
        fx.spawn({
          x: o.x, y: o.y, shape: 'ring', size: Math.max(8, o.size * (0.09 + i * 0.012)),
          grow: o.size * (last ? 4.8 : 3.1), color: palette[0], life: last ? 0.4 : 0.26, alpha: 0.75
        });
        if (last) {
          fx.spawn({ x: o.x, y: o.y, shape: 'star', size: Math.max(12, o.size * 0.25), color: C.gold, life: 0.42, drag: 1.4, rot: between(fx, 0, TAU), vr: 3 });
        }
      });
    }
  }

  function matePiecesAttack(fx, o) {
    const colors = [C.cream, C.gold, C.sky, C.white, C.lemon];
    const spots = [[-1.15, 0.35], [1.15, 0.45], [-0.75, -0.9], [0.85, -0.75]];
    for (let i = 0; i < spots.length; i += 1) {
      const sx = o.x + spots[i][0] * o.size * 0.8;
      const sy = o.y + spots[i][1] * o.size * 0.8;
      fx.schedule(i * 0.055, () => {
        for (let k = 0; k < 10; k += 1) {
          const angle = Math.atan2(o.y - sy, o.x - sx) + between(fx, -0.5, 0.5);
          const speed = between(fx, 120, 260);
          fx.spawn({
            x: sx, y: sy, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
            shape: k % 2 === 0 ? 'star' : 'ray', size: between(fx, 4, 7), color: colors[k % colors.length],
            life: between(fx, 0.32, 0.55), drag: 0.6, rot: between(fx, 0, TAU), vr: between(fx, -5, 5)
          });
        }
        fx.spawn({ x: o.x, y: o.y, shape: 'ring', size: Math.max(7, o.size * (0.08 + i * 0.01)), grow: o.size * 2.9, color: colors[i % colors.length], life: 0.26, alpha: 0.65 });
      });
    }
    fx.schedule(0.23, () => {
      mateStars(fx, o, colors, 34, Math.max(230, o.size * 5.6), 0.5, 0.9, 150);
      fx.spawn({ x: o.x, y: o.y, shape: 'ring', size: Math.max(9, o.size * 0.13), grow: o.size * 4.4, color: C.gold, life: 0.34, alpha: 0.85 });
    });
  }

  function mateMeteor(fx, o) {
    const colors = ['#9be7ff', C.gold, C.lemon, C.orange, C.white];
    mateStars(fx, o, colors, 50, Math.max(250, o.size * 6.6), 0.55, 0.95, 180);
    for (let i = 0; i < 22; i += 1) {
      const k = i / 21;
      fx.schedule(i * 0.012, () => {
        fx.spawn({
          x: o.x + o.size * (0.2 + k * 1.7) + between(fx, -o.size * 0.12, o.size * 0.12),
          y: o.y - o.size * (0.15 + k * 2.6) + between(fx, -o.size * 0.08, o.size * 0.08),
          vx: between(fx, 20, 70), vy: between(fx, -70, -20),
          shape: i % 3 === 0 ? 'puff' : (i % 3 === 1 ? 'dot' : 'star'),
          size: between(fx, 4, 9) * (1 - k * 0.35), color: colors[i % colors.length],
          life: between(fx, 0.35, 0.65), drag: 1.4, alpha: 0.85, rot: between(fx, 0, TAU), vr: between(fx, -4, 4)
        });
      });
    }
    fx.spawn({ x: o.x, y: o.y, shape: 'ring', size: Math.max(9, o.size * 0.13), grow: o.size * 4.8, color: '#9be7ff', life: 0.34, alpha: 0.85 });
    fx.schedule(0.07, () => {
      fx.spawn({ x: o.x, y: o.y, shape: 'ring', size: Math.max(7, o.size * 0.1), grow: o.size * 3.7, color: C.gold, life: 0.32, alpha: 0.7 });
    });
  }

  const MATE_REGISTRY = Object.freeze({
    'victory-1': mateFist,
    'victory-2': mateHammer,
    'victory-3': mateWave,
    'victory-4': mateYarn,
    'victory-5': mateLightning,
    'victory-6': mateEarthquake,
    'victory-7': mateGiant,
    'victory-8': mateVolley,
    'victory-9': matePiecesAttack,
    'victory-10': mateMeteor
  });

  // Реестр: id из shop.js → обработчик. 8 салютов, 4 следа, 3 финала.
  const REGISTRY = Object.freeze({
    firework: Object.freeze({
      'fx-firework-1': fireworkStar,
      'fx-firework-2': fireworkRing,
      'fx-firework-3': fireworkHeart,
      'fx-firework-4': fireworkSnow,
      'fx-firework-5': fireworkRainbow,
      'fx-firework-6': fireworkComet,
      'fx-firework-7': fireworkVolcano,
      'fx-firework-8': fireworkGalaxy
    }),
    trail: Object.freeze({
      'fx-trail-1': trailDust,
      'fx-trail-2': trailBubbles,
      'fx-trail-3': trailStars,
      'fx-trail-4': trailLightning
    }),
    finale: Object.freeze({
      'fx-finale-1': finaleFireworks,
      'fx-finale-2': finaleConfetti,
      'fx-finale-3': finaleSalute
    })
  });

  class Fx {
    // new Fx(canvas, { events?, audio?, settings?, sound?, random? })
    // settings — объект или функция, отдающая profile.settings (если не передан, берётся из
    // ChessKombat.app.store.profile.settings); sound — функция «звук включён» (иначе audio.enabled).
    constructor(canvas, options) {
      const opts = options || {};
      this.canvas = canvas || null;
      this.events = opts.events || null;
      this.audio = opts.audio || null;
      this.settings = opts.settings || null;
      this.sound = typeof opts.sound === 'function' ? opts.sound : null;
      this.random = typeof opts.random === 'function' ? opts.random : Math.random;
      this.context = canvas && typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
      this.width = 0;
      this.height = 0;
      this.ratio = 1;
      this.needsMeasure = true;
      this.particles = [];
      this.shows = [];
      this.time = 0;
      this.handle = 0;
      this.lastTime = null;
      this.destroyed = false;
      this.lastPly = null;
      this.offs = [];
      this.request = typeof root.requestAnimationFrame === 'function' ? root.requestAnimationFrame.bind(root) : null;
      this.cancel = typeof root.cancelAnimationFrame === 'function' ? root.cancelAnimationFrame.bind(root) : null;
      this.frame = timestamp => this.onFrame(timestamp);

      this.eventHandlers = {
        gameStart: state => { this.lastPly = state && Array.isArray(state.san) ? state.san.length : 0; },
        stateChanged: state => this.onState(state),
        gameResult: result => this.onResult(result)
      };
      if (this.events && typeof this.events.on === 'function') {
        for (const name of Object.keys(this.eventHandlers)) {
          const off = this.events.on(name, this.eventHandlers[name]);
          if (typeof off === 'function') this.offs.push(off);
        }
      }
      if (typeof root.addEventListener === 'function') {
        this.onResize = () => { this.resize(); };
        root.addEventListener('resize', this.onResize);
      }
      this.measure();
    }

    // Идёт ли сейчас анимация: есть частицы или отложенные залпы.
    get active() { return this.particles.length > 0 || this.shows.length > 0; }

    // --- размеры холста ---

    measure() {
      const canvas = this.canvas;
      if (!canvas) return false;
      const width = Math.floor(Number(root.innerWidth) || Number(canvas.clientWidth) || Number(canvas.width) || 0);
      const height = Math.floor(Number(root.innerHeight) || Number(canvas.clientHeight) || Number(canvas.height) || 0);
      const ratio = Math.max(1, Number(root.devicePixelRatio) || 1);
      if (!width || !height) { this.needsMeasure = true; return false; }
      this.needsMeasure = false;
      if (width === this.width && height === this.height && ratio === this.ratio) return true;
      this.width = width;
      this.height = height;
      this.ratio = ratio;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      if (canvas.style) {
        canvas.style.width = width + 'px';
        canvas.style.height = height + 'px';
      }
      return true;
    }

    resize() {
      if (this.destroyed) return;
      this.measure();
      this.draw();
    }

    ensure() {
      if (this.canvas && (this.needsMeasure || !this.width || !this.height)) this.measure();
    }

    // --- условия показа ---

    reducedMotion() {
      try {
        if (typeof root.matchMedia === 'function') return !!root.matchMedia(REDUCED_QUERY).matches;
      } catch (error) { /* без matchMedia — движение разрешено */ }
      return false;
    }

    soundOff() {
      if (this.sound) {
        try { return !this.sound(); } catch (error) { /* считаем звук включённым */ }
      }
      if (this.audio && typeof this.audio.enabled === 'boolean') return !this.audio.enabled;
      return false;
    }

    blocked() {
      return this.destroyed || !this.context || this.reducedMotion() || this.soundOff();
    }

    settingsOf() {
      const src = this.settings;
      if (src) {
        try {
          const value = typeof src === 'function' ? src() : src;
          if (value && typeof value === 'object') return value;
        } catch (error) { /* настройки недоступны */ }
      }
      const ns = root.ChessKombat;
      const app = ns && ns.app;
      const value = app && app.store && app.store.profile && app.store.profile.settings;
      return value && typeof value === 'object' ? value : null;
    }

    // Куплен ли эффект: если настройки недоступны вовсе (прямой вызов вне игры) — не ограничиваем.
    owned(kind, id) {
      const settings = this.settingsOf();
      if (!settings) return true;
      return settings[kind] === id;
    }

    // --- точки: квадрат доски (0…63) или { x, y } ---

    squarePoint(square) {
      const doc = root.document;
      if (!doc || typeof doc.getElementById !== 'function') return null;
      const board = doc.getElementById('board');
      if (!board || typeof board.querySelector !== 'function') return null;
      const cell = board.querySelector('[data-square="' + square + '"]');
      if (!cell || typeof cell.getBoundingClientRect !== 'function') return null;
      const rect = cell.getBoundingClientRect();
      if (!rect || (!rect.width && !rect.height)) return null;
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }

    pointOf(value) {
      if (value && typeof value === 'object') {
        const x = Number(value.x);
        const y = Number(value.y);
        if (Number.isFinite(x) && Number.isFinite(y)) return { x: x, y: y };
        return null;
      }
      const square = Number(value);
      if (!Number.isInteger(square) || square < 0 || square > 63) return null;
      return this.squarePoint(square);
    }

    // --- частицы ---

    spawn(props) {
      if (this.destroyed || this.particles.length >= MAX_PARTICLES) return null;
      const particle = Object.assign({
        x: 0, y: 0, vx: 0, vy: 0, age: 0, life: 1, size: 4, color: C.white,
        shape: 'dot', rot: 0, vr: 0, gravity: 0, drag: 0, alpha: 1, grow: 0
      }, props);
      if (!Number.isFinite(particle.x)) particle.x = 0;
      if (!Number.isFinite(particle.y)) particle.y = 0;
      if (!(particle.life > 0)) particle.life = 0.5;
      this.particles.push(particle);
      return particle;
    }

    // Отложенный залп (финал/комета): выполнится в step(), когда дойдёт время.
    schedule(delay, fn) {
      if (this.destroyed || typeof fn !== 'function') return null;
      const entry = { at: this.time + Math.max(0, Number(delay) || 0), fn: fn };
      this.shows.push(entry);
      return entry;
    }

    // --- публичный API ---

    // Салют из точки (по умолчанию центр экрана). Возвращает число появившихся частиц.
    firework(id, origin) {
      if (this.blocked()) return 0;
      const make = Object.prototype.hasOwnProperty.call(REGISTRY.firework, id) ? REGISTRY.firework[id] : null;
      if (!make || !this.owned('firework', id)) return 0;
      this.ensure();
      const before = this.particles.length;
      make(this, originOf(this, origin));
      this.start();
      return this.particles.length - before;
    }

    // Финал победы. Возвращает число появившихся частиц (отложенные залпы добавятся позже).
    finale(id) {
      if (this.blocked()) return 0;
      const make = Object.prototype.hasOwnProperty.call(REGISTRY.finale, id) ? REGISTRY.finale[id] : null;
      if (!make || !this.owned('finale', id)) return 0;
      this.ensure();
      const before = this.particles.length;
      make(this);
      this.start();
      return this.particles.length - before;
    }

    // Эффект после мата: виден даже при выключенном звуке, но уважает reduced-motion.
    // info: { x, y, size, color, delay (удар), scatter (разлёт), targets: [{ x, y, size }] }.
    mate(id, info) {
      if (this.destroyed || !this.context || this.reducedMotion()) return 0;
      const make = Object.prototype.hasOwnProperty.call(MATE_REGISTRY, id) ? MATE_REGISTRY[id] : null;
      if (!make || !info || typeof info !== 'object') return 0;
      const x = Number(info.x);
      const y = Number(info.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return 0;
      this.ensure();
      const size = Math.max(14, Number(info.size) || 48);
      const o = { x: x, y: y, size: size, color: typeof info.color === 'string' ? info.color : C.gold };
      const hit = Math.max(0, Number(info.delay) || 0);
      const fire = () => make(this, o);
      if (hit > 0) this.schedule(hit, fire); else fire();
      const scatter = Math.max(0, Number(info.scatter) || hit + 0.12);
      const targets = Array.isArray(info.targets) ? info.targets : [];
      let planned = 1;
      for (const target of targets) {
        const tx = Number(target && target.x);
        const ty = Number(target && target.y);
        if (!Number.isFinite(tx) || !Number.isFinite(ty)) continue;
        const ts = Math.max(10, Number(target && target.size) || size * 0.5);
        const colors = [C.gold, C.lemon, C.sky, o.color, C.white];
        const delay = scatter + ((planned * 37) % 7) / 100;
        this.schedule(delay, () => matePieceBurst(this, { x: tx, y: ty, size: ts }, colors));
        planned += 1;
      }
      this.start();
      return planned;
    }

    // След за фигурой: купленный след из profile.settings.trail; from/to — квадраты 0…63 или точки.
    trail(from, to) {
      if (this.blocked()) return 0;
      const settings = this.settingsOf();
      const id = settings && typeof settings.trail === 'string' ? settings.trail : '';
      const make = id && Object.prototype.hasOwnProperty.call(REGISTRY.trail, id) ? REGISTRY.trail[id] : null;
      if (!make) return 0;
      const a = this.pointOf(from);
      const b = this.pointOf(to);
      if (!a || !b) return 0;
      this.ensure();
      const before = this.particles.length;
      make(this, a, b);
      this.start();
      return this.particles.length - before;
    }

    // --- события игры ---

    onState(state) {
      if (!state || !Array.isArray(state.san)) return;
      const ply = state.san.length;
      if (this.lastPly === null) { this.lastPly = ply; return; }
      if (ply > this.lastPly && state.viewPly === ply && state.lastMove) {
        this.trail(state.lastMove.from, state.lastMove.to);
      }
      this.lastPly = ply;
    }

    onResult(result) {
      const summary = result && result.summary;
      if (!summary || summary.result !== 'win') return;
      const settings = this.settingsOf();
      if (!settings) return;
      if (typeof settings.finale === 'string' && settings.finale) this.finale(settings.finale);
      if (typeof settings.firework === 'string' && settings.firework) this.firework(settings.firework);
    }

    // --- цикл отрисовки ---

    start() {
      if (this.destroyed || this.handle || !this.request || !this.active) return;
      this.handle = this.request(this.frame);
    }

    onFrame(timestamp) {
      this.handle = 0;
      if (this.destroyed) return;
      if (this.needsMeasure) this.measure();
      const dt = this.lastTime === null ? 0 : Math.min(MAX_DT, Math.max(0, (Number(timestamp) - this.lastTime) / 1000));
      this.lastTime = Number(timestamp);
      this.step(dt);
      this.draw();
      if (this.active) this.handle = this.request(this.frame);
      else this.lastTime = null;
    }

    step(dt) {
      this.time += dt;
      if (this.shows.length) {
        const due = [];
        const rest = [];
        for (const show of this.shows) {
          if (show.at <= this.time) due.push(show); else rest.push(show);
        }
        if (due.length) {
          this.shows = rest;
          for (const show of due) {
            try { show.fn(); } catch (error) { /* залп не должен ломать остальные */ }
          }
        }
      }
      if (!this.particles.length) return;
      for (const p of this.particles) {
        p.age += dt;
        if (p.age < 0) continue;
        if (p.orbit) {
          const o = p.orbit;
          const angle = o.angle + o.av * p.age;
          const radius = o.r + o.rv * p.age;
          p.x = o.ox + Math.cos(angle) * radius;
          p.y = o.oy + Math.sin(angle) * radius;
          if (p.vr) p.rot += p.vr * dt;
          continue;
        }
        if (p.arc) {
          p.r += p.rv * dt;
          continue;
        }
        if (p.gravity) p.vy += p.gravity * dt;
        if (p.drag) {
          const k = Math.max(0, 1 - p.drag * dt);
          p.vx *= k;
          p.vy *= k;
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        if (p.vr) p.rot += p.vr * dt;
        if (p.grow) p.size += p.grow * dt;
      }
      if (this.particles.some(p => p.age >= p.life)) {
        this.particles = this.particles.filter(p => p.age < p.life);
      }
    }

    clear() {
      const ctx = this.context;
      if (!ctx) return;
      try {
        ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
        ctx.globalAlpha = 1;
        ctx.clearRect(0, 0, this.width, this.height);
      } catch (error) { /* холст недоступен */ }
    }

    draw() {
      const ctx = this.context;
      if (!ctx || !this.width || !this.height) return;
      try {
        ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
        ctx.clearRect(0, 0, this.width, this.height);
        for (const p of this.particles) {
          if (p.age < 0) continue;
          const fade = Math.max(0, Math.min(1, 1 - p.age / p.life));
          if (fade <= 0) continue;
          ctx.globalAlpha = Math.max(0, Math.min(1, (p.alpha === undefined ? 1 : p.alpha) * fade));
          drawParticle(ctx, p, fade);
        }
        ctx.globalAlpha = 1;
      } catch (error) { /* рисование не должно ломать игру */ }
    }

    // Остановить цикл, снять слушатели, очистить холст. Повторный вызов безопасен.
    destroy() {
      if (this.destroyed) return;
      this.destroyed = true;
      if (this.handle && this.cancel) {
        try { this.cancel(this.handle); } catch (error) { /* кадр уже отменён */ }
      }
      this.handle = 0;
      for (const off of this.offs) {
        try { off(); } catch (error) { /* подписка уже снята */ }
      }
      this.offs = [];
      if (this.onResize && typeof root.removeEventListener === 'function') {
        root.removeEventListener('resize', this.onResize);
      }
      this.onResize = null;
      this.particles = [];
      this.shows = [];
      this.lastTime = null;
      this.clear();
    }
  }

  Fx.REGISTRY = REGISTRY;
  Fx.MATE_REGISTRY = MATE_REGISTRY;
  Fx.PALETTE = C;
  Fx.RAINBOW = RAINBOW;
  Fx.MAX_PARTICLES = MAX_PARTICLES;
  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.Fx = Fx;
  if (typeof module !== 'undefined') module.exports = { Fx, REGISTRY, MATE_REGISTRY, PALETTE: C, RAINBOW, MAX_PARTICLES };
})(globalThis);
