// Kleiner Konfetti-Effekt auf einem Canvas (ohne Bibliothek).
const COLORS = ['#f7c948', '#ff6b8b', '#7bd8c8', '#a78bfa', '#ffffff', '#ff9f5a', '#8ec5ff', '#f472b6'];
const MAX_PARTICLES = 420;

const rand = (a, b) => a + Math.random() * (b - a);

export class Confetti {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.parts = [];
    this.raf = 0;
    this.last = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = innerWidth;
    this.h = innerHeight;
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // Explosion rund um ein Rechteck (z. B. den Namen)
  burst(rect, count = 100) {
    const n = Math.round(count * (this.reduced ? 0.35 : 1));
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    for (let i = 0; i < n; i++) {
      if (this.parts.length >= MAX_PARTICLES) break;
      const ang = Math.random() * Math.PI * 2;
      const rx = (rect.width / 2) * rand(0.55, 1.05);
      const ry = (rect.height / 2) * rand(0.55, 1.05);
      const x = cx + Math.cos(ang) * rx;
      const y = cy + Math.sin(ang) * ry;
      const speed = rand(2.5, 9.5);
      this.add({
        x,
        y,
        vx: Math.cos(ang) * speed + rand(-1, 1),
        vy: Math.sin(ang) * speed - rand(2, 5),
        ttl: rand(2600, 4200),
      });
    }
    this.start();
  }

  // Sanfter Regen von oberhalb des Namens
  rain(rect, ms = 2600) {
    const end = performance.now() + ms;
    const step = () => {
      if (performance.now() > end) return;
      const k = this.reduced ? 1 : 3;
      for (let i = 0; i < k; i++) {
        if (this.parts.length >= MAX_PARTICLES) break;
        this.add({
          x: rect.left - rect.width * 0.1 + Math.random() * rect.width * 1.2,
          y: rect.top - rect.height * 0.35 + Math.random() * rect.height * 0.3,
          vx: rand(-0.8, 0.8),
          vy: rand(0.2, 1.6),
          ttl: rand(2800, 4200),
        });
      }
      this.start();
      setTimeout(step, 90);
    };
    step();
  }

  add(base) {
    this.parts.push({
      ...base,
      w: rand(6, 11),
      h: rand(3.5, 6.5),
      rot: rand(0, Math.PI * 2),
      vr: rand(-0.25, 0.25),
      tilt: rand(0, Math.PI * 2),
      vt: rand(0.08, 0.28),
      color: COLORS[(Math.random() * COLORS.length) | 0],
      round: Math.random() < 0.22,
      age: 0,
    });
  }

  start() {
    if (this.raf) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame((t) => this.tick(t));
  }

  tick(t) {
    const dtMs = Math.min(50, t - this.last);
    this.last = t;
    const k = dtMs / 16.67;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.w, this.h);
    const alive = [];
    for (const p of this.parts) {
      p.age += dtMs;
      p.vy += 0.13 * k;
      p.vx *= Math.pow(0.985, k);
      p.vy *= Math.pow(0.992, k);
      p.x += p.vx * k + Math.sin(p.tilt) * 0.5 * k;
      p.y += p.vy * k;
      p.rot += p.vr * k;
      p.tilt += p.vt * k;
      if (p.age > p.ttl || p.y > this.h + 30) continue;
      const fade = Math.min(1, (p.ttl - p.age) / 700);
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.scale(1, Math.cos(p.tilt));
      ctx.fillStyle = p.color;
      if (p.round) {
        ctx.beginPath();
        ctx.arc(0, 0, p.h * 0.6, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      }
      ctx.restore();
      alive.push(p);
    }
    this.parts = alive;
    if (alive.length) {
      this.raf = requestAnimationFrame((tt) => this.tick(tt));
    } else {
      this.raf = 0;
      ctx.clearRect(0, 0, this.w, this.h);
    }
  }
}
