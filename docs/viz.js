// Small helpers for this page: DOM, theme colours, a tooltip, a line chart and a 3D stage.
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const put = (el, kids) => {
  for (const k of kids.flat(3)) if (k !== null && k !== undefined && k !== false) el.append(k);
  return el;
};
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') for (const [p, q] of Object.entries(v)) el.style.setProperty(p, q);
    else if (k in el && !k.startsWith('aria') && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k === 'className' ? 'class' : k, v === true ? '' : v);
  }
  return put(el, kids);
}
export function s(tag, attrs = {}, ...kids) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) el.setAttribute(k, v);
  return put(el, kids);
}
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const calm = matchMedia('(prefers-reduced-motion: reduce)');
export const still = () => calm.matches || document.documentElement.classList.contains('fx-still');

// runs fn(0…1) over a time, eased; at once when motion is off. Returns a stop function.
export function tween(fn, ms = 400, ease = (t) => 1 - (1 - t) ** 3) {
  if (still()) {
    fn(1);
    return () => {};
  }
  let id, t0;
  const go = (t) => {
    t0 ??= t;
    const u = clamp((t - t0) / ms, 0, 1);
    fn(ease(u));
    if (u < 1) id = requestAnimationFrame(go);
  };
  id = requestAnimationFrame(go);
  return () => cancelAnimationFrame(id);
}

// ── theme ──────────────────────────────────────────────────────
let probe;
export function css(value, alpha) {
  if (!probe) {
    probe = h('i', { style: { position: 'absolute', visibility: 'hidden' } });
    document.body.append(probe);
  }
  probe.style.color = '';
  probe.style.color = value.startsWith('--') ? `var(${value})` : value;
  const c = getComputedStyle(probe).color,
    k = c.startsWith('color(') ? 255 : 1,
    [r, g, b, a = 1] = (c.match(/-?[\d.]+(e-?\d+)?/g) || [0, 0, 0]).map(Number);
  return {
    r: r * k,
    g: g * k,
    b: b * k,
    a,
    toString() {
      return `rgb(${this.r} ${this.g} ${this.b} / ${alpha ?? a})`;
    },
  };
}
export const mix = (a, b, t) => ({ r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t });
const themed = new Set();
export function onTheme(fn) {
  themed.add(fn);
  return () => themed.delete(fn);
}
let themeTimer;
const retheme = () => {
  clearTimeout(themeTimer);
  themeTimer = setTimeout(() => themed.forEach((f) => f()), 60);
};
addEventListener('fx:theme', retheme);
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', retheme);

// ── canvas sized to its box and the screen's density ───────────
export function sharp(canvas, width = canvas.clientWidth, height = canvas.clientHeight) {
  const d = Math.min(2, devicePixelRatio || 1),
    W = Math.round(width * d),
    H = Math.round(height * d);
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }
  const c = canvas.getContext('2d');
  c.setTransform(d, 0, 0, d, 0, 0);
  c.clearRect(0, 0, width, height);
  return c;
}
export function onResize(el, fn) {
  let w = 0;
  new ResizeObserver(() => {
    if (el.clientWidth && el.clientWidth !== w) {
      w = el.clientWidth;
      fn();
    }
  }).observe(el);
}
export function onSeen(el, fn, margin = '300px') {
  const io = new IntersectionObserver(
    (e) => {
      if (e.some((x) => x.isIntersecting)) {
        io.disconnect();
        fn();
      }
    },
    { rootMargin: margin },
  );
  io.observe(el);
}

// ── tooltip: one for the page; values lead, names follow ───────
let bubble;
export const tip = {
  show(x, y, title, rows = []) {
    if (!bubble) {
      bubble = h('div', { class: 'tip', role: 'status' });
      document.body.append(bubble);
    }
    bubble.replaceChildren(
      ...[
        title && h('p', { class: 'tip-t' }, title),
        ...rows.map((r) =>
          h(
            'p',
            {},
            r.color && h('i', { style: { background: r.color } }),
            h('b', {}, String(r.value)),
            r.label ? ` ${r.label}` : '',
          ),
        ),
      ].filter(Boolean),
    );
    bubble.classList.add('on');
    const w = bubble.offsetWidth,
      k = bubble.offsetHeight;
    bubble.style.left = `${clamp(x + 14 + w > innerWidth ? x - w - 14 : x + 14, 6, innerWidth - w - 6)}px`;
    bubble.style.top = `${clamp(y - k - 12 < 6 ? y + 18 : y - k - 12, 6, innerHeight - k - 6)}px`;
  },
  hide() {
    bubble?.classList.remove('on');
  },
};
addEventListener('scroll', () => tip.hide(), { passive: true });

