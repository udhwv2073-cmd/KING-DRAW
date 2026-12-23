// node --test tests/king-draw.test.js
const test = require('node:test')
const assert = require('node:assert/strict')
const model = require('../js/model.js')
const { createJudge, inkLines } = require('../js/judge.js')
const { OBJECTS, plan, drawnBy, COLORS } = require('../js/bots.js')

const judge = createJudge(model)
const names = Object.keys(OBJECTS)
// seeded so a failure can be repeated
const seeded = (s) => () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 }
const RUNS = 8

const table = names.map((name, n) => {
  const row = { name }
  for (const level of ['easy', 'medium', 'hard']) {
    let sum = 0
    for (let i = 0; i < RUNS; i++) sum += judge.score(name, plan(name, level, 924, 442, 60000, seeded(n * 100 + i)).map((s) => s.pts)).total
    row[level] = Math.round(sum / RUNS)
  }
  return row
})
const mean = (k) => table.reduce((s, r) => s + r[k], 0) / table.length

test('difficulty shows in the scores the judge gives, overall and per object', (t) => {
  for (const r of table) t.diagnostic(`${r.name}: ${r.easy} / ${r.medium} / ${r.hard}`)
  t.diagnostic(`mean: ${mean('easy').toFixed(0)} / ${mean('medium').toFixed(0)} / ${mean('hard').toFixed(0)}`)
  assert.ok(mean('easy') + 10 < mean('medium') && mean('medium') + 3 < mean('hard'))
  for (const r of table) assert.ok(r.hard > r.easy, `${r.name}: hard ${r.hard} <= easy ${r.easy}`)
})

test('a human sketch of the object beats the same sketch submitted for another object', () => {
  names.forEach((name, i) => {
    const sketch = model.targets[name].protos[0], other = names[(i + 7) % names.length]
    const own = judge.score(name, sketch).total, wrong = judge.score(other, sketch).total
    assert.ok(own >= 60 && wrong <= 40 && own <= 100, `${name}: own ${own}, as ${other} ${wrong}`)
  })
})

test('blank, dot and scribble score low', () => {
  const rnd = seeded(5)
  const scribble = [Array.from({ length: 200 }, () => [rnd() * 900, rnd() * 440])]
  for (const name of names) {
    assert.equal(judge.score(name, []).total, 0)
    assert.equal(judge.score(name, [[[50, 50]]]).total, 0)
    assert.ok(judge.score(name, scribble).total < 35, `${name} scribble ${judge.score(name, scribble).total}`)
  }
})

test('score ignores position and size and is repeatable', () => {
  const lines = model.targets.apple.protos[1]
  const moved = lines.map((l) => l.map(([x, y]) => [x * 2 + 300, y * 2 + 40]))
  assert.ok(Math.abs(judge.score('apple', lines).exact - judge.score('apple', moved).exact) < 0.5)
  assert.equal(judge.score('apple', lines).exact, judge.score('apple', lines).exact)
})

test('eraser cuts lines and clear removes them', () => {
  const line = { pts: Array.from({ length: 101 }, (_, x) => [x, 0]) }
  const cut = inkLines([line, { erase: 10, pts: [[50, 0]] }])
  assert.equal(cut.length, 2)
  assert.ok(cut[0].at(-1)[0] === 40 && cut[1][0][0] === 60)
  assert.deepEqual(inkLines([line, { clear: true }]), [])
  assert.equal(inkLines([line, { erase: 10, pts: [[50, 0]] }, line]).length, 3)
})

test('bots finish in time, stay on the canvas, use the player palette and never repeat a drawing', () => {
  for (const name of names) for (const level of ['easy', 'medium', 'hard']) for (const [w, h] of [[924, 442], [924, 924]]) {
    const s = plan(name, level, w, h, 60000)
    assert.ok(s.length && s.at(-1).t1 < 60000)
    assert.equal(drawnBy(s, 0).length, 0)
    assert.equal(drawnBy(s, 60000).length, s.length)
    for (const { pts, color } of s) {
      assert.ok(COLORS.includes(color))
      for (const [x, y] of pts) assert.ok(x > 11 && x < w - 11 && y > 11 && y < h - 11, `${name} ${level} leaves the ${w}x${h} canvas at ${x},${y}`)
    }
    assert.notDeepEqual(s[0].pts, plan(name, level, w, h, 60000)[0].pts)
  }
})
