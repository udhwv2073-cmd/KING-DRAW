// Step 4: measure the judge on human drawings that were used neither for training nor for calibration.
// node tools/4-evaluate.js <ndjson dir> [drawings per object]
const fs = require('fs')
const path = require('path')
const { createJudge } = require('../js/judge.js')
const { OBJECTS } = require('../js/bots.js')
const model = require('../js/model.js')

const [dir, count = 40] = process.argv.slice(2)
const USED = 3400 // recognised drawings per class consumed by 1-rasterize.js
const judge = createJudge(model)
const names = Object.keys(OBJECTS)
const PARTS = ['recognition', 'shape', 'structure', 'features', 'completeness']
const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length
const at = (v, q) => [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(q * v.length))]

const fresh = {}
for (const name of names) {
  const rows = fs.readFileSync(path.join(dir, name + '.ndjson'), 'utf8').split('\n').slice(0, -1)
  let seen = 0
  fresh[name] = []
  for (const row of rows) {
    const r = JSON.parse(row)
    if (r.recognized && ++seen > USED && fresh[name].length < +count) fresh[name].push(r.drawing.map(([xs, ys]) => xs.map((x, i) => [x, ys[i]])))
  }
}

const all = { own: [], wrong: [], half: [], wins: 0, pairs: 0 }
console.log('object           n   own(mean p10 p50 p90) wrong(mean p90) half(mean) | ' + PARTS.join(' '))
names.forEach((name, k) => {
  const own = fresh[name].map((l) => judge.score(name, l))
  const wrong = fresh[name].map((_, i) => { const o = names[(k + 1 + (i % (names.length - 1))) % names.length]; return judge.score(name, fresh[o][i % fresh[o].length]).total })
  // incomplete: the first half of the ink of the same drawings
  const half = fresh[name].map((lines) => {
    let left = lines.flat().length / 2
    return judge.score(name, lines.map((l) => { const part = l.slice(0, Math.max(0, Math.ceil(left))); left -= l.length; return part })).total
  })
  const t = own.map((r) => r.total)
  t.forEach((a) => wrong.forEach((b) => { all.pairs++; all.wins += a > b ? 1 : a === b ? 0.5 : 0 }))
  all.own.push(...t); all.wrong.push(...wrong); all.half.push(...half)
  console.log(name.padEnd(16), String(t.length).padStart(3), [mean(t), at(t, 0.1), at(t, 0.5), at(t, 0.9)].map((v) => v.toFixed(0).padStart(4)).join(''), '  |', [mean(wrong), at(wrong, 0.9)].map((v) => v.toFixed(0).padStart(3)).join(' '), ' |', mean(half).toFixed(0).padStart(3), ' |', PARTS.map((p) => mean(own.map((r) => r.parts[p])).toFixed(0)).join(' '))
})
console.log(`\nall: correct object mean ${mean(all.own).toFixed(1)} median ${at(all.own, 0.5)} | wrong object mean ${mean(all.wrong).toFixed(1)}, p95 ${at(all.wrong, 0.95)} | half-finished mean ${mean(all.half).toFixed(1)}`)
console.log(`a correct drawing outscores a wrong one in ${((100 * all.wins) / all.pairs).toFixed(2)}% of pairs`)
console.log(`correct drawings under 40: ${((100 * all.own.filter((v) => v < 40).length) / all.own.length).toFixed(1)}% | wrong drawings over 40: ${((100 * all.wrong.filter((v) => v > 40).length) / all.wrong.length).toFixed(1)}%`)