// ── line chart ─────────────────────────────────────────────────
// { series: [{ name, color, y: [..], x?: [..], dash?, area?, width?, points? }], x: { fmt, label, domain, ticks }, y: { fmt, label, domain, log },
//   height, bands: [{ lo: [..], hi: [..], color, name }], marks: [{ x, name }], dots: [{ x, y, color, r, name }], table, label }
export function lineChart(host, first) {
  let o = first,
    at = null;
  const box = h('div', { class: 'chart', tabIndex: 0, role: 'img' }),
    legend = h('div', { class: 'keys' }),
    more = h('details', { class: 'chart-table' }, h('summary', {}, 'Show the numbers'));
  host.replaceChildren(legend, box);
  if (first.table) host.append(more);
  const nice = (lo, hi, n) => {
    const raw = (hi - lo) / n || 1,
      mag = 10 ** Math.floor(Math.log10(raw)),
      u = [1, 2, 2.5, 5, 10].find((k) => k * mag >= raw) * mag,
      out = [];
    for (let v = Math.ceil(lo / u) * u; v <= hi + u * 1e-6; v += u) out.push(Math.abs(v) < u * 1e-9 ? 0 : v);
    return out;
  };
  let geo = null;
  function draw() {
    const W = box.clientWidth,
      H = o.height || 240;
    if (!W) return;
    const fx = o.x?.fmt || String,
      fy = o.y?.fmt || ((v) => String(+v.toPrecision(3))),
      log = o.y?.log;
    const xs = o.series[0].x || o.series[0].y.map((_, i) => i),
      all = o.series
        .flatMap((q) => q.y)
        .concat(
          (o.bands || []).flatMap((b) => [...b.lo, ...b.hi]),
          (o.dots || []).map((d) => d.y),
        )
        .filter((v) => Number.isFinite(v));
    let [x0, x1] = o.x?.domain || [
      Math.min(...o.series.map((q) => (q.x || xs)[0])),
      Math.max(...o.series.map((q) => (q.x || xs).at(-1))),
    ];
    if (x1 === x0) x1 = x0 + 1;
    let [y0, y1] = o.y?.domain || [Math.min(...all), Math.max(...all)];
    if (!all.length && !o.y?.domain) [y0, y1] = [0, 1];
    if (!o.y?.domain && !log) {
      const pad = (y1 - y0 || Math.abs(y1) || 1) * 0.06;
      if (!o.y?.zero) y0 -= pad;
      else y0 = Math.min(0, y0);
      y1 += pad;
    }
    const T = log ? (v) => Math.log10(Math.max(v, 1e-9)) : (v) => v;
    const yt = log ? nice(T(y0), T(y1), 3).map((v) => 10 ** v) : nice(y0, y1, Math.max(2, Math.round(H / 60)));
    const L = Math.max(26, ...yt.map((v) => fy(v).length * 6.6 + 12)),
      R = 12,
      B = o.x?.label ? 38 : 24,
      P = 10;
    const X = (v) => L + ((v - x0) / (x1 - x0)) * (W - L - R),
      Y = (v) => P + (1 - (T(v) - T(y0)) / (T(y1) - T(y0) || 1)) * (H - P - B);
    const root = s('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true' });
    for (const v of yt) {
      const y = Y(v);
      if (y < P - 1 || y > H - B + 1) continue;
      root.append(
        s('line', { x1: L, x2: W - R, y1: y, y2: y, class: 'grid' }),
        s('text', { x: L - 7, y: y + 3.5, 'text-anchor': 'end' }, fy(v)),
      );
    }
    const xt =
      o.x?.ticks || nice(x0, x1, Math.max(2, Math.floor(W / 110))).filter((v) => !o.x?.whole || Number.isInteger(v));
    for (const v of xt)
      root.append(
        s(
          'text',
          {
            x: clamp(X(v), L + 4, W - R - 4),
            y: H - B + 16,
            'text-anchor': X(v) < L + 14 ? 'start' : X(v) > W - R - 24 ? 'end' : 'middle',
          },
          (o.x?.tick || fx)(v),
        ),
      );
    if (o.x?.label)
      root.append(s('text', { x: (L + W - R) / 2, y: H - 4, 'text-anchor': 'middle', class: 'ax' }, o.x.label));
    for (const b of o.bands || []) {
      const bx = b.x || xs;
      root.append(
        s('path', {
          d: `M${b.hi.map((v, i) => `${X(bx[i]).toFixed(1)},${Y(v).toFixed(1)}`).join('L')}L${b.lo
            .map((v, i) => `${X(bx[i]).toFixed(1)},${Y(v).toFixed(1)}`)
            .reverse()
            .join('L')}Z`,
          style: `fill:${b.color};opacity:${b.opacity ?? 0.16}`,
        }),
      );
    }
    for (const m of o.marks || [])
      root.append(
        s('line', { x1: X(m.x), x2: X(m.x), y1: P, y2: H - B, class: 'mark' }),
        m.name &&
          s(
            'text',
            {
              x: X(m.x) + (X(m.x) > W * 0.7 ? -5 : 5),
              y: P + 9,
              'text-anchor': X(m.x) > W * 0.7 ? 'end' : 'start',
              class: 'ax',
            },
            m.name,
          ),
      );
    const path = (q) => {
      let d = '',
        pen = false;
      q.y.forEach((v, i) => {
        if (!Number.isFinite(v)) {
          pen = false;
          return;
        }
        d += `${pen ? 'L' : 'M'}${X((q.x || xs)[i]).toFixed(1)},${Y(v).toFixed(1)}`;
        pen = true;
      });
      return d;
    };
    for (const q of o.series) {
      if (q.area)
        root.append(
          s('path', {
            d: `${path(q)}L${X((q.x || xs)[q.y.length - 1])},${H - B}L${X((q.x || xs)[0])},${H - B}Z`,
            style: `fill:${q.color};opacity:.12`,
          }),
        );
      root.append(
        s('path', {
          d: path(q),
          fill: 'none',
          style: `stroke:${q.color};stroke-width:${q.width || 2};${q.dash ? `stroke-dasharray:${q.dash};` : ''}`,
          'stroke-linejoin': 'round',
          'stroke-linecap': 'round',
          'data-series': q.name,
        }),
      );
    }
    for (const d of o.dots || [])
      root.append(
        s('circle', {
          cx: X(d.x),
          cy: Y(d.y),
          r: d.r || 4.5,
          style: `fill:${d.color};stroke:var(--w-panel);stroke-width:2`,
        }),
      );
    const cross = s('g', { class: 'cross' });
    root.append(cross);
    box.replaceChildren(root);
    legend.replaceChildren(
      ...(o.series.length > 1 || o.bands?.length || o.legend
        ? [...o.series.filter((q) => q.name), ...(o.bands || []).filter((b) => b.name)].map((q) =>
            h('span', {}, h('i', { class: q.lo ? 'swatch' : q.dash ? 'dash' : '', style: { '--c': q.color } }), q.name),
          )
        : []),
    );
    box.setAttribute('aria-label', o.label || `Line chart of ${o.series.map((q) => q.name).join(', ')}`);
    if (o.table && more.open) table();
    geo = { X, Y, xs, x0, x1, fx, fy, cross, H, B, P };
  }
  function table() {
    const { xs, fx, fy } = geo || {},
      step = Math.max(1, Math.ceil(xs.length / 60));
    more.replaceChildren(
      more.firstChild,
      h(
        'div',
        { class: 'scroll', tabIndex: 0, role: 'group', 'aria-label': 'The numbers in this chart' },
        h(
          'table',
          {},
          h(
            'thead',
            {},
            h(
              'tr',
              {},
              h('th', {}, o.x?.label || o.x?.name || 'When'),
              o.series.map((q) => h('th', {}, q.name)),
            ),
          ),
          h(
            'tbody',
            {},
            xs.map((v, i) =>
              i % step
                ? null
                : h(
                    'tr',
                    {},
                    h('td', {}, fx(v)),
                    o.series.map((q) => {
                      const j = q.x ? q.x.indexOf(v) : i;
                      return h('td', {}, Number.isFinite(q.y[j]) ? fy(q.y[j]) : '');
                    }),
                  ),
            ),
          ),
        ),
      ),
    );
  }
  more.addEventListener('toggle', () => {
    if (more.open && geo) table();
  });
  function point(i, cx, cy) {
    if (!geo) return;
    const { X, Y, fx, fy, cross, H, B, P } = geo,
      xs = longest();
    at = clamp(i, 0, xs.length - 1);
    const v = xs[at],
      rows = [];
    cross.replaceChildren(s('line', { x1: X(v), x2: X(v), y1: P, y2: H - B }));
    for (const q of o.series) {
      const j = q.x ? q.x.indexOf(v) : at,
        y = q.y[j];
      if (!Number.isFinite(y)) continue;
      cross.append(
        s('circle', { cx: X(v), cy: Y(y), r: 4, style: `fill:${q.color};stroke:var(--w-panel);stroke-width:2` }),
      );
      rows.push({ color: q.color, value: fy(y), label: q.name });
    }
    for (const b of o.bands || []) {
      const j = b.x ? b.x.indexOf(v) : at;
      if (b.name && Number.isFinite(b.lo[j])) rows.push({ value: `${fy(b.lo[j])} to ${fy(b.hi[j])}`, label: b.name });
    }
    const r = box.getBoundingClientRect();
    tip.show(cx ?? r.left + X(v), cy ?? r.top + 40, `${o.x?.name ? `${o.x.name} ` : ''}${fx(v)}`, rows);
    o.onpoint?.(v);
  }
  const longest = () => {
    const set = new Set();
    o.series.forEach((q) => (q.x || geo.xs).forEach((v) => set.add(v)));
    return [...set].sort((a, b) => a - b);
  };
  const leave = () => {
    at = null;
    geo?.cross.replaceChildren();
    tip.hide();
    o.onleave?.();
  };
  box.addEventListener('pointermove', (e) => {
    if (!geo) return;
    const r = box.getBoundingClientRect(),
      v = longest(),
      px = e.clientX - r.left;
    let best = 0;
    for (let i = 1; i < v.length; i++) if (Math.abs(geo.X(v[i]) - px) < Math.abs(geo.X(v[best]) - px)) best = i;
    point(best, e.clientX, e.clientY);
  });
  box.addEventListener('pointerleave', leave);
  box.addEventListener('blur', leave);
  box.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (d && geo) {
      e.preventDefault();
      point((at ?? (d > 0 ? -1 : longest().length)) + d);
    }
  });
  onResize(box, draw);
  draw();
  return {
    update(next) {
      o = { ...o, ...next };
      draw();
    },
    draw,
  };
}

