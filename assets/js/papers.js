/* ==========================================================================
   papers.js: the selected publications on the homepage.

   Each paper shows its own figure. A swipe or an arrow opens a second slide with a
   small model of the paper's main idea. It is computed in the page on synthetic
   data and has one coral handle to drag. Without this script the list shows the
   figures only.

     1  Numerics
     2  Models       spto, kbbcm, criticoder, drift, controller
     3  Scenes       one drawing and one handle per model
     4  Slides       swipe, drag, arrows
   ========================================================================== */

(() => {
  'use strict';

  /* -- 1  Numerics -------------------------------------------------------- */

  const range = (n, f) => Array.from({ length: n }, (_, i) => f(i));
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const random = s => () => {
    s = s + 0x6D2B79F5 | 0;
    let t = Math.imul(s ^ s >>> 15, 1 | s);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
  const normal = seed => {
    const r = random(seed);
    return () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  };
  /* Least squares through the normal equations. The factor is reused for every right-hand side. */
  const lsq = (F, eps = 0) => {
    const n = F[0].length, L = range(n, i => range(n, j => F.reduce((s, f) => s + f[i] * f[j], i === j ? eps : 0)));
    for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
      let s = L[i][j];
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      L[i][j] = i === j ? Math.sqrt(s) : s / L[j][j];
    }
    return y => {
      const b = range(n, i => F.reduce((s, f, r) => s + f[i] * y[r], 0));
      for (let i = 0; i < n; i++) { for (let k = 0; k < i; k++) b[i] -= L[i][k] * b[k]; b[i] /= L[i][i]; }
      for (let i = n - 1; i >= 0; i--) { for (let k = i + 1; k < n; k++) b[i] -= L[k][i] * b[k]; b[i] /= L[i][i]; }
      return b;
    };
  };
  /* A smooth bump around hour c of the day */
  const near = (t, c, w) => { const d = Math.min(Math.abs(t - c), 24 - Math.abs(t - c)); return Math.exp(-d * d / (2 * w * w)); };

  /* -- 2  Models ---------------------------------------------------------- */

  /* SPTO: one price forecast with two training losses, and the exact pump schedule for each forecast */
  const spto = () => {
    const T = [...Array(24).keys()];
    const price = T.map(t => 58 + 34 * near(t, 7.6, 1.7) + 62 * near(t, 18.8, 2.1) - 30 * near(t, 12.8, 2.3) - 16 * near(t, 3, 2.6));
    const demand = T.map(t => Math.round(3.2 + 3.6 * near(t, 7.8, 2.2) + 3.4 * near(t, 19, 2.6) + 1.9 * near(t, 13, 3)));
    const FLOW = 4, ENERGY = [0, 1, 2.15, 3.45], CAP = 26, START = 10;   // flow per pump, energy of 0 to 3 pumps, tank, first level
    /* Dynamic program over the tank level: least cost, level within its limits, last level at least the first */
    const schedule = p => {
      let V = range(CAP + 1, l => l < START ? 1e9 : 0);
      const best = [];
      for (let t = 23; t >= 0; t--) {
        best[t] = [];
        V = V.map((_, l) => {
          let b = 1e12;
          for (let n = 0; n < 4; n++) {
            const x = l + FLOW * n - demand[t];
            if (x < 0 || x > CAP) continue;
            const v = p[t] * ENERGY[n] + V[x];
            if (v < b - 1e-9) { b = v; best[t][l] = n; }
          }
          return b;
        });
      }
      let l = START;
      return T.map(t => { const n = best[t][l]; l += FLOW * n - demand[t]; return n; });
    };
    const cost = u => u.reduce((s, n, t) => s + price[t] * ENERGY[n], 0), ideal = schedule(price);
    /* The forecast has four coefficients, so it cannot follow every detail of the price */
    const F = T.map(t => [1, near(t, 8.5, 2.4), near(t, 17, 3.4), near(t, 3.6, 2.8)]), fit = lsq(F), at = w => F.map(f => dot(f, w));
    const w0 = fit(price);
    let w1 = w0;
    /* Decision cost: subgradient steps on the SPTO+ surrogate, averaged over 32 sampled prices */
    const g = normal(5), noise = range(16, () => T.map(g));
    noise.push(...noise.map(e => e.map(v => -v)));
    for (let k = 1; k <= 60; k++) {
      const m = at(w1), d = T.map(() => 0);
      for (const e of noise) schedule(T.map(t => 2 * (m[t] + 4 * e[t]) - price[t])).forEach((n, t) => { d[t] += (ENERGY[ideal[t]] - ENERGY[n]) / 16; });
      const s = fit(d);
      w1 = w1.map((v, i) => v - 4 / Math.sqrt(k / 10 + 1) * s[i]);
    }
    /* k = 0: trained on the forecast error, k = 1: trained on the schedule cost */
    return {
      price, ideal,
      solve(k) { const m = at(mix(w0, w1, k)), u = schedule(m); return { m, u, extra: (cost(u) / cost(ideal) - 1) * 100 }; }
    };
  };

  /* KbBcM: feature weights from a lag penalty distance, then a masked Markov chain on the error states */
  const kbbcm = (seed = 8) => {
    const N = 120, SHOW = 26, FROM = N - SHOW, g = normal(seed), w = [], y = [];
    let a = 0, b = 0, drift = 0;
    for (let t = 0; t < N; t++) {
      a = 1.35 * a - 0.62 * b + g();
      b = w[t - 1] ?? 0;
      w.push(a);
      drift = 0.93 * drift + 0.42 * g();
      y.push(100 + 3.2 * a + 1.6 * drift);
    }
    const back = (t, k) => y[Math.max(0, t - k)];
    const temperature = w.map(v => 100 + 3.2 * v + 0.9 * g());
    let h = 0;
    const X = [temperature, y.map((_, t) => back(t, 1)), y.map((_, t) => (back(t, 1) + back(t, 2) + back(t, 3)) / 3),
      y.map(() => 100 + 4 * (h = 0.6 * h + g()))];
    /* The second sum collects the days on which the feature moves against the demand */
    const distance = (x, penalty) => {
      let same = 0, against = 0;
      for (let t = 1; t < FROM; t++) {
        const p = x[t] - x[t - 1], q = y[t] - y[t - 1];
        if (p * q >= 0) same += p - q; else against += Math.abs(p - q);
      }
      return (same + penalty * against) / (FROM - 1) / 3;
    };
    const SIGMA = 0.42, score = s => Math.tan(Math.exp(-s * s / (2 * SIGMA * SIGMA)) / (Math.sqrt(2 * Math.PI) * SIGMA));
    const EDGE = [-Infinity, -0.03, -0.012, 0.012, 0.03, Infinity], MIDDLE = [-0.045, -0.02, 0, 0.02, 0.045];
    const correct = f => {
      const state = f.map((v, t) => { const r = (v - y[t]) / v; return MIDDLE.findIndex((_, i) => r >= EDGE[i] && r < EDGE[i + 1]); });
      const count = range(5, () => Array(5).fill(0));
      for (let t = 1; t < FROM; t++) count[state[t - 1]][state[t]]++;
      return f.map((v, t) => {
        if (!t) return v;
        const i = state[t - 1], total = count[i].reduce((p, q) => p + q) || 1;
        return v * (1 - count[i].reduce((s, n, j) => s + (MIDDLE[i] * MIDDLE[j] >= 0 ? n / total * MIDDLE[j] : 0), 0));
      });
    };
    return {
      y: y.slice(FROM),
      solve(penalty, second) {
        const k = X.map(x => score(distance(x, penalty))), sum = k.reduce((p, q) => p + q), weights = k.map(v => v / sum);
        let f = y.map((_, t) => X.reduce((s, x, j) => s + weights[j] * x[t], 0));
        if (second) f = mix(f, correct(f), second);
        /* Definition 1 of the paper: a day is free of lag when the error is at most the change since the day before */
        let free = 0, error = 0;
        for (let t = FROM; t < N; t++) { free += Math.abs(y[t] - f[t]) <= Math.abs(y[t] - y[t - 1]); error += Math.abs(y[t] - f[t]) / y[t]; }
        return { f: f.slice(FROM), weights, free: 100 * free / SHOW, error: 100 * error / SHOW };
      }
    };
  };

  /* CritiCoder: the Coder explains the measured inputs, the Critic an explicit disturbance, in two alternating loops */
  const criticoder = (seed = 5) => {
    const g = normal(seed), hours = range(48, i => i / 2);
    const flow = hours.map(t => near(t, 8, 2.2) + 0.85 * near(t, 19, 2.6) + 0.4 * near(t, 13, 3));
    const pump = hours.map(t => 0.5 * near(t, 9.5, 3) + 0.7 * near(t, 20, 3) + 0.15 * Math.sin(t));
    const clean = hours.map((_, i) => 32 - 4.2 * flow[i] + 2.6 * pump[i] + 0.08 * g());
    const F = hours.map((_, i) => [1, flow[i], pump[i], flow[i] ** 2]), fit = lsq(F, 1e-6), at = w => F.map(f => dot(f, w));
    return {
      hours, clean,
      solve(size, hour) {
        const y = clean.map((v, i) => v - size * near(hours[i], hour, 0.95)), one = at(fit(y));
        let extra = y.map(() => 0), coder = one;
        for (let k = 0; k < 80; k++) {
          coder = at(fit(y.map((v, i) => v - extra[i])));
          extra = y.map((v, i) => { const r = v - coder[i]; return Math.sign(r) * Math.max(0, Math.abs(r) - 0.15); });
        }
        return { y, one, coder, extra };
      }
    };
  };

  /* DRIFT: guided denoising of a bundle of trajectories. A path is a straight line plus sine modes. */
  const N = 24, M = N - 1, STEPS = 24, SEEN = 10, TALL = 9;              // segments, modes, steps, modes the guidance sees, height in metres
  const SIN = range(M, i => Float64Array.from(range(M, m => Math.sqrt(2 / N) * Math.sin(Math.PI * (m + 1) * (i + 1) / N))));
  const VAR = range(M, m => 10.24 / (m + 1) ** 4);
  const SIG = range(STEPS + 1, i => i < STEPS ? (1.7 ** 0.25 + i / (STEPS - 1) * (0.03 ** 0.25 - 1.7 ** 0.25)) ** 4 : 0);
  const ring = (x, y, r) => range(28, i => [x + r * Math.cos(i * Math.PI / 14), y + r * Math.sin(i * Math.PI / 14)]);
  const box = (x, y, w, h, a) => [[-w, -h], [w, -h], [w, h], [-w, h]]
    .map(([p, q]) => [x + (p * Math.cos(a) - q * Math.sin(a)) / 2, y + (p * Math.sin(a) + q * Math.cos(a)) / 2]);
  const SCENE = { wide: 16, robot: [1.9, 4.5], target: [13.9, 5.8], limit: [12.6, 15.1, 1.1, 7.9], obstacles: [ring(5.3, 3.5, 1.2), box(9.2, 6.5, 2, 1.4, 0.4)] };
  const NODES = SCENE.obstacles.flatMap(p => p.flatMap((a, i) => {
    const b = p[(i + 1) % p.length], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.7));
    return p.length > 9 && i % 2 ? [] : range(n, k => mix(a, b, k / n));
  }));
  /* Each step takes the posterior mean under the smoothness prior and the target, then moves it away
     from the obstacle points by a preconditioned gradient. Returns paths[k][step] = [[x, y], ...]. */
  const denoise = (target, count, seed) => {
    const g = normal(seed), zero = () => new Float64Array(M), { robot } = SCENE;
    const at = (o, e, c, i) => { let v = o + (e - o) * i / N; const f = SIN[i - 1]; for (let m = 0; m < c.length; m++) v += f[m] * c[m]; return v; };
    return range(count, () => {
      const modes = [zero(), zero()], out = [];
      let s = SIG[0], end = target.map(v => v + s * 0.7 * g());
      for (let m = 0; m < M; m++) for (const c of modes) c[m] = Math.sqrt(VAR[m] + s * s) * g();
      const record = () => out.push(range(N + 1, i => i === 0 ? robot : i === N ? end : [at(robot[0], end[0], modes[0], i), at(robot[1], end[1], modes[1], i)]));
      record();
      for (let q = 0; q < STEPS; q++) {
        s = SIG[q];
        const s1 = SIG[q + 1], s2 = s * s, A = end.map((v, a) => (v / s2 + 2500 * target[a]) / (1 / s2 + 2500));
        const B = modes.map(c => c.map((v, m) => v * VAR[m] / (VAR[m] + s2))), D = B.map(b => b.slice()), low = D.map(d => d.subarray(0, SEEN));
        const h2 = (0.72 + 0.7 * s) ** 2, reach = 7 * h2, gx = zero(), gy = zero();
        for (let it = 0; it < 4; it++) {
          let top = 0;
          for (let i = 0; i < M; i++) {
            const x = at(robot[0], A[0], low[0], i + 1), y = at(robot[1], A[1], low[1], i + 1);
            let fx = 0, fy = 0, L = 0;
            for (const node of NODES) {
              const dx = x - node[0], dy = y - node[1], r = dx * dx + dy * dy;
              if (r < reach) { const e = Math.exp(-r / (2 * h2)) / h2; fx += e * dx; fy += e * dy; L += e; }
            }
            if (y < 0.5) { fy += 2 * (0.5 - y); L += 2; } else if (y > TALL - 0.5) { fy -= 2 * (y - TALL + 0.5); L += 2; }
            gx[i] = fx; gy[i] = fy;
            if (L > top) top = L;
          }
          for (let m = 0; m < SEEN; m++) {
            const v = VAR[m] * s2 / (VAR[m] + s2) * 30, z = 0.9 / (1 + v * top);
            let a = 0, b = 0;
            for (let i = 0; i < M; i++) { a += SIN[i][m] * gx[i]; b += SIN[i][m] * gy[i]; }
            D[0][m] += z * (B[0][m] - D[0][m] + v * a);
            D[1][m] += z * (B[1][m] - D[1][m] + v * b);
          }
        }
        const nu = 0.7 * s1 * Math.sqrt(1 - s1 * s1 / s2), k = Math.sqrt(s1 * s1 - nu * nu) / s;
        for (let m = 0; m < M; m++) modes.forEach((c, a) => { c[m] = D[a][m] + k * (c[m] - D[a][m]) + nu * g(); });
        end = end.map((v, a) => A[a] + k * (v - A[a]) + nu * g());
        record();
      }
      return out;
    });
  };
  const inside = (p, o) => {
    let c = false;
    o.forEach((a, i) => { const b = o[(i + 1) % o.length]; if (a[1] > p[1] !== b[1] > p[1] && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c; });
    return c;
  };
  /* Distance of a path from the obstacles, or 0 when it enters one or leaves the scene */
  const clearance = f => {
    let c = 9;
    for (let i = 0; i < 2 * N; i++) {
      const p = i % 2 ? mix(f[i >> 1], f[(i >> 1) + 1], 0.5) : f[i >> 1];
      if (p[1] < 0 || p[1] > TALL || SCENE.obstacles.some(o => inside(p, o))) return 0;
      for (const n of NODES) c = Math.min(c, Math.hypot(p[0] - n[0], p[1] - n[1]));
    }
    return c;
  };
  const pathLength = f => f.reduce((s, p, i) => i ? s + Math.hypot(p[0] - f[i - 1][0], p[1] - f[i - 1][1]) : 0, 0);

  /* Constrained control: actor-critic learning with a bounded input and a state limit, from two sets of initial weights */
  const controller = () => {
    const DT = 0.1, U = 1.6, LIMIT = 1.2, R = 0.15, GAMMA = 0.98, AX = 2.5, AY = 1.5, CX = 2.4, CY = 1.45, ITER = 20;
    /* Weights fitted offline to trajectories of nonlinear model predictive control of the same Van der Pol system */
    const W0 = [6.3883, 1.906, 1.4527, .3386, .1432, -.9449, .6036, .0584, .0668, -.1856, -.3236, -.1458, -.551, .0874, .024, .2647, -.3111, .0339, -.2241, -.1054, -.1856, -.2846, -.0787, -.0038, -.1183, -.0985];
    const T0 = [-2.6169, -4.2363, -3.2768, 8.1866, 3.9528, -1.8782, 3.9551, -1.808, -2.4803, -.9935, -.1237, 3.6975];
    const over = y => Math.max(0, Math.abs(y) - LIMIT + 0.1), mono = (ds, f) => ds.flatMap(d => range(d + 1, i => f(d - i, i)));
    const psi = (x, y) => mono([1, 3, 5], (a, b) => (x / AX) ** a * (y / AY) ** b);
    const phi = (x, y) => [...mono([2, 4, 6, 8], (a, b) => (x / AX) ** a * (y / AY) ** b), 4 * over(y) ** 2, 4 * over(y) ** 2 * x / AX * Math.sign(y)];
    const dphi = (x, y) => [...mono([2, 4, 6, 8], (a, b) => b ? b * (x / AX) ** a * (y / AY) ** (b - 1) / AY : 0), 8 * over(y) * Math.sign(y), 8 * over(y) * x / AX];
    const next = (x, y, u) => [x + DT * y, y + DT * (-x + (1 - x * x) * y + u)], cost = (x, y, u) => DT * (x * x + 0.3 * y * y + R * u * u + 60 * over(y) ** 2);
    const X = range(17 * 13, i => [(Math.floor(i / 13) / 8 - 1) * CX, (i % 13 / 6 - 1) * CY]), G = X.map(s => psi(...s));
    const critic = lsq(X.map(s => phi(...s)), 1e-3), actor = lsq(G, 1e-3);
    const train = (w, th) => {
      const all = [th];
      for (let k = 0; k < ITER; k++) {
        const to = [], v = w;
        w = critic(X.map(([x, y], i) => {
          const u = U * Math.tanh(dot(th, G[i])), n = next(x, y, u);
          to.push(n);
          return cost(x, y, u) + GAMMA * dot(v, phi(clamp(n[0], -CX, CX), clamp(n[1], -CY, CY)));
        }));
        th = mix(th, actor(to.map(n => clamp(-GAMMA * dot(w, dphi(...n)) / (2 * R * U), -2.2, 2.2))), 0.5);
        all.push(th);
      }
      return all;
    };
    const g = normal(15);
    return {
      LIMIT, ITER, runs: [train(W0, T0), train(range(26, g), range(12, () => 1.2 * g()))],
      roll(th, start) {
        const p = [start];
        for (let k = 0; k < 120; k++) {
          const [x, y] = p[k];
          p.push(next(x, y, U * Math.tanh(dot(th, psi(x, y)))));
          if (Math.abs(p[k + 1][1]) > 5) break;
        }
        return p;
      }
    };
  };

  if (typeof document === 'undefined') { globalThis.PaperModels = { spto, kbbcm, criticoder, denoise, clearance, controller, SCENE }; return; }

  /* -- 3  Scenes ---------------------------------------------------------- */

  /* Every scene is one drawing with one coral handle. The handle is the only control. */
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const INK = '#17202a', MUTED = '#66717d', RULE = '#dfe4e8', GREY = '#a3adb7', TEAL = '#31859a', DEEP = '#23606f', CORAL = '#ea7f6f', RED = '#c4503e';
  const FONT = '"IBM Plex Serif", Georgia, serif', PAD = 14;
  const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const blend = (a, b, t) => `rgb(${mix(rgb(a), rgb(b), t).map(Math.round).join(' ')})`;
  const near1 = (now, to, dt, rate = 9) => now + (to - now) * (1 - Math.exp(-rate * dt));
  const follow = (now, to, dt, rate) => to.map((v, i) => near1(now[i] ?? v, v, dt, rate));

  const line = (c, p) => { c.beginPath(); p.forEach((q, i) => i ? c.lineTo(...q) : c.moveTo(...q)); };
  /* A smooth curve through the points */
  const curve = (c, p, start = true) => {
    if (start) { c.beginPath(); c.moveTo(...p[0]); }
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[Math.max(0, i - 1)], b = p[i], d = p[i + 1], e = p[Math.min(p.length - 1, i + 2)];
      c.bezierCurveTo(b[0] + (d[0] - a[0]) / 6, b[1] + (d[1] - a[1]) / 6, d[0] - (e[0] - b[0]) / 6, d[1] - (e[1] - b[1]) / 6, d[0], d[1]);
    }
  };
  const ink = (c, color, width, dash = [], alpha = 1) => {
    c.globalAlpha = alpha; c.strokeStyle = color; c.lineWidth = width; c.setLineDash(dash); c.stroke();
    c.globalAlpha = 1; c.setLineDash([]);
  };
  const fill = (c, color, alpha = 1) => { c.globalAlpha = alpha; c.fillStyle = color; c.fill(); c.globalAlpha = 1; };
  const disc = (c, x, y, r, color, alpha) => { c.beginPath(); c.arc(x, y, r, 0, 2 * Math.PI); fill(c, color, alpha); };
  const write = (c, s, x, y, color = MUTED, align = 'left', font = `12px ${FONT}`) => {
    c.font = font; c.textAlign = align; c.fillStyle = color; c.fillText(s, x, y);
    return c.measureText(s).width;
  };
  /* The names of the lines, each in the color of its line */
  const names = (c, items) => { let x = PAD; for (const [s, color] of items) x += write(c, s, x, 21, color) + 13; };
  const result = (c, w, value, unit) => {
    const u = write(c, unit, w - PAD, 21, MUTED, 'right');
    write(c, value, w - PAD - u - 5, 21, INK, 'right', `600 15px ${FONT}`);
  };
  /* A rail along the lower edge that carries the handle from one method to the other */
  const rail = (left, right, stops = []) => {
    let x0 = 90, x1 = 200;
    return {
      at: (k, w, h) => [x0 + k * (x1 - x0), h - 17],
      read: x => clamp((x - x0) / (x1 - x0), 0, 1),
      draw(c, w, h, k) {
        x0 = PAD + write(c, left, PAD, h - 13, k < 0.5 ? INK : MUTED) + 20;
        x1 = w - PAD - write(c, right, w - PAD, h - 13, k < 0.5 ? MUTED : INK, 'right') - 20;
        line(c, [[x0, h - 17], [x1, h - 17]]); ink(c, RULE, 2);
        for (const s of stops) disc(c, x0 + s * (x1 - x0), h - 17, 2.5, GREY);
      }
    };
  };

  const SCENES = {
    /* Price forecast above, pumps below. A pump that runs above the mean price is coral. */
    spto() {
      const m = spto(), track = rail('train on error', 'train on cost'), mean = m.price.reduce((p, q) => p + q) / 24;
      let k = 0, r = m.solve(0), f = r.m, u = r.u, extra = r.extra;
      const set = v => { k = clamp(v, 0, 1); r = m.solve(k); };
      return {
        name: 'Training objective, from forecast error to schedule cost',
        label: 'Electricity price over one day with its forecast, and the pumps that run each hour. Training on the schedule cost moves the pumps to cheaper hours.',
        value: () => `Cost ${r.extra.toFixed(0)} percent above the best schedule`,
        auto: set, move: x => set(track.read(x)), nudge: dx => set(k + dx / 10), at: (w, h) => track.at(k, w, h),
        draw(c, w, h, dt) {
          f = follow(f, r.m, dt); u = follow(u, r.u, dt); extra = near1(extra, r.extra, dt);
          const cw = (w - 2 * PAD) / 24, X = t => PAD + (t + 0.5) * cw, y1 = h * 0.56, Y = v => y1 - (v - 22) / 100 * (y1 - 34);
          const price = m.price.map((v, t) => [X(t), Y(v)]), shade = c.createLinearGradient(0, 30, 0, y1);
          shade.addColorStop(0, 'rgb(234 127 111 / 42%)'); shade.addColorStop(1, 'rgb(234 127 111 / 3%)');
          c.beginPath(); c.moveTo(price[0][0], y1); c.lineTo(...price[0]); curve(c, price, false); c.lineTo(price[23][0], y1);
          c.fillStyle = shade; c.fill();
          curve(c, price); ink(c, INK, 1.6);
          curve(c, f.map((v, t) => [X(t), Y(v)])); ink(c, TEAL, 2.2, [5, 4]);
          const top = y1 + 9, size = (h - 36 - top) / 3;
          for (let t = 0; t < 24; t++) for (let j = 0; j < 3; j++) {
            c.beginPath(); c.roundRect(PAD + t * cw + 1.2, top + (2 - j) * size + 1.2, cw - 2.4, size - 2.4, 2);
            fill(c, '#eef1f4');
            fill(c, m.price[t] < mean ? TEAL : blend('#f3bdb3', CORAL, clamp((m.price[t] - mean) / 25, 0, 1)), clamp(u[t] - j, 0, 1));
          }
          names(c, [['price', INK], ['forecast', TEAL]]);
          result(c, w, `+${extra.toFixed(0)}%`, 'cost');
          track.draw(c, w, h, k);
        }
      };
    },

    /* The gap between demand and forecast is shaded. The first half of the rail raises the lag
       penalty, the second half adds the correction of repeated errors. */
    kbbcm() {
      const m = kbbcm(), track = rail('no correction', 'bi-correction', [0, 0.5, 1]);
      let k = 0, r = m.solve(0, 0), f = r.f, free = r.free;
      const set = v => { k = clamp(v, 0, 1); r = m.solve(Math.min(1, 2 * k), Math.max(0, 2 * k - 1)); };
      const all = [...m.y, ...r.f], lo = Math.min(...all), hi = Math.max(...all);
      return {
        name: 'Correction, from none to lag penalty to both corrections',
        label: 'Daily water demand and its forecast. The corrections remove the delay of the forecast.',
        value: () => `${r.free.toFixed(0)} percent of the days are free of lag`,
        auto: set, move: x => set(track.read(x)), nudge: dx => set(k + dx / 10), at: (w, h) => track.at(k, w, h),
        draw(c, w, h, dt) {
          f = follow(f, r.f, dt); free = near1(free, r.free, dt);
          const X = t => PAD + t * (w - 2 * PAD) / (m.y.length - 1), Y = v => h - 42 - (v - lo) / (hi - lo) * (h - 78);
          const a = m.y.map((v, t) => [X(t), Y(v)]), b = f.map((v, t) => [X(t), Y(v)]);
          curve(c, a); c.lineTo(...b.at(-1)); curve(c, b.slice().reverse(), false); c.closePath(); fill(c, CORAL, 0.34);
          curve(c, b); ink(c, TEAL, 2.4);
          curve(c, a); ink(c, INK, 1.6);
          names(c, [['demand', INK], ['forecast', TEAL]]);
          result(c, w, `${free.toFixed(0)}%`, 'lag-free');
          track.draw(c, w, h, k);
        }
      };
    },

    /* The handle pulls the measured pressure down. One network follows it, the Coder stays. */
    criticoder() {
      const m = criticoder(), LOW = 26.3, HIGH = 33.3;
      let hour = 15.5, size = 0, r = m.solve(0, hour), box = [1, 1];
      const X = t => PAD + t * (box[0] - 2 * PAD) / 23.5, Y = v => 32 + (HIGH - v) / (HIGH - LOW) * (box[1] - 46);
      const clean = t => { const i = clamp(2 * t, 0, 46.99), j = Math.floor(i); return m.clean[j] + (m.clean[j + 1] - m.clean[j]) * (i - j); };
      const set = (t, s) => { hour = clamp(t, 2, 21.5); size = clamp(s, 0, clean(hour) - LOW); r = m.solve(size, hour); };
      return {
        name: 'Unmeasured disturbance', free: true,
        label: 'Water pressure over one day. A disturbance pulls the fit of one network away from the undisturbed curve. The Coder keeps it, and the Critic takes the disturbance.',
        value: () => `${size.toFixed(1)} metres at ${hour.toFixed(0)} hours`,
        auto: p => set(15.5, 3 * p), at: (w, h) => { box = [w, h]; return [X(hour), Y(clean(hour) - size)]; },
        move: (x, y) => { const t = clamp((x - PAD) / (box[0] - 2 * PAD) * 23.5, 2, 21.5); set(t, clean(t) - HIGH + (y - 32) / (box[1] - 46) * (HIGH - LOW)); },
        nudge: (dx, dy) => set(hour + dx, size + dy * 0.4),
        draw(c, w, h) {
          box = [w, h];
          const p = v => v.map((q, i) => [X(m.hours[i]), Y(q)]), coder = p(r.coder);
          curve(c, coder); curve(c, [coder.at(-1), ...p(r.coder.map((v, i) => v + r.extra[i])).reverse()], false); c.closePath(); fill(c, CORAL, 0.38);
          curve(c, p(r.one)); ink(c, GREY, 2, [5, 4]);
          curve(c, coder); ink(c, TEAL, 2.6);
          for (const q of p(r.y)) disc(c, ...q, 1.8, INK);
          names(c, [['Coder', TEAL], ['Critic', RED], ['one network', MUTED]]);
        }
      };
    },

    /* Noise becomes trajectories toward the target. The robot takes the shortest clear one. */
    drift() {
      let target = SCENE.target, paths, best, clear, clock = 9, scale = 1, stale = false;
      const solve = () => {
        stale = false;
        paths = denoise(target, 14, 9);
        const free = paths.map(p => clearance(p.at(-1)) > 0.3 ? pathLength(p.at(-1)) : Infinity);
        clear = free.filter(isFinite).length;
        best = free.indexOf(Math.min(...free));
      };
      const set = (x, y) => { const [a, b, c, e] = SCENE.limit; target = [clamp(x, a, b), clamp(y, c, e)]; clock = 1.6; stale = true; };
      solve();
      return {
        name: 'Target of the robot', free: true, seconds: 4.4,
        label: 'Top view of a robot, two obstacles and a target. Random points turn into trajectories that lead to the target and avoid the obstacles.',
        value: () => `${clear} of 14 trajectories keep clear of the obstacles`,
        auto: null, enter() { clock = 0; }, release() { clock = 1.8; },
        at: w => { scale = w / SCENE.wide; return target.map(v => v * scale); },
        move: (x, y) => set(x / scale, y / scale), nudge: (dx, dy) => { set(target[0] + 0.3 * dx, target[1] + 0.3 * dy); },
        held: true,
        draw(c, w, h, dt, grabbed) {
          if (stale) solve();
          if (!grabbed) clock += dt;
          scale = w / SCENE.wide;
          const s = scale, px = p => [p[0] * s, p[1] * s], step = clamp(clock / 1.7, 0, 1) * STEPS, i = Math.min(STEPS - 1, Math.floor(step));
          const lines = clamp(step - 9, 0, 8) / 8, now = paths.map(p => p[i].map((q, j) => px(mix(q, p[i + 1][j], step - i))));
          for (const o of SCENE.obstacles) { line(c, o.map(px)); c.closePath(); fill(c, '#eef1f4'); }
          for (const n of NODES) disc(c, ...px(n), 1.5, INK, 0.75);
          if (lines < 1) for (const p of now) for (const q of p.slice(1, -1)) disc(c, ...q, 1.7, TEAL, 0.55 * (1 - lines));
          for (const p of now) { curve(c, p); ink(c, TEAL, 1.2, [], 0.42 * lines); }
          let robot = px(SCENE.robot), show = 1;
          if (best >= 0) {
            curve(c, now[best]); ink(c, DEEP, 2.6, [], clamp(step - STEPS + 4, 0, 4) / 4);
            const go = clamp((clock - 1.9) / 1.5, 0, 1), q = go * go * (3 - 2 * go) * N, j = Math.min(N - 1, Math.floor(q));
            if (clock < 3.9) { robot = mix(now[best][j], now[best][j + 1], q - j); show = 1 - clamp((clock - 3.6) / 0.3, 0, 1); }
            else show = clamp((clock - 3.9) / 0.3, 0, 1);
          }
          disc(c, ...robot, 6, DEEP, show);
          disc(c, ...robot, 2, '#ffffff', show);
        }
      };
    },

    /* State plane with a limit on the second state. The handle is the initial state. */
    controller() {
      const m = controller(), [good, poor] = m.runs.map(r => r[0]), g = random(4);
      const flow = range(70, () => m.roll(good, [5 * g() - 2.5, 2.2 * g() - 1.1])), phase = flow.map(() => 90 * g());
      let start = [2, 0.9], a, b, crossed = false, clock = 0, spin = 0, box = [1, 1];
      const X = x => box[0] / 2 + x * box[0] / 5.4, Y = y => box[1] / 2 - y * box[1] / 3.7, px = p => [X(p[0]), clamp(Y(p[1]), -60, box[1] + 60)];
      const set = (x, y) => {
        start = [clamp(x, -2.3, 2.3), clamp(y, -1, 1)];
        [a, b] = [good, poor].map(w => m.roll(w, start));
        const out = b.findIndex(p => Math.abs(p[1]) > m.LIMIT);
        crossed = out > 0;
        if (!crossed) return;
        const p = b[out - 1], q = b[out], edge = Math.sign(q[1]) * m.LIMIT;
        b = [...b.slice(0, out), mix(p, q, (edge - p[1]) / (q[1] - p[1]))];
      };
      set(...start);
      return {
        name: 'Initial state', free: true, seconds: 4,
        label: 'State plane of a nonlinear system with a limit on the second state. With weights from predictive control the state reaches the origin. With random weights it leaves the limits.',
        value: () => `${start[0].toFixed(1)}, ${start[1].toFixed(1)}`,
        auto: p => { clock = 0; set(2 - 4 * p, 0.9 - 0.5 * p); }, release() { clock = 0; },
        at: (w, h) => { box = [w, h]; return px(start); },
        move: (x, y) => { clock = 0; set((x - box[0] / 2) * 5.4 / box[0], (box[1] / 2 - y) * 3.7 / box[1]); },
        nudge: (dx, dy) => { clock = 0; set(start[0] + 0.15 * dx, start[1] - 0.15 * dy); },
        draw(c, w, h, dt, grabbed) {
          box = [w, h];
          if (!grabbed) clock += dt;
          spin += dt;
          c.fillStyle = '#fdf1ee'; c.fillRect(0, 0, w, Y(m.LIMIT)); c.fillRect(0, Y(-m.LIMIT), w, h);
          for (const s of [1, -1]) { line(c, [[0, Y(s * m.LIMIT)], [w, Y(s * m.LIMIT)]]); ink(c, CORAL, 1); }
          flow.forEach((p, i) => {
            const q = p.map(px), n = Math.floor(spin * 26 + phase[i]) % 100;
            line(c, q); ink(c, TEAL, 1, [], 0.13);
            const part = q.slice(n, n + 7);
            if (part.length > 1) { line(c, part); ink(c, TEAL, 1.6, [], 0.5 * (1 - n / 100)); }
          });
          const A = a.map(px), B = b.map(px), n = Math.floor(clock * 34);
          line(c, B); ink(c, GREY, 2.2, [5, 4]);
          line(c, A); ink(c, TEAL, 2.8);
          disc(c, X(0), Y(0), 5, '#ffffff'); c.beginPath(); c.arc(X(0), Y(0), 5, 0, 2 * Math.PI); ink(c, DEEP, 1.8);
          if (n < B.length) disc(c, ...B[n], 4, MUTED);
          if (crossed) {                                          // the random weights leave the limit here
            const [x, y] = B.at(-1), r = 4.5;
            line(c, [[x - r, y - r], [x + r, y + r]]); ink(c, RED, 2.2);
            line(c, [[x + r, y - r], [x - r, y + r]]); ink(c, RED, 2.2);
          }
          if (n < A.length) disc(c, ...A[n], 4.5, DEEP);
          names(c, [['NMPC weights', TEAL], ['random weights', MUTED]]);
        }
      };
    }
  };

  /* Puts a scene into a slide: canvas, handle, clock */
  const stage = (slide, make) => {
    const view = make(), canvas = document.createElement('canvas'), handle = document.createElement('button'), pen = canvas.getContext('2d');
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', view.label);
    handle.type = 'button';
    handle.className = 'demo__handle';
    handle.setAttribute('aria-roledescription', view.free ? 'movable point' : 'slider handle');
    slide.append(canvas, handle);
    let w = 0, h = 0, until = 0, id = 0, last = 0, grab = null, touched = false, sweep = null;
    const draw = dt => {
      if (!w) return;
      const d = canvas.width / w;
      pen.setTransform(d, 0, 0, d, 0, 0);
      pen.clearRect(0, 0, w, h);
      pen.lineJoin = pen.lineCap = 'round';
      view.draw(pen, w, h, dt, !!grab);
      const [x, y] = view.at(w, h);
      handle.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
    };
    const tell = () => handle.setAttribute('aria-label', `${view.name}. ${view.value()}. Arrow keys move it.`);
    const frame = now => {
      const dt = clamp((now - last) / 1000, 0, 0.05);
      last = now;
      if (sweep) {
        sweep.t = Math.min(1, sweep.t + dt / sweep.seconds);
        view.auto(sweep.t * sweep.t * (3 - 2 * sweep.t));
        if (sweep.t === 1) { sweep = null; view.release?.(); invite(); tell(); }
      }
      draw(dt);
      id = now < until || sweep ? requestAnimationFrame(frame) : 0;
    };
    const run = seconds => {
      if (still.matches) { draw(9); return; }
      until = Math.max(until, performance.now() + 1000 * seconds);
      if (!id) { last = performance.now(); id = requestAnimationFrame(frame); }
    };
    const invite = () => { if (!touched) handle.classList.add('is-inviting'); };
    const take = () => { touched = true; sweep = null; handle.classList.remove('is-inviting'); };
    const place = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const drag = e => {
      const p = place(e);
      view.move(p[0] + grab[0], p[1] + grab[1]);
      run(0.8);
    };
    const drop = () => { if (!grab) return; grab = null; view.release?.(); run(view.seconds || 0.8); tell(); };
    handle.addEventListener('pointerdown', e => {
      if (e.button) return;
      take();
      handle.setPointerCapture(e.pointerId);
      const p = place(e), q = view.at(w, h);
      grab = [q[0] - p[0], q[1] - p[1]];
    });
    /* With a mouse the whole drawing is the handle. A finger can tap a new place and still swipe. */
    canvas.addEventListener('pointerdown', e => {
      if (e.button || e.pointerType !== 'mouse') return;
      take();
      canvas.setPointerCapture(e.pointerId);
      grab = [0, 0];
      drag(e);
    });
    canvas.addEventListener('click', e => {
      if (e.pointerType === 'mouse') return;
      take();
      view.move(...place(e));
      view.release?.();
      run(view.seconds || 0.8);
      tell();
    });
    for (const node of [handle, canvas]) {
      node.addEventListener('pointermove', e => { if (grab) drag(e); });
      for (const n of ['pointerup', 'pointercancel']) node.addEventListener(n, drop);
    }
    handle.addEventListener('keydown', e => {
      const v = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!v || (!view.free && !v[0])) return;
      e.preventDefault();
      take();
      view.nudge(...v);
      view.release?.();
      run(view.seconds || 0.8);
      tell();
    });
    new ResizeObserver(() => {
      if (canvas.clientWidth === w) return;
      [w, h] = [canvas.clientWidth, canvas.clientHeight];
      const d = Math.min(3, devicePixelRatio || 1);
      canvas.width = Math.round(w * d);
      canvas.height = Math.round(h * d);
      draw(0);
      draw(0);
    }).observe(canvas);
    if (document.fonts) document.fonts.ready.then(() => { draw(0); draw(0); });
    tell();
    return {
      /* Plays the scene once, so that the reader sees what the handle does */
      enter() {
        if (still.matches) { if (view.auto) view.auto(1); draw(9); tell(); return; }
        if (view.auto) sweep = { t: 0, seconds: 2.4 };
        else { view.enter(); setTimeout(invite, 2600); }
        run(view.auto ? 2.4 + (view.seconds || 0.8) : view.seconds);
      }
    };
  };

  /* -- 4  Slides ---------------------------------------------------------- */

  const ARROW = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3l5 5-5 5"/></svg>';

  const mount = (item, first) => {
    const figure = item.querySelector('.pub__thumb'), make = SCENES[item.dataset.demo];
    if (!figure || !make) return;
    const media = document.createElement('div'), slides = document.createElement('div'), demo = document.createElement('div'), bar = document.createElement('div');
    media.className = 'pub__media';
    slides.className = 'pub__slides';
    demo.className = 'pub__demo';
    demo.setAttribute('role', 'group');
    demo.setAttribute('aria-label', 'Interactive view with synthetic data');
    demo.inert = true;
    bar.className = 'pub__bar';
    bar.innerHTML = `<button type="button" aria-label="Paper figure">${ARROW}</button><i></i><i></i><button type="button" aria-label="Interactive view">${ARROW}</button>`;
    figure.before(media);
    slides.append(figure, demo);
    media.append(slides, bar);
    figure.draggable = false;
    figure.querySelector('img').draggable = false;

    const buttons = [...bar.querySelectorAll('button')], dots = [...bar.querySelectorAll('i')];
    let scene = null, open = null, entered = false, hint = [];
    const build = () => { scene ||= stage(demo, make); };
    const update = () => {
      const w = slides.clientWidth, p = w ? clamp(slides.scrollLeft / w, 0, 1) : 0;
      if (p > 0) { build(); hint.forEach(a => a.cancel()); hint = []; }
      dots.forEach((dot, i) => { dot.style.opacity = 0.25 + 0.75 * (i ? p : 1 - p); });
      if (p > 0.95 && !entered) { entered = true; scene.enter(); }
      const now = p > 0.5;
      if (now === open) return;
      open = now;
      demo.inert = !open;
      buttons.forEach((b, i) => b.setAttribute('aria-disabled', open === !!i));
    };
    const go = to => { build(); slides.scrollTo({ left: to ? slides.clientWidth : 0, behavior: still.matches ? 'instant' : 'smooth' }); };
    buttons.forEach((b, i) => b.addEventListener('click', () => go(!!i)));
    slides.addEventListener('scroll', update, { passive: true });
    let width = slides.clientWidth;
    new ResizeObserver(() => {
      if (open && slides.clientWidth !== width) slides.scrollTo({ left: slides.clientWidth, behavior: 'instant' });
      width = slides.clientWidth;
      update();
    }).observe(slides);

    /* Mouse: the figure can be dragged aside. Touch and trackpad scroll the strip directly. */
    let drag = null, moved = false;
    figure.addEventListener('pointerdown', e => {
      moved = false;
      if (e.pointerType === 'mouse' && !e.button) drag = e.clientX;
    });
    addEventListener('pointermove', e => {
      if (drag === null) return;
      const dx = e.clientX - drag;
      if (!moved && Math.abs(dx) < 6) return;
      moved = true;
      slides.classList.add('is-dragging');
      slides.scrollLeft = -dx;
    });
    addEventListener('pointerup', e => {
      if (drag === null) return;
      const dx = e.clientX - drag;
      drag = null;
      if (!moved) return;
      go(dx < -slides.clientWidth * 0.18);
      setTimeout(() => slides.classList.remove('is-dragging'), still.matches ? 0 : 450);
    });
    figure.addEventListener('click', e => { if (moved) e.preventDefault(); });
    update();

    /* The first figure moves a little once, to show that there is a second slide */
    new IntersectionObserver((entries, self) => {
      if (!entries.some(e => e.isIntersecting)) return;
      self.disconnect();
      (window.requestIdleCallback || setTimeout)(build);
      if (first && !open && !still.matches) {
        const x = [0, -34, -6, -20, 0].map(v => ({ transform: `translateX(${v}px)` }));
        hint = [figure, demo].map(node => node.animate(x, { duration: 1300, delay: 500, easing: 'ease-in-out' }));
      }
    }, { threshold: 0.7 }).observe(slides);
  };

  const start = () => {
    const items = [...document.querySelectorAll('.pub[data-demo]')];
    items.forEach((item, i) => mount(item, i === 0));
    if (!items.length) return;
    const note = document.createElement('p');
    note.className = 'pub__note';
    note.textContent = 'Interactive views use synthetic data.';
    items[0].parentElement.after(note);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
