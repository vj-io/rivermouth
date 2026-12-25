// One unbroken line. Its width follows the speed of the pen, and every frame is a function of time alone,
// so a renderer may ask for frames in any order.
(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const STEP = 5; // distance between points, in world units
  const PIECE = 48; // points per polygon; only the polygon under the pen is redrawn
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const smooth = (u) => u * u * (3 - 2 * u);
  const f1 = (n) => n.toFixed(1);

  function sample(d) {
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', d);
    const len = p.getTotalLength();
    const n = Math.max(2, Math.ceil(len / STEP));
    return Array.from({ length: n + 1 }, (_, i) => p.getPointAtLength((len * i) / n));
  }

  // A smooth path through points (centripetal enough for hand-placed points and river courses).
  function through(pts, tension = 6) {
    let d = `M${f1(pts[0][0])} ${f1(pts[0][1])}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i - 1] || pts[i], b = pts[i], c = pts[i + 1], e = pts[i + 2] || c;
      d += `C${f1(b[0] + (c[0] - a[0]) / tension)} ${f1(b[1] + (c[1] - a[1]) / tension)} ` +
        `${f1(c[0] - (e[0] - b[0]) / tension)} ${f1(c[1] - (e[1] - b[1]) / tension)} ${f1(c[0])} ${f1(c[1])}`;
    }
    return d;
  }

  // strokes: [{ d, t: [from, to], w: width or [from, to], accent, slow: 'in' | 'out', even }], joined end to end.
  // An even stroke keeps its width at any speed. The strokes at a join between two pieces of the film are even.
  function line(strokes, colours) {
    const P = [];
    strokes.forEach((s, k) => {
      const q = sample(s.d), last = P[P.length - 1];
      if (last && Math.hypot(last.x - q[0].x, last.y - q[0].y) > 1) {
        throw new Error(`the pen lifts before stroke ${k}: ${f1(last.x)},${f1(last.y)} to ${f1(q[0].x)},${f1(q[0].y)}`);
      }
      if (last && s.t[0] < last.t - 1e-6) throw new Error(`stroke ${k} starts before stroke ${k - 1} ends`);
      // A tight turn takes the pen longer than a straight run.
      const cost = [0];
      for (let i = 1; i < q.length; i++) {
        const a = q[Math.max(0, i - 2)], b = q[i], c = q[Math.min(q.length - 1, i + 2)];
        let turn = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x);
        turn = Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) || 0;
        cost.push(cost[i - 1] + Math.hypot(b.x - q[i - 1].x, b.y - q[i - 1].y) * (1 + 2.2 * Math.min(turn, 1)));
      }
      const total = cost[cost.length - 1];
      const [w0, w1] = Array.isArray(s.w) ? s.w : [s.w || 9, s.w || 9];
      q.forEach((p, i) => {
        if (last && i === 0) return;
        let u = cost[i] / total;
        if (s.slow === 'in') u = Math.pow(u, 0.62);
        if (s.slow === 'out') u = 1 - Math.pow(1 - u, 0.62);
        P.push({ x: p.x, y: p.y, t: s.t[0] + (s.t[1] - s.t[0]) * u, w: w0 + ((w1 - w0) * i) / (q.length - 1), k, even: s.even });
      });
    });

    const N = P.length;
    const speed = P.map((p, i) => {
      const a = P[Math.max(0, i - 6)], b = P[Math.min(N - 1, i + 6)];
      let s = 0;
      for (let j = Math.max(1, i - 5); j <= Math.min(N - 1, i + 6); j++) s += Math.hypot(P[j].x - P[j - 1].x, P[j].y - P[j - 1].y);
      return s / Math.max(1e-3, b.t - a.t);
    });
    const raw = P.map((p, i) => p.w * (p.even ? 1 : 0.72 + 0.7 / (1 + speed[i] / 420)));
    P.forEach((p, i) => {
      let s = 0, n = 0;
      for (let j = Math.max(0, i - 10); j <= Math.min(N - 1, i + 10); j++) { s += raw[j]; n++; }
      const a = P[Math.max(0, i - 1)], b = P[Math.min(N - 1, i + 1)];
      const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
      p.h = s / n / 2; p.nx = -dy / l; p.ny = dx / l;
    });

    function ribbon(from, to, tip) {
      const pts = P.slice(from, to + 1);
      if (tip) pts.push(tip);
      const left = pts.map((p) => `${f1(p.x + p.nx * p.h)} ${f1(p.y + p.ny * p.h)}`);
      const right = pts.map((p) => `${f1(p.x - p.nx * p.h)} ${f1(p.y - p.ny * p.h)}`).reverse();
      return `M${left.join('L')}L${right.join('L')}Z`;
    }

    // Polygons never cross a change of colour, and each overlaps the next by a point so no seam shows.
    const pieces = [];
    for (let i = 0; i < N - 1;) {
      let j = i + 1;
      while (j < N - 1 && j - i < PIECE && P[j].k === P[i + 1].k) j++;
      pieces.push({ from: i, to: j, colour: strokes[P[i + 1].k].accent ? colours.accent : colours.line });
      i = j;
    }

    function at(t) { // index of the last point drawn, and the pen between points
      if (t <= P[0].t) return { i: 0, tip: { ...P[0] }, v: 0 };
      if (t >= P[N - 1].t) return { i: N - 1, tip: { ...P[N - 1] }, v: 0 };
      let lo = 0, hi = N - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (P[m].t <= t) lo = m; else hi = m; }
      const a = P[lo], b = P[hi], u = clamp((t - a.t) / Math.max(1e-6, b.t - a.t), 0, 1);
      const resting = b.t - a.t > 0.12; // two strokes with a pause between them
      return { i: lo, tip: { ...b, x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u }, v: resting ? 0 : speed[lo] };
    }

    return {
      end: P[N - 1].t,
      mount(svg) {
        // One path per colour: overlapping pieces inside a single path are filled once, so no joint shows.
        this.paths = Object.fromEntries([...new Set(pieces.map((c) => c.colour))].map((colour) => {
          const el = document.createElementNS(NS, 'path');
          el.setAttribute('fill', colour);
          svg.append(el);
          return [colour, el];
        }));
        pieces.forEach((c) => {
          const xs = P.slice(c.from, c.to + 1).map((p) => p.x);
          c.x0 = Math.min(...xs); c.x1 = Math.max(...xs);
          c.d = ribbon(c.from, c.to + (c.to < N - 1 && P[c.to + 1].k === P[c.to].k ? 1 : 0));
        });
        this.nib = document.createElementNS(NS, 'circle');
        svg.append(this.nib);
        return this;
      },
      // view: the stretch of the sheet on screen, [left, right]. Pieces outside it are left out.
      draw(t, view = [-Infinity, Infinity]) {
        const pen = at(t), d = {};
        let colour = pieces[0].colour;
        for (const c of pieces) {
          const done = pen.i >= c.to, active = !done && pen.i >= c.from && t > P[0].t;
          if (done || active) colour = c.colour;
          if ((done || active) && c.x1 > view[0] && c.x0 < view[1]) d[c.colour] = (d[c.colour] || '') + (done ? c.d : ribbon(c.from, pen.i, pen.tip));
        }
        for (const [c, el] of Object.entries(this.paths)) el.setAttribute('d', d[c] || '');
        this.nib.setAttribute('cx', f1(pen.tip.x)); this.nib.setAttribute('cy', f1(pen.tip.y));
        this.nib.setAttribute('r', t > P[0].t ? f1(pen.tip.h) : 0); this.nib.setAttribute('fill', colour);
        return pen;
      },
      pen(t) { const p = at(t); return { x: p.tip.x, y: p.tip.y, v: p.v }; },
      // When the pen first comes within reach of a place on the line.
      passes(x, y, reach = 40) { const p = P.find((q) => Math.hypot(q.x - x, q.y - y) < reach); return p ? p.t : null; },
    };
  }

  // keys: [{ t: [leaves, arrives], x, y, z, push }]. Each move starts from wherever the camera is by then,
  // and every hold keeps pushing in a little, so nothing on screen is ever quite still.
  function camera(keys, width = 1920, height = 1080) {
    const pose = (i, t) => {
      const k = keys[i];
      if (i > 0 && t < k.t[0]) return pose(i - 1, t);
      const next = keys[i + 1] ? keys[i + 1].t[0] : k.t[1] + 4;
      const hold = Math.max(1.6, next - k.t[1]);
      const grow = 1 + (k.push ?? 0.05) * clamp((t - k.t[1]) / hold, 0, 1);
      if (i === 0 || t >= k.t[1]) return { x: k.x, y: k.y, z: k.z * grow };
      k.from = k.from || pose(i - 1, k.t[0]);
      const u = smooth((t - k.t[0]) / (k.t[1] - k.t[0]));
      return { x: k.from.x + (k.x - k.from.x) * u, y: k.from.y + (k.y - k.from.y) * u,
        z: k.from.z * Math.pow(k.z / k.from.z, u) };
    };
    const at = (t) => pose(keys.length - 1, t);
    for (let t = 1 / 60, a = at(0); t < keys[keys.length - 1].t[1] + 1; t += 1 / 60) {
      const b = at(t), view = width / b.z;
      if (Math.hypot(b.x - a.x, b.y - a.y) > view * 0.09 || Math.abs(b.z / a.z - 1) > 0.06) throw new Error(`camera jump at ${t.toFixed(2)}`);
      a = b;
    }
    return { at, view: (t) => { const p = at(t), h = width / 2 / p.z + 60; return [p.x - h, p.x + h]; }, css: (t) => { const p = at(t); return `translate(${width / 2}px,${height / 2}px) scale(${p.z.toFixed(5)}) translate(${(-p.x).toFixed(2)}px,${(-p.y).toFixed(2)}px)`; } };
  }

  window.OneLine = { line, camera, through, smooth, clamp };
})();