// ── 3D stage ───────────────────────────────────────────────────
// build({ THREE, scene, root, camera, colour, label }) returns a frame(t, dt) function or { frame, pick }. It is built when it nears
// the screen, rests when out of sight or when motion is paused, turns by drag or arrow keys, and is rebuilt when the theme changes.
let three;
export const loadThree = () => (three ??= import('https://cdn.jsdelivr.net/npm/three@0.186.1/+esm'));
export function stage(
  host,
  build,
  {
    fov = 38,
    distance = 12,
    pitch = 0.2,
    yaw = 0,
    minPitch = -0.5,
    maxPitch = 1.3,
    sway = 0.12,
    turn = true,
    zoom = false,
    height = 1,
    lift = 0,
  } = {},
) {
  if (!host.hasAttribute('role')) host.setAttribute('role', 'group');
  const st = { yaw, pitch, dist: distance, wake: () => {}, ready: null, height };
  let done;
  st.ready = new Promise((r) => {
    done = r;
  });
  onSeen(host, async () => {
    let THREE, renderer;
    try {
      THREE = await loadThree();
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
    } catch {
      host.classList.add('no-3d');
      host.append(
        h(
          'p',
          { class: 'no-3d-note' },
          'The 3D view needs WebGL, which this browser has switched off. Everything else on the page works without it.',
        ),
      );
      done(null);
      return;
    }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    host.prepend(renderer.domElement);
    const camera = new THREE.PerspectiveCamera(fov, 1, 0.1, 200),
      ray = new THREE.Raycaster();
    let scene,
      root,
      frame,
      pick,
      labels,
      raf = 0,
      seen = true,
      last = 0,
      vyaw = 0,
      held = false;
    const colour = (v) => {
      const c = css(v);
      return new THREE.Color().setRGB(c.r / 255, c.g / 255, c.b / 255, THREE.SRGBColorSpace);
    };
    const label = (text, cls = '') => {
      const el = h('span', { class: `tag3d ${cls}`, 'aria-hidden': 'true' }, text),
        p = new THREE.Vector3();
      host.append(el);
      const it = {
        el,
        p,
        set(x, y, z) {
          p.set(x, y, z);
          return it;
        },
        text(v) {
          el.textContent = v;
          it.w = undefined;
          return it;
        },
      };
      labels.push(it);
      return it;
    };
    const make = () => {
      labels?.forEach((l) => l.el.remove());
      scene?.traverse((m) => {
        m.geometry?.dispose();
        [m.material].flat().forEach((x) => x?.dispose?.());
      });
      labels = [];
      scene = new THREE.Scene();
      root = new THREE.Group();
      scene.add(root);
      scene.add(new THREE.HemisphereLight(0xffffff, 0xaab0bc, 2.1));
      const sun = new THREE.DirectionalLight(0xffffff, 1.9);
      sun.position.set(6, 8, 7);
      scene.add(sun);
      const side = new THREE.DirectionalLight(0xffffff, 0.9);
      side.position.set(-7, 2, 5);
      scene.add(side);
      const out = build({ THREE, scene, root, camera, colour, label, host });
      frame = out?.frame || out;
      pick = out?.pick;
      wake();
    };
    const size = () => {
      const w = host.clientWidth,
        k = host.clientHeight;
      if (!w || !k) return;
      renderer.setSize(w, k, false);
      camera.aspect = w / k;
      if (lift) camera.setViewOffset(w, k, 0, k * lift, w, k);
      else camera.updateProjectionMatrix();
      wake();
    };
    const v = new THREE.Vector3();
    const tick = (now) => {
      raf = 0;
      if (!seen || document.hidden) return;
      const dt = Math.min(0.25, (now - last) / 1000 || 0.016);
      last = now;
      const quiet = still();
      if (!held && turn) {
        st.yaw += vyaw;
        vyaw *= 0.93;
      }
      const busy = frame?.(quiet ? 0 : now / 1000, dt, st);
      const a = st.yaw + (quiet || held ? 0 : Math.sin(now / 4200) * sway),
        narrow = clamp(1.25 / camera.aspect, 1, 2.1),
        d = st.dist * (st.fit === false ? 1 : narrow);
      camera.position.set(
        Math.sin(a) * Math.cos(st.pitch) * d,
        Math.sin(st.pitch) * d * st.height,
        Math.cos(a) * Math.cos(st.pitch) * d,
      );
      if (st.target) camera.position.add(st.target);
      camera.lookAt(st.target || root.position);
      renderer.render(scene, camera);
      const W = host.clientWidth,
        H = host.clientHeight;
      for (const l of labels) {
        v.copy(l.p).applyMatrix4(root.matrixWorld).project(camera);
        l.el.style.transform = `translate(-50%,-50%) translate(${clamp(((v.x + 1) / 2) * W, Math.min(W / 2, (l.w ??= l.el.offsetWidth) / 2), Math.max(W / 2, W - l.w / 2))}px,${((1 - v.y) / 2) * H}px)`;
        l.el.style.opacity = v.z < 1 ? '' : 0;
      }
      if (!quiet || busy || held || Math.abs(vyaw) > 1e-4) raf = requestAnimationFrame(tick);
    };
    const wake = () => {
      if (!raf) raf = requestAnimationFrame(tick);
    };
    st.wake = wake;
    st.rebuild = make;
    new ResizeObserver(size).observe(host);
    new IntersectionObserver(([e]) => {
      seen = e.isIntersecting;
      if (seen) wake();
    }).observe(host);
    document.addEventListener('visibilitychange', wake);
    addEventListener('fx:motion', wake);
    let px = 0,
      py = 0,
      moved = 0;
    const cast = (e) => {
      const r = host.getBoundingClientRect();
      ray.setFromCamera(
        { x: ((e.clientX - r.left) / r.width) * 2 - 1, y: 1 - ((e.clientY - r.top) / r.height) * 2 },
        camera,
      );
      return ray;
    };
    renderer.domElement.addEventListener('pointerdown', (e) => {
      held = true;
      moved = 0;
      px = e.clientX;
      py = e.clientY;
      vyaw = 0;
      if (e.pointerType === 'mouse') renderer.domElement.setPointerCapture(e.pointerId);
      wake();
    });
    renderer.domElement.addEventListener('pointermove', (e) => {
      if (held && turn) {
        const dx = e.clientX - px,
          dy = e.clientY - py;
        moved += Math.abs(dx) + Math.abs(dy);
        st.yaw -= vyaw = dx * 0.006;
        if (e.pointerType === 'mouse') st.pitch = clamp(st.pitch + dy * 0.005, minPitch, maxPitch);
        vyaw = -vyaw;
        px = e.clientX;
        py = e.clientY;
        wake();
      } else if (pick) pick(cast(e), e, 'move');
    });
    const up = (e) => {
      if (held && moved < 6 && pick && e.type === 'pointerup') pick(cast(e), e, 'click');
      held = false;
      wake();
    };
    renderer.domElement.addEventListener('pointerup', up);
    renderer.domElement.addEventListener('pointercancel', up);
    renderer.domElement.addEventListener('pointerleave', () => {
      pick?.(null, null, 'leave');
    });
    if (zoom)
      renderer.domElement.addEventListener(
        'wheel',
        (e) => {
          if (!e.ctrlKey && !e.metaKey) return;
          e.preventDefault();
          st.dist = clamp(st.dist * (1 + e.deltaY * 0.002), distance * 0.4, distance * 1.8);
          wake();
        },
        { passive: false },
      );
    host.tabIndex = 0;
    if (!host.hasAttribute('role')) host.setAttribute('role', 'group');
    host.addEventListener('keydown', (e) => {
      const k = { ArrowLeft: [-0.12, 0], ArrowRight: [0.12, 0], ArrowUp: [0, 0.08], ArrowDown: [0, -0.08] }[e.key];
      if (!k || e.target !== host) return;
      e.preventDefault();
      st.yaw += k[0];
      st.pitch = clamp(st.pitch + k[1], minPitch, maxPitch);
      wake();
    });
    make();
    size();
    onTheme(make);
    done(st);
  });
  return st;
}

