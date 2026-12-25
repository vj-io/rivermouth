// The middle of the film: one line that draws the frame of each board and runs on to the next.
// Boards are laid out in the order of the script, so a line that is cut takes its board with it.
(function () {
  const { line, camera, through, clamp, smooth } = window.OneLine;
  const M = window.MIDDLE; // { duration, boards: [{ id, shot, shows, motif, say: [[t0, t1], ...], footage }], gauge }
  const W = 1500, H = 844, PITCH = 2700, R = 14;
  const world = document.getElementById('world');
  const n1 = (v) => (+v).toFixed(1);

  // Rounded polyline, for shapes with real corners.
  function poly(pts, r = 12) {
    let d = `M${n1(pts[0][0])} ${n1(pts[0][1])}`;
    for (let i = 1; i < pts.length - 1; i++) {
      const [a, b, c] = [pts[i - 1], pts[i], pts[i + 1]];
      const cut = (p) => { const l = Math.hypot(p[0] - b[0], p[1] - b[1]), k = Math.min(r, l / 2) / l; return [b[0] + (p[0] - b[0]) * k, b[1] + (p[1] - b[1]) * k]; };
      const [p, q] = [cut(a), cut(c)];
      d += `L${n1(p[0])} ${n1(p[1])}Q${n1(b[0])} ${n1(b[1])} ${n1(q[0])} ${n1(q[1])}`;
    }
    const z = pts[pts.length - 1];
    return `${d}L${n1(z[0])} ${n1(z[1])}`;
  }

  // Real readings as a run of points, left to right.
  function trace(values, x, y, w, h) {
    const lo = Math.min(...values), hi = Math.max(...values);
    return values.map((v, i) => [x + (w * i) / (values.length - 1), y - ((v - lo) / (hi - lo)) * h]);
  }

  // What the line does in the space before a board. Each gets the middle of that space and returns points.
  const curls = (x, y, n, r, gap) => {
    const pts = [];
    for (let i = 0; i <= n * 12; i++) { const a = (i / 12) * 2 * Math.PI; pts.push([x - (n * gap) / 2 + (gap * i) / 12 + r * Math.sin(a), y - r + r * Math.cos(a)]); }
    return pts;
  };
  const motifs = {
    letter: (x, y) => ({ corner: true, pts: [[x - 210, y], [x - 210, y - 280], [x, y - 110], [x + 210, y - 280], [x - 210, y - 280], [x - 210, y], [x + 210, y], [x + 210, y - 280], [x + 210, y]] }),
    gauge: (x, y) => ({ pts: trace(M.gauge['63680'], x - 330, y - 30, 660, 330) }),
    storm: (x, y) => ({ pts: trace(M.gauge['00060'], x - 330, y - 30, 660, 330) }),
    sign: (x, y) => ({ pts: [[x - 300, y - 20], [x - 230, y - 200], [x - 170, y - 260], [x - 150, y - 160], [x - 190, y - 30], [x - 120, y - 40], [x - 60, y - 130], [x - 20, y - 60], [x + 30, y - 130], [x + 60, y - 50], [x + 120, y - 120], [x + 150, y - 40], [x + 250, y - 90], [x + 330, y - 40]] }),
    loop: (x, y) => ({ pts: curls(x, y, 2, 120, 300) }),
    chain: (x, y) => ({ pts: curls(x, y - 20, 4, 78, 130) }),
    wave: (x, y) => ({ pts: Array.from({ length: 25 }, (_, i) => [x - 330 + i * 27.5, y - 40 * Math.sin((i / 24) * Math.PI * 4) * Math.sin((i / 24) * Math.PI)]) }),
  };

  const boards = M.boards.map((b, i) => ({ ...b, x: 2300 + i * PITCH, y: 118 + [0, 190, 40, -150][i % 4] }));
  const strokes = [], keys = [{ t: [0, 0], x: 0, y: 540, z: 1, push: 0 }];
  let px = -3000, py = 540, pt = -2;
  const go = (d, end, t, more = {}) => { strokes.push({ d, t: [pt, t], w: 12, ...more }); [px, py] = end; pt = t; };
  go(`M${px} ${py} L980 540`, [980, 540], 0, { even: true });

  boards.forEach((b, i) => {
    const said = b.say[0][0], left = b.x - W / 2, right = b.x + W / 2, base = b.y + H / 2;
    const before = i ? boards[i - 1].end : 0;
    const start = i ? before + 0.12 : 0, frame = said - 0.25;
    const mx = (px + left) / 2, my = (py + base) / 2, m = motifs[b.motif](mx, my);
    const p = m.pts, a = p[0], z = p[p.length - 1];
    const lead = Math.max(120, (a[0] - px) * 0.5), tail = Math.max(120, (left - z[0]) * 0.5);
    pt = Math.max(pt, start);
    const third = (frame - pt) / 6;
    go(`M${n1(px)} ${n1(py)} C${n1(px + lead)} ${n1(py)} ${n1(a[0] - (m.corner ? lead : 60))} ${n1(a[1])} ${n1(a[0])} ${n1(a[1])}`, a, pt + third);
    go(m.corner ? poly(p) : through(p), z, pt + third * 4);
    go(`M${n1(px)} ${n1(py)} C${n1(px + (m.corner ? tail : 60))} ${n1(py)} ${n1(left - tail)} ${n1(base)} ${n1(left + 2 * R)} ${n1(base)}`, [left + 2 * R, base], frame);
    // Round the board once, then back along its foot to leave from the right.
    const ring = poly([[left + 2 * R, base], [right, base], [right, b.y - H / 2], [left, b.y - H / 2], [left, base], [left + 2 * R, base]], R);
    go(ring, [left + 2 * R, base], said + 0.75);
    b.shown = said + 0.35;
    go(`M${n1(px)} ${n1(base)} L${n1(right)} ${n1(base)}`, [right, base], Math.max(said + 1.3, b.end));
    keys.push({ t: [i ? before + 0.05 : 0.05, said + 0.3], x: b.x, y: b.y + 54, z: 1, push: 0.045 });
  });
  const last = boards[boards.length - 1], over = last.end;
  pt = Math.max(pt, over);
  go(`M${n1(px)} ${n1(py)} C${n1(px + 500)} ${n1(py)} ${n1(px + 500)} 540 ${n1(px + 1100)} 540 L${n1(px + 5200)} 540`, [px + 5200, 540], M.duration - 0.12, { even: true });
  keys.push({ t: [over + 0.02, M.duration - 0.04], x: last.x + W / 2 + 2400, y: 540, z: 1, push: 0 });

  const waited = (s) => (s < 60 ? `${s} seconds` : `${Math.floor(s / 60)} min ${s % 60} s`);
  // The film time at which the clip gets to a moment of its own.
  function filmTime(warp, c) {
    for (let i = 1; i < warp.length; i++) {
      const [a, b] = [warp[i - 1], warp[i]];
      if (b[1] >= c && b[1] > a[1]) return a[0] + ((b[0] - a[0]) * Math.max(0, c - a[1])) / (b[1] - a[1]);
    }
    return Infinity;
  }
  // What part of the picture fills the board, as { x, y, w } in shares of the frame. A box that runs out of the
  // window at the foot is a long text: it fills the width, from its top. Never closer than the frame has pixels for.
  function crop(box) {
    if (!box) return { x: 0, y: 0, w: 1 };
    const [x, y, w, h] = box, pad = 0.022, long = y + h > 0.995;
    const size = clamp(long ? w + 2 * pad : Math.max(w + 2 * pad, h + 2 * pad), 0.42, 1);
    const cx = x + w / 2, top = long ? y - pad : y + h / 2 - size / 2;
    return { x: clamp(cx - size / 2, 0, 1 - size), y: clamp(top, 0, 1 - size), w: size };
  }
  function cropAt(looks, t) {
    let c = crop(looks[0]?.[1]);
    for (const [at, box] of looks.slice(1)) {
      if (t <= at) break;
      const k = smooth(clamp((t - at) / 0.9, 0, 1)), d = crop(box);
      c = { x: c.x + (d.x - c.x) * k, y: c.y + (d.y - c.y) * k, w: c.w + (d.w - c.w) * k };
    }
    return c;
  }

  // Boards, under the line.
  boards.forEach((b) => {
    const el = document.createElement('div');
    el.className = 'board';
    el.style.left = `${b.x - W / 2}px`; el.style.top = `${b.y - H / 2}px`;
    if (b.footage) {
      b.img = document.createElement('img');
      b.cut = document.createElement('div');
      b.cut.className = 'cut';
      b.cut.style.left = `${b.x + W / 2 - 24}px`; b.cut.style.top = `${b.y - H / 2}px`; // a tag on the edge, clear of the page's own words
      el.append(b.img);
      world.append(b.cut);
      b.cuts = b.footage.cuts.filter((c) => c.waited >= 3).map((c) => ({ t: filmTime(b.footage.warp, c.at), text: `${waited(c.waited)} later` }));
    } else if (b.card) {
      el.innerHTML = '<dl class="card"></dl>';
      b.items = b.card.map(([name, what]) => {
        const row = document.createElement('div');
        row.innerHTML = '<dt></dt><dd></dd>';
        row.firstElementChild.textContent = name; row.lastElementChild.textContent = what;
        el.querySelector('.card').append(row);
        return row;
      });
    } else {
      el.innerHTML = '<div class="standin">Stand-in, to be filmed</div><h2 class="shot"></h2><ul class="shows"></ul>';
      el.querySelector('.shot').textContent = b.shot;
      b.items = b.shows.map((s) => {
        const li = document.createElement('li');
        li.innerHTML = '<i></i><span></span>';
        li.lastElementChild.textContent = s;
        el.querySelector('.shows').append(li);
        return li.firstElementChild;
      });
    }
    b.el = el;
    world.insertBefore(el, document.getElementById('line'));
  });
  const standins = boards.filter((b) => !b.footage && !b.card);
  document.getElementById('mark').hidden = standins.length === 0;

  const theLine = line(strokes, { line: '#0B5563', accent: '#A3195B' }).mount(document.getElementById('line'));
  const cam = camera(keys);

  // Footage time from film time. Pairs are [film second, clip second]; between them the clip runs, outside it holds.
  function clipTime(warp, t) {
    if (t <= warp[0][0]) return warp[0][1];
    for (let i = 1; i < warp.length; i++) {
      const [a, b] = [warp[i - 1], warp[i]];
      if (t <= b[0]) return a[1] + ((b[1] - a[1]) * (t - a[0])) / Math.max(1e-6, b[0] - a[0]);
    }
    return warp[warp.length - 1][1];
  }

  window.DURATION = M.duration;
  window.MARKS = boards.map((b) => ({ t: b.say[0][0], name: b.id }));
  window.OneLine.middle = { line: theLine, cam };
  window.render = (t) => {
    world.style.transform = cam.css(t);
    theLine.draw(t, cam.view(t));
    const waits = [];
    boards.forEach((b) => {
      b.el.style.opacity = smooth(clamp((t - b.shown) / 0.45, 0, 1)).toFixed(3);
      if (b.card) {
        b.items.forEach((el, k) => {
          const a = smooth(clamp((t - (b.say[k] ?? b.say[b.say.length - 1])[0]) / 0.4, 0, 1));
          el.style.opacity = a.toFixed(3); el.style.transform = `translateY(${n1(24 * (1 - a))}px)`;
        });
      } else if (b.items) {
        const done = b.say.length, slot = b.items.length;
        const from = b.say[0][0], to = b.say[done - 1][1];
        b.items.forEach((el, k) => {
          const a = from + ((to - from) * k) / slot;
          el.style.transform = `scaleX(${smooth(clamp((t - a - 0.3) / 0.6, 0, 1)).toFixed(4)})`;
        });
      } else {
        const f = b.footage, k = clamp(Math.round(clipTime(f.warp, t) * f.fps), 0, f.frames - 1);
        const src = `${f.path}/${String(k).padStart(5, '0')}.jpg`;
        const c = cropAt(f.look, t);
        b.img.style.transform = `scale(${(1 / c.w).toFixed(4)}) translate(${(-c.x * W).toFixed(2)}px,${(-c.y * H).toFixed(2)}px)`;
        const cut = b.cuts.filter((x) => t >= x.t && t < x.t + 2.9).pop();
        b.cut.style.opacity = cut ? smooth(clamp(Math.min((t - cut.t) / 0.15, (cut.t + 2.9 - t) / 0.3), 0, 1)).toFixed(3) : '0';
        if (cut) b.cut.textContent = cut.text;
        if (b.el.style.opacity > 0 && b.img.getAttribute('src') !== src) { b.img.src = src; waits.push(b.img.decode()); }
      }
    });
    return Promise.all(waits);
  };
  window.ready = document.fonts.load("600 40px 'Archivo'").then(() => document.fonts.ready).then(() => window.render(0));
})();
