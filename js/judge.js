// KING DRAW judge: a small CNN trained on real human sketches (Quick, Draw!) plus geometric comparison.
// Classic script so the game also runs from file://; Node tests load it through module.exports.
(function (root) {
  'use strict'
  const N = 32
  const EPS = 1e-6

  const bounds = (pts) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const [x, y] of pts) {
      if (x < x0) x0 = x
      if (y < y0) y0 = y
      if (x > x1) x1 = x
      if (y > y1) y1 = y
    }
    return [x0, y0, x1, y1]
  }
  const extent = (pts) => { const b = bounds(pts); return Math.max(b[2] - b[0], b[3] - b[1]) }

  // Centre and scale the drawing so position and size on the canvas never matter.
  function normalize(lines) {
    const big = extent(lines.flat())
    // A stray tap must not shrink the whole drawing, so dots do not count for the bounding box.
    const main = lines.filter((l) => extent(l) > big * 0.04)
    const [x0, y0, x1, y1] = bounds((main.length ? main : lines).flat())
    const s = (N - 5) / Math.max(x1 - x0, y1 - y0, EPS)
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2
    return lines.map((l) => l.map(([x, y]) => [(x - cx) * s + N / 2 - 0.5, (y - cy) * s + N / 2 - 0.5]))
  }

  // Anti-aliased centre lines: brush width does not change the score.
  function raster(lines) {
    const g = new Float32Array(N * N)
    for (const l of lines) {
      for (let i = 0; i < Math.max(1, l.length - 1); i++) {
        const [ax, ay] = l[i], [bx, by] = l[Math.min(i + 1, l.length - 1)]
        const dx = bx - ax, dy = by - ay, d2 = dx * dx + dy * dy
        const X1 = Math.min(N - 1, Math.ceil(Math.max(ax, bx) + 1.3)), Y1 = Math.min(N - 1, Math.ceil(Math.max(ay, by) + 1.3))
        for (let y = Math.max(0, Math.floor(Math.min(ay, by) - 1.3)); y <= Y1; y++) {
          for (let x = Math.max(0, Math.floor(Math.min(ax, bx) - 1.3)); x <= X1; x++) {
            const t = d2 ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / d2)) : 0
            const v = 1.3 - Math.hypot(x - ax - t * dx, y - ay - t * dy)
            const k = y * N + x
            if (v > g[k]) g[k] = Math.min(1, v)
          }
        }
      }
    }
    return g
  }

  // Everything the outside cannot reach. Ink is thickened by one pixel first so small gaps still close.
  function silhouette(g) {
    const M = N + 4
    const wall = new Uint8Array(M * M), out = new Uint8Array(M * M)
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      if (g[y * N + x] > 0.4) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) wall[(y + 2 + j) * M + x + 2 + i] = 1
    }
    const stack = [0]
    out[0] = 1
    while (stack.length) {
      const k = stack.pop(), x = k % M
      for (const n of [x ? k - 1 : -1, x < M - 1 ? k + 1 : -1, k - M, k + M]) {
        if (n >= 0 && n < M * M && !wall[n] && !out[n]) { out[n] = 1; stack.push(n) }
      }
    }
    const s = new Uint8Array(N * N)
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) s[y * N + x] = out[(y + 2) * M + x + 2] ? 0 : 1
    return s
  }

  // Distance from every pixel to the nearest ink (two-pass chamfer).
  function distances(g) {
    const d = new Float32Array(N * N)
    for (let i = 0; i < d.length; i++) d[i] = g[i] > 0.5 ? 0 : 99
    const pass = (from, to, step, nb) => {
      for (let k = from; k !== to; k += step) {
        const x = k % N, y = (k / N) | 0
        for (const [i, j, c] of nb) {
          if (x + i >= 0 && x + i < N && y + j >= 0 && y + j < N) d[k] = Math.min(d[k], d[(y + j) * N + x + i] + c)
        }
      }
    }
    pass(0, N * N, 1, [[-1, 0, 1], [0, -1, 1], [-1, -1, 1.35], [1, -1, 1.35]])
    pass(N * N - 1, -1, -1, [[1, 0, 1], [0, 1, 1], [1, 1, 1.35], [-1, 1, 1.35]])
    return d
  }

  function describe(lines) {
    const g = raster(normalize(lines))
    return { g, s: silhouette(g), d: distances(g) }
  }

  // Mean closeness (1 = on the line, 0 = 5+ px away) of a's ink to b's ink.
  // Ink inside b's outline is worth at least `inside`: added detail or colouring is not a mistake.
  function closeness(a, b, inside = 0) {
    let sum = 0, n = 0
    for (let i = 0; i < N * N; i++) if (a.g[i] > 0.5) { sum += Math.max(b.s[i] ? inside : 0, 1 - b.d[i] / 5); n++ }
    return n ? sum / n : 0
  }

  // Geometric similarity to the closest human example of the object.
  function geometry(a, protos) {
    let best = null
    for (const p of protos) {
      let inter = 0, uni = 0
      for (let i = 0; i < N * N; i++) { inter += a.s[i] & p.s[i]; uni += a.s[i] | p.s[i] }
      const m = { shape: inter / uni, structure: closeness(a, p, 0.75), completeness: closeness(p, a) }
      m.total = m.shape + m.structure + m.completeness
      if (!best || m.total > best.total) best = m
    }
    return best
  }

  // ---- CNN forward pass: 3 x (conv3x3 same, relu, maxpool2), dense relu, dense softmax ----
  function forward(net, g) {
    let a = g, c = 1, n = N
    for (const [w, b] of net.conv) {
      const out = b.length, m = n / 2, r = new Float32Array(out * m * m)
      for (let o = 0; o < out; o++) {
        const f = new Float32Array(n * n).fill(b[o])
        for (let i = 0; i < c; i++) for (let j = 0; j < 9; j++) {
          const v = w[(o * c + i) * 9 + j], oy = ((j / 3) | 0) - 1, ox = (j % 3) - 1
          for (let y = Math.max(0, -oy); y < Math.min(n, n - oy); y++) {
            const src = i * n * n + (y + oy) * n + ox
            for (let x = Math.max(0, -ox); x < Math.min(n, n - ox); x++) f[y * n + x] += v * a[src + x]
          }
        }
        for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) {
          const k = 2 * y * n + 2 * x
          r[(o * m + y) * m + x] = Math.max(0, f[k], f[k + 1], f[k + n], f[k + n + 1])
        }
      }
      a = r; c = out; n = m
    }
    const dense = ([w, b], v) => Array.from(b, (q, o) => {
      let s = q
      for (let i = 0; i < v.length; i++) s += w[o * v.length + i] * v[i]
      return s
    })
    const feat = dense(net.fc1, a).map((v) => Math.max(0, v))
    const logits = dense(net.fc2, feat)
    const top = Math.max(...logits), e = logits.map((v) => Math.exp(v - top)), sum = e.reduce((p, q) => p + q, 0)
    return { feat, prob: e.map((v) => v / sum) }
  }

  const cosine = (a, b) => {
    let ab = 0, aa = 0, bb = 0
    for (let i = 0; i < a.length; i++) { ab += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i] }
    return ab / (Math.sqrt(aa * bb) + EPS)
  }

  // Weights are int8 with one scale per tensor.
  function unpack(model) {
    const raw = atob(model.weights)
    let at = 0
    const t = model.tensors.map(([n, scale]) => Float32Array.from({ length: n }, () => ((raw.charCodeAt(at++) << 24) >> 24) * scale))
    return { conv: [[t[0], t[1]], [t[2], t[3]], [t[4], t[5]]], fc1: [t[6], t[7]], fc2: [t[8], t[9]] }
  }

  // Raw value -> 0..100 on a curve measured from held-out human drawings of the same object.
  function curve(v, knots) {
    if (v <= knots[0][0]) return knots[0][1]
    for (let i = 1; i < knots.length; i++) {
      const [x0, y0] = knots[i - 1], [x1, y1] = knots[i]
      if (v <= x1) return y0 + ((y1 - y0) * (v - x0)) / (x1 - x0 + EPS)
    }
    return knots[knots.length - 1][1]
  }

  // How sure the network is that the drawing shows the object.
  const RECOGNITION = [[0, 0], [0.03, 10], [0.3, 45], [0.7, 72], [0.95, 92], [0.995, 100]]
  const WEIGHTS = { recognition: 0.35, shape: 0.2, structure: 0.15, features: 0.15, completeness: 0.15 }

  function createJudge(model) {
    const net = unpack(model)
    const refs = {} // prepared when an object is first judged: keeps start-up instant

    function measure(name, lines) {
      const a = describe(lines), out = forward(net, a.g), geo = geometry(a, refs[name] ||= model.targets[name].protos.map(describe))
      const p = out.prob[model.classes.indexOf(name)]
      return {
        recognition: p,
        features: Math.max(...model.targets[name].centroids.map((c) => cosine(out.feat, c))),
        shape: geo.shape, structure: geo.structure, completeness: geo.completeness,
        prob: out.prob,
      }
    }

    // lines: [[[x, y], ...], ...] as drawn. The judge never learns who drew them.
    function score(name, lines) {
      lines = lines.filter((l) => l.length)
      const parts = { recognition: 0, shape: 0, structure: 0, features: 0, completeness: 0 }
      if (!lines.length || extent(lines.flat()) < 8) return { total: 0, exact: 0, parts }
      const m = measure(name, lines)
      let exact = 0
      for (const k in parts) {
        parts[k] = curve(m[k], k === 'recognition' ? RECOGNITION : model.targets[name].curves[k])
        exact += parts[k] * WEIGHTS[k]
      }
      // Similar outlines must not rescue a drawing of something else.
      exact *= 0.45 + 0.55 * Math.min(1, parts.recognition / 60)
      for (const k in parts) parts[k] = Math.round(parts[k])
      return { total: Math.round(exact), exact, parts }
    }
    return { score, measure }
  }

  // Drawing actions -> the strokes still visible: erasers cut strokes, clear removes them.
  function visibleInk(actions) {
    let ink = []
    for (const a of actions) {
      if (a.clear) ink = []
      else if (!a.erase) ink.push(a)
      else {
        const [x0, y0, x1, y1] = bounds(a.pts), r = a.erase
        const gone = ([x, y]) => x > x0 - r && x < x1 + r && y > y0 - r && y < y1 + r && a.pts.some((p) => Math.hypot(p[0] - x, p[1] - y) < r)
        ink = ink.flatMap((l) => {
          const kept = [[]]
          for (const p of l.pts) if (!gone(p)) kept[kept.length - 1].push(p); else if (kept[kept.length - 1].length) kept.push([])
          if (kept[0].length === l.pts.length) return [l]
          return kept.filter((k) => k.length).map((pts) => ({ ...l, pts }))
        })
      }
    }
    return ink
  }
  const inkLines = (actions) => visibleInk(actions).map((a) => a.pts)

  const api = { createJudge, visibleInk, inkLines,describe, geometry, silhouette, raster, normalize, forward, unpack, N }
  if (typeof module !== 'undefined') module.exports = api
  else root.KingJudge = api
})(typeof window === 'undefined' ? globalThis : window)
