/* ==========================================================================
   dynamics.js: motions of the website.

   There are three, and each one starts when it can be seen or when the pointer
   reaches it, and then comes to rest. With "reduce motion" switched on, only the
   resting state is shown. The page is complete without this script.

     1  Clock and spring
     2  Navigation mark            follows the section that is read
     3  Research figure            one pass through system, model and action:
                                   A  relaxation of an order parameter,
                                      advection and diffusion in the pipes
                                   B  vorticity of a two-dimensional flow
                                   C  heat equation under an optimized input
     4  Trajectory                 reading progress on the path of an oscillator,
                                   with the forecast of a model that improves
   ========================================================================== */

(() => {
  'use strict';

  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const NS = 'http://www.w3.org/2000/svg';
  const svg = (name, attrs = {}) => {
    const node = document.createElementNS(NS, name);
    for (const k in attrs) node.setAttribute(k, attrs[k]);
    return node;
  };
  const n1 = v => v.toFixed(1);

  /* -- 1  Clock and spring ------------------------------------------------- */

  const running = new Map();
  /* Calls draw(t) with t in seconds, and draw(null) once at the end for the resting state. */
  const play = (key, seconds, draw) => {
    if (still.matches || running.has(key)) return;
    const start = performance.now();
    const frame = now => {
      const t = Math.max(0, (now - start) / 1000);
      if (t < seconds) { draw(t); running.set(key, requestAnimationFrame(frame)); }
      else { draw(null); running.delete(key); }
    };
    running.set(key, requestAnimationFrame(frame));
  };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const ease = (t, a, b) => { const p = clamp((t - a) / (b - a), 0, 1); return p * p * (3 - 2 * p); };

  const once = (node, action, options) => {
    const seen = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return;
      seen.disconnect();
      action();
    }, options);
    seen.observe(node);
  };

  /* A value that follows its target as a damped spring. */
  const spring = (draw, w = 18, zeta = 1) => {
    let x = null, v = 0, target = 0, last = 0, id = 0;
    const frame = now => {
      let dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      for (; dt > 0; dt -= 0.004) {
        const h = Math.min(dt, 0.004);
        v += h * (w * w * (target - x) - 2 * zeta * w * v);
        x += h * v;
      }
      if (Math.abs(target - x) < 0.05 && Math.abs(v) < 0.5) { x = target; v = 0; id = 0; }
      else id = requestAnimationFrame(frame);
      draw(x);
    };
    return (to, jump = false) => {
      target = to;
      if (x === null || jump || still.matches) { x = to; v = 0; draw(x); return; }
      if (!id) { last = performance.now(); id = requestAnimationFrame(frame); }
    };
  };

  /* -- 2  Navigation mark ------------------------------------------------- */

  const navMark = () => {
    const bar = document.querySelector('.navbar-collapse');
    const links = bar ? [...bar.querySelectorAll('.navbar-nav .nav-link')] : [];
    const active = links.find(a => a.classList.contains('active'));
    const wide = matchMedia('(min-width: 992px)');
    if (!active) return () => {};

    const mark = document.createElement('span');
    mark.className = 'nav-mark';
    bar.append(mark);
    document.documentElement.classList.add('has-nav-mark');

    const left = spring(x => { mark.style.left = `${n1(x)}px`; });
    const width = spring(x => { mark.style.width = `${n1(Math.max(4, x))}px`; });
    let section = active, pointed = null;
    const place = jump => {
      if (!wide.matches) return;
      const link = pointed || section;
      const box = link.getBoundingClientRect(), frame = bar.getBoundingClientRect();
      const pad = parseFloat(getComputedStyle(link).paddingLeft);
      mark.style.top = `${n1(box.bottom - frame.top)}px`;
      left(box.left - frame.left + pad, jump);
      width(box.width - 2 * pad, jump);
      for (const a of links) a.classList.toggle('is-marked', a === link);
    };
    for (const a of links) {
      a.addEventListener('pointerenter', () => { pointed = a; place(); });
      a.addEventListener('focus', () => { pointed = a; place(); });
      a.addEventListener('blur', () => { pointed = null; place(); });
    }
    bar.addEventListener('pointerleave', () => { pointed = null; place(); });
    addEventListener('resize', () => place(true));
    if (document.fonts) document.fonts.ready.then(() => place(true));
    place(true);
    return name => {
      section = links.find(a => a.textContent.trim() === name) || active;
      place();
    };
  };

  /* -- 3  Research figure ------------------------------------------------- */

  /* A, the structure: an order parameter q = s (cos 2p, sin 2p) on a small grid follows
     q_t = L q_xx + a (1 - |q|^2) q + h (q* - q)  from a random state to the drawn state q*. */
  const orderField = stage => {
    const N = 14, size = N * N, q = new Float32Array(2 * size), rest = new Float32Array(2 * size), next = new Float32Array(2 * size);
    for (let i = 0; i < size; i++) {
      const u = (i % N) / (N - 1), v = Math.floor(i / N) / (N - 1), p = 2 * (4.6 * u + 3.3 * v) * (1 - stage / 2);
      rest[2 * i] = Math.cos(p); rest[2 * i + 1] = Math.sin(p);
    }
    const L = [0.004, 0.04, 0.18][stage];                        // neighbors align more strongly at a later stage
    const at = (x, y) => (clamp(y, 0, N - 1) * N + clamp(x, 0, N - 1)) * 2;
    return {
      stir() { for (let i = 0; i < 2 * size; i++) q[i] = 1.6 * (Math.random() - 0.5); },
      step(count, h) {
        for (let k = 0; k < count; k++) {
          for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
            const i = at(x, y), s = 1 - q[i] * q[i] - q[i + 1] * q[i + 1];
            const e = at(x + 1, y), w = at(x - 1, y), n = at(x, y - 1), d = at(x, y + 1);
            for (let c = 0; c < 2; c++) {
              next[i + c] = q[i + c] + L * (q[e + c] + q[w + c] + q[n + c] + q[d + c] - 4 * q[i + c]) +
                0.12 * s * q[i + c] + h * (rest[i + c] - q[i + c]);
            }
          }
          q.set(next);
        }
      },
      read(u, v) {
        const i = at(Math.round(u * (N - 1)), Math.round(v * (N - 1)));
        return [Math.atan2(q[i + 1], q[i]) / 2, Math.min(1, Math.hypot(q[i], q[i + 1]))];
      }
    };
  };

  const figure = () => {
    const root = document.querySelector('.rf');
    if (!root) return;
    const C = 2 / Math.sqrt(5), H = 1 / Math.sqrt(5);
    const iso = (x, y, z) => `${n1((x - y) * C)} ${n1((x + y) * H - z)}`;
    const read = name => [...root.querySelectorAll(`[data-${name}]`)]
      .map(node => [node, node.dataset[name].split(' ').map(Number)]);

    /* A: the structure in each tile relaxes, and warm water moves through the pipes to the tank. */
    const segments = read('seg'), pipes = read('pipe'), tanks = read('tank');
    const tiles = [0, 1, 2].map(orderField);
    let stepsA = 0;
    const segment = (node, x, y, angle, half) => {
      const dx = half * Math.cos(angle), dy = half * Math.sin(angle);
      node.setAttribute('d', `M${iso(x - dx, y - dy, 3.5)}L${iso(x + dx, y + dy, 3.5)}`);
    };
    /* T_t + c T_x = D T_xx for a pulse released at x = 0 */
    const pulse = (x, t) => {
      if (t <= 0) return 0;
      const w = 18 + 46 * t;
      return Math.sqrt(18 / w) * Math.exp(-((x - 72 * t) ** 2) / (2 * w));
    };
    const drawA = t => {
      if (t === 0 || (t !== null && !stepsA)) for (const f of tiles) f.stir();
      if (t !== null) {
        const due = Math.floor(t * 75);
        for (const f of tiles) f.step(due - stepsA + (stepsA ? 0 : 1), 0.002 + 0.05 * ease(t, 1.5, 2.5));
        stepsA = Math.max(1, due);
      } else stepsA = 0;
      for (const [node, [x, y, angle, stage, u, v]] of segments) {
        if (t === null) { segment(node, x, y, angle, 2.7); continue; }
        const [p, s] = tiles[stage].read(u, v);
        segment(node, x, y, p, 2.7 * (0.35 + 0.65 * s));
      }
      for (const [node, [x, start]] of pipes) {
        node.setAttribute('opacity', t === null ? 0 : Math.min(1, 1.1 * pulse(x, t - start)).toFixed(2));
      }
      const warm = t === null ? 0 : 5 * ease(t, 0.7, 1.3) * (1 - ease(t, 1.7, 2.8));
      for (const [node, [x, y, rx, ry, h]] of tanks) {
        const top = n1(y - h - warm);
        node.children[0].setAttribute('d', `M${n1(x - rx)} ${top}L${n1(x - rx)} ${n1(y)}` +
          `A${n1(rx)} ${n1(ry)} 0 0 0 ${n1(x + rx)} ${n1(y)}L${n1(x + rx)} ${top}Z`);
        node.children[1].setAttribute('cy', top);
      }
    };

    /* B: the layers light up from the first state to the last, then the predicted field evolves.
       Its states come from scripts/build_research_field.py (vorticity in two dimensions). */
    const layers = read('layer'), fields = read('field');
    const drawB = t => {
      for (const [node, [order]] of layers) {
        node.setAttribute('opacity', t === null ? 0.75 : (0.75 - 0.6 * ease(t, 0, 0.25) + 0.85 * ease(t, 0.35 + 0.28 * order, 0.6 + 0.28 * order) -
          0.25 * ease(t, 0.8 + 0.28 * order, 1.4 + 0.28 * order)).toFixed(2));
      }
      for (const [node, [frames, step, border]] of fields) {
        const part = t === null ? 1 : t < 0.9 ? 1 - ease(t, 0, 0.7) : ease(t, 0.9, 2.8);     // back to the first state, then forward
        const k = Math.round((frames - 1) * part);
        node.setAttribute('y', (-k * step - border).toFixed(3));
      }
    };

    /* C: the bars are the input at the end of a rod, the curve is the temperature inside it, from
       the heat equation. Gradient steps move a poor input to the optimal one, and the state
       returns below its limit. */
    const states = read('state').map(([node]) => [node, node.getAttribute('d').slice(1).split('L').map(p => p.split(' ').map(Number))]);
    const bars = read('bar');
    const K = 6, M = states.length ? states[0][1].length : 0;
    const G = Array.from({ length: K }, (_, k) => {
      const T = new Float64Array(14), out = [];
      for (let m = 0; m < M; m++) {
        for (let r = 0; r < 12; r++) {
          const old = T.slice();
          for (let i = 0; i < 14; i++) {
            const left = i ? old[i - 1] : old[0] + (Math.floor(m * K / M) === k ? 0.6 : 0), right = i < 13 ? old[i + 1] : 0;
            T[i] = old[i] + 0.3 * (left + right - 2 * old[i]);
          }
        }
        out.push(T[4]);
      }
      return out;
    });
    let error = null, stepsC = 0;
    const drawC = t => {
      if (t === null) { error = null; stepsC = 0; }
      else {
        if (!error) error = [-5, 13, 17, 5, -9, -10];
        for (; stepsC < t * 60; stepsC++) {
          const y = Array.from({ length: M }, (_, m) => G.reduce((s, g, k) => s + g[m] * error[k], 0));
          error = error.map((e, k) => e - 0.004 * y.reduce((s, v, m) => s + v * G[k][m], 0) - 0.008 * e);
        }
      }
      const on = t === null ? 0 : ease(t, 0, 0.35) * (1 - ease(t, 2.2, 2.8));
      for (const [node, points] of states) {
        node.setAttribute('d', 'M' + points.map(([x, y], m) => {
          const shift = on ? on * G.reduce((s, g, k) => s + g[m] * error[k], 0) : 0;
          return `${n1(x)} ${n1(clamp(y - 3.3 * shift, -30, 42))}`;
        }).join('L'));
      }
      bars.forEach(([node, [x, y, w, h0]], j) => {
        const h = Math.max(1.5, h0 + (on ? on * error[j % K] : 0)), X = x + w, Y = y + w;
        const faces = [
          [[x, Y, 0], [X, Y, 0], [X, Y, h], [x, Y, h]],
          [[X, y, 0], [X, Y, 0], [X, Y, h], [X, y, h]],
          [[x, y, h], [X, y, h], [X, Y, h], [x, Y, h]]];
        faces.forEach((face, i) => node.children[i]
          .setAttribute('d', `M${face.map(p => iso(...p)).join('L')}Z`));
      });
    };

    /* The arrows: a short bright segment runs along each of them, and the dashes of the error move */
    const flows = {};
    root.querySelectorAll('[data-flow]').forEach(group => {
      const line = group.querySelector('path:last-of-type'), dashed = line.hasAttribute('stroke-dasharray');
      const runner = dashed ? line : line.cloneNode();
      if (!dashed) {
        const length = 0.34;
        runner.setAttribute('pathLength', 1);
        runner.setAttribute('stroke-width', 5.5);
        runner.setAttribute('stroke-dasharray', `${length} 3`);
        runner.setAttribute('opacity', 0);
        line.after(runner);
      }
      (flows[group.dataset.flow] ||= []).push([runner, dashed]);
    });
    const drawFlow = name => (t, seconds) => {
      for (const [runner, dashed] of flows[name] || []) {
        if (dashed) { runner.setAttribute('stroke-dashoffset', t === null ? 0 : n1(-36 * ease(t, 0, seconds))); continue; }
        const p = t === null ? 0 : ease(t, 0, seconds);
        runner.setAttribute('opacity', t === null ? 0 : Math.min(1, 6 * p, 6 * (1 - p)).toFixed(2));
        runner.setAttribute('stroke-dashoffset', (0.34 - 1.34 * p).toFixed(3));
      }
    };

    /* One pass: the system changes, a model learns it, the action is optimized and returns to the system */
    const CHAIN = [
      [drawA, 0, 2.8], [drawFlow('learn'), 1.3, 0.9],
      [drawB, 1.9, 2.9], [drawFlow('optimize'), 3.6, 0.9],
      [drawC, 4.1, 2.8], [drawFlow('error'), 5.2, 1.5], [drawFlow('act'), 5.7, 1.3]
    ];
    const chain = () => {
      const open = new Set();
      play('chain', 7.1, t => {
        CHAIN.forEach(([draw, from, seconds], i) => {
          if (t !== null && t >= from && t < from + seconds) { open.add(i); draw(t - from, seconds); }
          else if (open.delete(i)) draw(null);
        });
      });
    };
    const move = { a: () => play('a', 2.8, drawA), b: () => play('b', 2.9, drawB), c: () => play('c', 2.8, drawC) };
    root.querySelectorAll('[data-part]').forEach(part => {
      part.addEventListener('pointerenter', () => { if (!running.has('chain')) move[part.dataset.part](); });
    });
    once(root, () => setTimeout(chain, 300), { threshold: 0.45 });
  };

  /* -- 4  Trajectory ------------------------------------------------------- */

  /* The line between the columns is the path of a dynamical system, the forced oscillator
       x'' = -x + 0.35 (1 - x^2) x' + 0.55 cos(0.62 s).
     A model with a wrong frequency and a wrong forcing predicts it from the point that is
     read. Each section corrects the model, so the prediction comes closer to the path. */
  const PX = 34, STEP = 4, AHEAD = 430;                          // pixels per unit of s, step, forecast length
  const slope = (x, v, s, wrong) => -(1 - 0.62 * wrong) * x + 0.35 * (1 - x * x) * v + 0.55 * (1 - 2.4 * wrong) * Math.cos(0.62 * s);
  const advance = ([x, v], s, wrong) => {
    const h = STEP / PX;
    const a1 = slope(x, v, s, wrong), xm = x + h / 2 * v, vm = v + h / 2 * a1;
    const a2 = slope(xm, vm, s + h / 2, wrong);
    return [x + h * vm, v + h * a2];
  };

  const trajectory = mark => {
    const main = document.querySelector('.home > .main');
    const header = document.querySelector('#quarto-header');
    if (!main || !header) return;
    const sections = [...main.querySelectorAll('.home-section')];
    const titles = sections.map(s => s.querySelector('.section__title'));
    const PAGES = { research: 'Research', publications: 'Publications', news: 'News', thinking: 'Thinking', service: 'Service' };

    const bar = document.createElement('span');
    bar.className = 'read-bar';
    header.append(bar);

    const box = svg('svg', { class: 'track', 'aria-hidden': 'true' });
    const fade = svg('linearGradient', { id: 'track-fade', gradientUnits: 'userSpaceOnUse', x1: 0, x2: 0 });
    fade.append(svg('stop', { offset: 0.5, class: 'track__stop' }), svg('stop', { offset: 1, class: 'track__stop', 'stop-opacity': 0 }));
    const rest = svg('path', { class: 'track__rest' }), read = svg('path', { class: 'track__read' });
    const ahead = svg('path', { class: 'track__ahead', stroke: 'url(#track-fade)' }), now = svg('circle', { class: 'track__now', r: 2.6 });
    const dots = titles.map(() => svg('circle', { class: 'track__dot', r: 3.6 }));
    box.append(fade, rest, ahead, read, ...dots, now);
    main.append(box);

    const MID = 15, WIDE = 5.2, X = x => (MID + WIDE * x).toFixed(2);
    let y0 = 0, y1 = 1, at = [], path = [[0, 0]], point = 0, wrong = 1;
    const state = y => {
      const q = clamp((y - y0) / STEP, 0, path.length - 1), i = Math.min(path.length - 2, Math.floor(q)), f = q - i;
      return path[i].map((v, k) => v + (path[i + 1][k] - v) * f);
    };
    const line = (from, to) => {
      let d = `M${X(state(from)[0])} ${n1(from)}`;
      for (let y = from + STEP; y < to; y += STEP) d += `L${X(state(y)[0])} ${n1(y)}`;
      return `${d}L${X(state(to)[0])} ${n1(to)}`;
    };
    const draw = () => {
      const y = clamp(point, y0 + 1, y1), end = Math.min(y1, y + AHEAD);
      let q = state(y), d = `M${X(q[0])} ${n1(y)}`;
      read.setAttribute('d', line(y0, y));
      now.setAttribute('cx', X(q[0]));
      now.setAttribute('cy', n1(y));
      for (let p = y; p + STEP <= end; p += STEP) {
        q = advance(q, (p - y0) / PX, wrong);
        d += `L${X(q[0])} ${n1(p + STEP)}`;
      }
      ahead.setAttribute('d', d);
      fade.setAttribute('y1', n1(y));
      fade.setAttribute('y2', n1(y + AHEAD));
    };
    const follow = spring(y => { point = y; draw(); }, 7, 1);
    const learn = spring(v => { wrong = v / 100; draw(); }, 3.2, 1);     // in percent, so that the spring can settle

    let current = null, opened = false;
    const update = jump => {
      const top = main.getBoundingClientRect().top;
      const room = document.documentElement.scrollHeight - innerHeight;
      const part = room > 0 ? Math.min(1, Math.max(0, scrollY / room)) : 1;
      /* The reading point moves from the upper part of the window to its lower edge. */
      const y = part > 0.995 ? y1 : innerHeight * (0.32 + 0.5 * part) - top;
      follow(Math.min(y1, y), jump === true);
      bar.style.transform = `scaleX(${part.toFixed(4)})`;
      let last = 0;
      at.forEach((t, i) => {
        const reached = t <= y;
        if (reached) last = i;
        dots[i].classList.toggle('is-reached', reached);
      });
      if (last === current) return;
      current = last;
      learn(100 * 0.42 ** last * (last < sections.length - 1), jump === true);
      mark(PAGES[sections[last].id]);
    };
    const measure = () => {
      const top = main.getBoundingClientRect().top;
      at = titles.map(t => {
        const r = t.getBoundingClientRect();
        return r.top - top + (r.height - 7) / 2;
      });
      y0 = at[0];
      y1 = main.offsetHeight;
      path = [[0, 1.9]];
      for (let y = y0; y < y1 + STEP; y += STEP) path.push(advance(path.at(-1), (y - y0) / PX, 0));
      rest.setAttribute('d', line(y0, y1));
      dots.forEach((dot, i) => {
        dot.setAttribute('cx', X(state(at[i])[0]));
        dot.setAttribute('cy', n1(at[i]));
      });
      if (!opened) { opened = true; follow(y0 + 1, true); learn(130, true); update(); }    // the line starts at the first section
      else update(true);
    };
    measure();
    new ResizeObserver(measure).observe(main);
    addEventListener('scroll', update, { passive: true });
    addEventListener('resize', measure);
  };

  const start = () => {
    const mark = navMark();
    figure();
    trajectory(mark);
  };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', start);
  else start();
})();