// ── the page's own data: if a file doesn't arrive, say so where the visitor is looking ──
export async function load(path, as = 'json') {
  try {
    const answer = await fetch(path);
    if (!answer.ok) throw new Error(`${path} answered ${answer.status}`);
    return await answer[as]();
  } catch (error) {
    if (!$('.notice')) {
      const again = h('button', { type: 'button', onclick: () => location.reload() }, 'Try again');
      const words =
        'Some of this page’s data didn’t load, so parts of the demo can’t start. Check your connection and try again. The README on GitHub has the results in the meantime.';
      ($('main .card') || $('main')).before(h('div', { class: 'notice', role: 'alert' }, h('p', {}, words), again));
    }
    throw error;
  }
}

// ── a file or pasted text from the visitor; it never leaves the page ──
export function dropFile(zone, input, take) {
  const read = async (file) => {
    if (file) take(await file.text(), file.name, file);
  };
  input.addEventListener('change', () => {
    read(input.files[0]);
    input.value = '';
  });
  zone.addEventListener('dragover', (e) => {
    e.preventDefault();
    zone.classList.add('over');
  });
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    zone.classList.remove('over');
    read(e.dataTransfer.files[0]);
  });
}
export function download(name, text, type = 'text/csv') {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// ── keyboard and screen readers: anything that scrolls can be reached, and the floating tools are a place of their own ──
const reach = () =>
  $$('.scroll, .scroll-x, pre').forEach((el) => {
    if (!el.hasAttribute('tabindex')) el.tabIndex = 0;
    if (el.hasAttribute('aria-label') && !el.hasAttribute('role')) el.setAttribute('role', 'group');
  });
const dock = () => {
  const d = $('.fx-dock');
  if (d && !d.closest('aside')) {
    const a = h('aside', { 'aria-label': 'Page tools' });
    d.before(a);
    a.append(d);
  }
  return d;
};
reach();
document.addEventListener('toggle', reach, true);
if (!dock()) {
  const o = new MutationObserver(() => {
    if (dock()) o.disconnect();
  });
  o.observe(document.body, { childList: true, subtree: true });
  setTimeout(() => o.disconnect(), 15000);
}
