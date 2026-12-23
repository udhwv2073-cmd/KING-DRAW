// KING DRAW bots: each bot knows how an object is built and draws it stroke by stroke with its own hand.
(function (root) {
  'use strict'
  const RED = '#ff1010', BLUE = '#0a2cff', GREEN = '#0aa70a', YELLOW = '#ffc400', BLACK = '#000000'

  // ---- path helpers, in a 0..100 box with y pointing down ----
  const pairs = (n) => { const p = []; for (let i = 0; i < n.length; i += 2) p.push([n[i], n[i + 1]]); return p }
  const L = (...n) => pairs(n)
  const E = (cx, cy, rx, ry = rx, from = -90, to = from + 360) => {
    const p = []
    for (let i = 0; i <= 40; i++) {
      const a = ((from + ((to - from) * i) / 40) * Math.PI) / 180
      p.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)])
    }
    return p
  }
  // Smooth curve through the given points (Catmull-Rom); closed when first = last.
  const C = (...n) => {
    const k = pairs(n), m = k.length - 1, out = []
    const closed = k[0][0] === k[m][0] && k[0][1] === k[m][1]
    const at = (i) => (closed ? k[(i + m) % m] : k[Math.min(m, Math.max(0, i))])
    for (let i = 0; i < m; i++) {
      const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
      for (let s = 0; s < 10; s++) {
        const t = s / 10
        out.push([0, 1].map((j) => 0.5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t * t * t)))
      }
    }
    out.push(k[m])
    return out
  }
  const ring = (count, cx, cy, r0, r1, turn = 0) => Array.from({ length: count }, (_, i) => {
    const a = ((turn + (360 * i) / count) * Math.PI) / 180
    return L(cx + r0 * Math.cos(a), cy + r0 * Math.sin(a), cx + r1 * Math.cos(a), cy + r1 * Math.sin(a))
  })
  const petals = (count, cx, cy, d, r) => Array.from({ length: count }, (_, i) => {
    const a = -90 + (360 * i) / count, q = (a * Math.PI) / 180
    return E(cx + d * Math.cos(q), cy + d * Math.sin(q), r, r, a + 180)
  })
  const star = (r) => {
    const p = []
    for (let i = 0; i <= 10; i++) { const a = ((-90 + 36 * i) * Math.PI) / 180, q = i % 2 ? 18 : r; p.push([50 + q * Math.cos(a), 52 + q * Math.sin(a)]) }
    return p
  }

  // Parts: [who draws it (e/m/h), colour, path or list of paths]. e = basic shapes only.
  const OBJECTS = {
    apple: { ar: 'تفاحة', parts: [
      ['e', RED, E(50, 60, 34, 31)],
      ['mh', RED, C(50, 33, 34, 26, 17, 36, 13, 56, 22, 80, 38, 93, 50, 88, 62, 93, 78, 80, 87, 56, 83, 36, 66, 26, 50, 33)],
      ['emh', BLACK, C(50, 34, 49, 22, 43, 10)],
      ['mh', GREEN, C(51, 25, 60, 11, 80, 7, 71, 22, 51, 25)],
      ['h', GREEN, L(52, 24, 70, 13)],
    ] },
    house: { ar: 'بيت', parts: [
      ['emh', BLUE, L(20, 46, 20, 92, 80, 92, 80, 46, 20, 46)],
      ['emh', RED, L(20, 46, 50, 12, 80, 46)],
      ['mh', BLACK, L(42, 92, 42, 66, 58, 66, 58, 92)],
      ['h', BLACK, L(26, 54, 38, 54, 38, 66, 26, 66, 26, 54)],
      ['h', BLACK, L(62, 54, 74, 54, 74, 66, 62, 66, 62, 54)],
    ] },
    tree: { ar: 'شجرة', parts: [
      ['e', GREEN, E(50, 35, 28, 27)],
      ['e', BLACK, [L(45, 62, 45, 95), L(55, 62, 55, 95)]],
      ['mh', GREEN, C(40, 60, 24, 62, 15, 50, 22, 38, 20, 24, 34, 20, 42, 8, 56, 8, 64, 19, 78, 22, 78, 38, 85, 50, 75, 62, 60, 60)],
      ['mh', BLACK, [C(41, 60, 44, 76, 38, 96), C(59, 60, 56, 76, 63, 96)]],
    ] },
    car: { ar: 'سيارة', parts: [
      ['e', RED, L(8, 45, 92, 45, 92, 70, 8, 70, 8, 45)],
      ['e', RED, L(28, 45, 34, 28, 66, 28, 72, 45)],
      ['mh', RED, C(8, 68, 6, 52, 14, 47, 27, 45, 36, 29, 50, 27, 65, 29, 76, 45, 90, 49, 95, 58, 93, 68)],
      ['mh', RED, [L(8, 68, 17, 68), L(37, 68, 64, 68), L(84, 68, 93, 68)]],
      ['emh', BLACK, [E(27, 70, 10), E(74, 70, 10)]],
      ['mh', BLUE, L(32, 45, 38, 33, 63, 33, 71, 45, 32, 45)],
      ['h', BLUE, L(51, 33, 51, 45)],
      ['h', BLACK, [E(27, 70, 4), E(74, 70, 4)]],
    ] },
    fish: { ar: 'سمكة', parts: [
      ['e', BLUE, E(42, 50, 32, 20, 0)],
      ['e', BLUE, L(74, 50, 94, 34, 94, 66, 74, 50)],
      ['mh', BLUE, C(94, 32, 76, 48, 56, 32, 34, 29, 16, 38, 7, 50, 16, 62, 34, 71, 56, 68, 76, 52, 94, 70)],
      ['mh', BLUE, C(94, 32, 88, 51, 94, 70)],
      ['mh', BLACK, E(22, 45, 2.5)],
      ['h', BLUE, C(34, 34, 39, 50, 34, 66)],
      ['h', BLACK, C(10, 55, 15, 56, 19, 54)],
    ] },
    cat: { ar: 'قطة', parts: [
      ['e', BLACK, E(50, 57, 34, 33)],
      ['e', BLACK, [L(22, 38, 22, 10, 42, 25), L(58, 25, 78, 10, 78, 38)]],
      ['mh', BLACK, C(41, 26, 50, 25, 59, 26)],
      ['mh', BLACK, [L(41, 26, 23, 8, 20, 40), L(59, 26, 77, 8, 80, 40)]],
      ['mh', BLACK, C(20, 40, 15, 58, 23, 78, 40, 90, 50, 91, 60, 90, 77, 78, 85, 58, 80, 40)],
      ['mh', GREEN, [E(37, 51, 4, 5), E(63, 51, 4, 5)]],
      ['mh', RED, L(46, 63, 54, 63, 50, 68, 46, 63)],
      ['h', BLACK, [C(50, 68, 47, 76, 39, 74), C(50, 68, 53, 76, 61, 74)]],
      ['mh', BLACK, [L(33, 65, 6, 60), L(33, 70, 6, 74), L(67, 65, 94, 60), L(67, 70, 94, 74)]],
    ] },
    sun: { ar: 'شمس', parts: [
      ['emh', YELLOW, E(50, 50, 22)],
      ['e', YELLOW, ring(5, 50, 50, 30, 44, -90)],
      ['m', YELLOW, ring(8, 50, 50, 28, 46, -90)],
      ['h', YELLOW, ring(12, 50, 50, 28, 46, -90)],
    ] },
    flower: { ar: 'زهرة', parts: [
      ['emh', YELLOW, E(50, 32, 8)],
      ['e', RED, petals(4, 50, 32, 17, 9)],
      ['m', RED, petals(5, 50, 32, 17, 10)],
      ['h', RED, petals(6, 50, 32, 17.5, 9.2)],
      ['emh', GREEN, C(50, 59, 51, 76, 49, 96)],
      ['mh', GREEN, C(50, 84, 58, 70, 73, 68, 66, 82, 50, 84)],
    ] },
    star: { ar: 'نجمة', parts: [
      ['emh', YELLOW, star(46)],
    ] },
    umbrella: { ar: 'مظلة', parts: [
      ['emh', BLUE, E(50, 50, 42, 40, 180, 360)],
      ['e', BLUE, L(8, 50, 92, 50)],
      ['mh', BLUE, [E(18.5, 50, 10.5, 6, 180, 360), E(39.5, 50, 10.5, 6, 180, 360), E(60.5, 50, 10.5, 6, 180, 360), E(81.5, 50, 10.5, 6, 180, 360)]],
      ['e', BLACK, L(50, 50, 50, 92)],
      ['mh', BLACK, C(50, 46, 50, 70, 50, 86, 44, 94, 37, 87)],
      ['h', BLUE, [C(50, 10, 35, 26, 29, 48), C(50, 10, 65, 26, 71, 48)]],
    ] },
    'ice cream': { ar: 'مثلجات', parts: [
      ['emh', YELLOW, L(30, 44, 50, 96, 70, 44, 30, 44)],
      ['e', RED, E(50, 28, 20, 17)],
      ['mh', RED, C(28, 44, 25, 24, 38, 8, 50, 5, 62, 8, 75, 24, 72, 44)],
      ['h', YELLOW, [L(38, 45, 58, 76), L(50, 45, 64, 62), L(62, 45, 42, 76), L(50, 45, 36, 62)]],
    ] },
    sailboat: { ar: 'مركب شراعي', parts: [
      ['emh', RED, L(12, 70, 88, 70, 74, 90, 26, 90, 12, 70)],
      ['emh', BLACK, L(50, 70, 50, 8)],
      ['emh', BLUE, L(53, 10, 84, 62, 53, 62)],
      ['mh', BLUE, L(47, 18, 22, 62, 47, 62)],
      ['h', BLUE, C(4, 95, 16, 91, 28, 96, 40, 91, 52, 96, 64, 91, 76, 96, 88, 91, 97, 95)],
    ] },
    'coffee cup': { ar: 'فنجان قهوة', parts: [
      ['e', BLACK, L(16, 36, 16, 88, 66, 88, 66, 36, 16, 36)],
      ['e', BLACK, E(66, 60, 17, 14, -90, 90)],
      ['mh', BLACK, E(41, 38, 28, 7)],
      ['mh', BLACK, C(13, 38, 14, 62, 20, 84, 30, 90, 41, 91, 52, 90, 62, 84, 68, 62, 69, 38)],
      ['mh', BLACK, C(69, 48, 82, 45, 90, 55, 84, 69, 66, 75)],
      ['h', BLUE, [C(30, 26, 26, 20, 33, 14, 29, 6), C(42, 26, 38, 20, 45, 14, 41, 6), C(54, 26, 50, 20, 57, 14, 53, 6)]],
    ] },
    key: { ar: 'مفتاح', parts: [
      ['emh', YELLOW, E(22, 50, 17, 17, 0)],
      ['e', YELLOW, L(39, 50, 95, 50)],
      ['e', YELLOW, [L(80, 50, 80, 64), L(92, 50, 92, 64)]],
      ['mh', YELLOW, L(38, 46, 95, 46, 95, 66, 88, 66, 88, 55, 82, 55, 82, 64, 75, 64, 75, 55, 38, 55)],
      ['mh', YELLOW, E(20, 50, 7)],
    ] },
    butterfly: { ar: 'فراشة', parts: [
      ['e', BLACK, L(50, 22, 50, 84)],
      ['e', BLUE, [E(30, 36, 19, 17, 0), E(70, 36, 19, 17, 180), E(33, 68, 15, 13, 0), E(67, 68, 15, 13, 180)]],
      ['mh', BLACK, E(50, 53, 3.5, 27)],
      ['mh', BLUE, [C(47, 45, 34, 18, 12, 12, 7, 30, 18, 50, 47, 53), C(53, 45, 66, 18, 88, 12, 93, 30, 82, 50, 53, 53)]],
      ['mh', BLUE, [C(47, 56, 24, 57, 16, 74, 28, 90, 41, 82, 48, 66), C(53, 56, 76, 57, 84, 74, 72, 90, 59, 82, 52, 66)]],
      ['mh', BLACK, [C(49, 27, 45, 14, 36, 8), C(51, 27, 55, 14, 64, 8)]],
      ['h', RED, [E(22, 31, 3.5), E(78, 31, 3.5)]],
    ] },
    clock: { ar: 'ساعة', parts: [
      ['emh', BLACK, E(50, 50, 44)],
      ['emh', RED, L(50, 50, 50, 20)],
      ['emh', RED, L(50, 50, 70, 58)],
      ['m', BLACK, ring(4, 50, 50, 35, 42)],
      ['h', BLACK, ring(12, 50, 50, 39, 43)],
    ] },
    mushroom: { ar: 'فطر', parts: [
      ['e', RED, E(50, 48, 40, 34, 180, 360)],
      ['e', RED, L(10, 48, 90, 48)],
      ['e', BLACK, L(40, 48, 40, 90, 60, 90, 60, 48)],
      ['mh', RED, C(9, 50, 14, 28, 32, 12, 50, 9, 68, 12, 86, 28, 91, 50, 72, 55, 50, 56, 28, 55, 9, 50)],
      ['mh', BLACK, C(39, 56, 41, 72, 36, 88, 50, 93, 64, 88, 59, 72, 61, 56)],
      ['mh', RED, [E(33, 34, 6, 5), E(56, 25, 6, 5)]],
      ['h', RED, [E(72, 41, 5, 4), E(50, 44, 4, 3)]],
    ] },
    snowman: { ar: 'رجل ثلج', parts: [
      ['e', BLUE, [E(50, 68, 25), E(50, 28, 15)]],
      ['mh', BLUE, [E(50, 76, 25, 20), E(50, 43, 19, 14), E(50, 18, 13, 11)]],
      ['mh', BLACK, [E(45, 16, 1.2), E(55, 16, 1.2)]],
      ['mh', BLACK, [L(32, 42, 19, 35), L(68, 42, 81, 35)]],
      ['h', RED, L(50, 20, 58, 21, 50, 23)],
      ['h', BLACK, [E(50, 39, 1.2), E(50, 47, 1.2)]],
    ] },
    airplane: { ar: 'طائرة', parts: [
      ['e', BLUE, E(50, 50, 44, 10, 0)],
      ['e', BLUE, [L(42, 41, 54, 14, 60, 41), L(42, 59, 54, 86, 60, 59)]],
      ['mh', BLUE, C(6, 50, 12, 43, 28, 41, 60, 41, 84, 44, 94, 48, 90, 55, 60, 58, 28, 58, 12, 56, 6, 50)],
      ['mh', BLUE, [L(40, 41, 58, 12, 66, 12, 58, 41), L(40, 58, 58, 88, 66, 88, 58, 58)]],
      ['mh', BLUE, L(80, 43, 90, 27, 96, 27, 93, 47)],
      ['h', BLACK, [E(26, 48, 2), E(35, 48, 2), E(44, 48, 2), E(53, 48, 2)]],
    ] },
    'hot air balloon': { ar: 'منطاد', parts: [
      ['e', RED, E(50, 36, 32)],
      ['mh', RED, C(43, 70, 28, 56, 18, 38, 24, 17, 40, 6, 50, 5, 60, 6, 76, 17, 82, 38, 72, 56, 57, 70)],
      ['mh', RED, L(43, 70, 57, 70)],
      ['emh', BLACK, L(42, 82, 58, 82, 56, 95, 44, 95, 42, 82)],
      ['emh', BLACK, [L(43, 69, 43, 82), L(57, 69, 57, 82)]],
      ['h', YELLOW, [C(50, 5, 37, 34, 47, 70), C(50, 5, 63, 34, 53, 70)]],
    ] },
  }

  // How steady each hand is: jitter in object units, proportion error, and how fast it works.
  const LEVELS = {
    easy: { key: 'e', wobble: 5, shift: 8, scale: 0.26, stretch: 0.34, finish: [0.3, 0.45] },
    medium: { key: 'm', wobble: 2.6, shift: 4, scale: 0.13, stretch: 0.18, finish: [0.33, 0.5] },
    hard: { key: 'h', wobble: 0.5, shift: 0.6, scale: 0.02, stretch: 0.04, finish: [0.36, 0.55] },
  }

  function resample(path, step) {
    const out = [path[0]]
    for (let i = 1; i < path.length; i++) {
      const [ax, ay] = path[i - 1], [bx, by] = path[i], n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / step))
      for (let k = 1; k <= n; k++) out.push([ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n])
    }
    return out
  }

  // Plans a fresh drawing: strokes with canvas points and the time (ms) each one is drawn.
  function plan(name, level, width, height, duration, rnd = Math.random) {
    const hand = LEVELS[level], sym = () => rnd() * 2 - 1
    const zoom = (Math.min(width, height) * (0.74 + rnd() * 0.1)) / 100
    const ox = width / 2 + sym() * width * 0.08, oy = height / 2 + sym() * height * 0.03
    const sx = 1 + sym() * hand.stretch, sy = 1 + sym() * hand.stretch, tilt = sym() * hand.shift * 0.02
    const strokes = []
    for (const [who, color, paths] of OBJECTS[name].parts) {
      if (!who.includes(hand.key)) continue
      for (const path of typeof paths[0][0] === 'number' ? [paths] : paths) {
        const pts = resample(path, 1.2)
        const mx = pts.reduce((s, p) => s + p[0], 0) / pts.length, my = pts.reduce((s, p) => s + p[1], 0) / pts.length
        const [dx, dy, kx, ky] = [sym() * hand.shift, sym() * hand.shift, 1 + sym() * hand.scale, 1 + sym() * hand.scale]
        // slow hand drift: two sines per axis with random phase
        const w = Array.from({ length: 4 }, () => [rnd() * 6.3, 0.05 + rnd() * 0.09, sym() * hand.wobble])
        // tiny details are drawn with tiny errors
        const span = Math.min(1, Math.max(...pts.map((p) => Math.hypot(p[0] - mx, p[1] - my))) / 14 + 0.15)
        const drift = (i, a, b) => span * (w[a][2] * Math.sin(w[a][0] + i * w[a][1]) + w[b][2] * 0.6 * Math.sin(w[b][0] + i * w[b][1] * 2.3))
        strokes.push({ color, pts: pts.map(([x, y], i) => {
          const u = ((x - mx) * kx + mx + dx + drift(i, 0, 1) - 50) * sx, v = ((y - my) * ky + my + dy + drift(i, 2, 3) - 50) * sy
          return [ox + (u - v * tilt) * zoom, oy + (v + u * tilt) * zoom]
        }) })
      }
    }
    // Keep a shaky drawing on the paper.
    const all = strokes.flatMap((s) => s.pts), PAD = 12
    ;[width, height].forEach((room, k) => {
      const v = all.map((p) => p[k]), lo = Math.min(...v), hi = Math.max(...v), f = Math.min(1, (room - 2 * PAD) / (hi - lo))
      const to = Math.min(room - PAD - (hi - lo) * f, Math.max(PAD, lo))
      all.forEach((p) => { p[k] = to + (p[k] - lo) * f })
    })
    // Lay strokes on the clock: time by length, plus a pause to move the pen.
    const start = duration * (0.02 + rnd() * 0.03), end = duration * (hand.finish[0] + rnd() * (hand.finish[1] - hand.finish[0]))
    const cost = strokes.map((s) => s.pts.length + 12), unit = (end - start) / cost.reduce((a, b) => a + b, 0)
    let t = start
    strokes.forEach((s, i) => { s.t0 = t; s.t1 = t + s.pts.length * unit; t += cost[i] * unit })
    return strokes
  }

  // What the bot has on paper after `t` ms.
  const drawnBy = (strokes, t) => strokes.filter((s) => s.t0 < t).map((s) => (
    t >= s.t1 ? s : { color: s.color, pts: s.pts.slice(0, Math.max(1, Math.ceil((s.pts.length * (t - s.t0)) / (s.t1 - s.t0)))) }
  ))

  const api = { OBJECTS, plan, drawnBy, resample, COLORS: [RED, BLUE, GREEN, YELLOW, BLACK] }
  if (typeof module !== 'undefined') module.exports = api
  else root.KingBots = api
})(typeof window === 'undefined' ? globalThis : window)
