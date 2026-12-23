// Step 1: Quick, Draw! ndjson -> 32x32 training images, using the game's own rasterizer.
// node tools/1-rasterize.js <ndjson dir> <classes.txt> <out dir> <shard> <shards>
const fs = require('fs')
const path = require('path')
const { normalize, raster, silhouette, N } = require('../js/judge.js')

const [dir, classFile, out, shard, shards] = process.argv.slice(2)
const PER_CLASS = 3400 // the last 400 are held out for validation and score curves
const names = fs.readFileSync(classFile, 'utf8').split(/\r?\n/).filter(Boolean)
const rnd = Math.random

names.forEach((name, c) => {
  if (c % shards !== +shard) return
  const rows = fs.readFileSync(path.join(dir, name + '.ndjson'), 'utf8').split('\n').slice(0, -1)
  const imgs = [], strokes = []
  for (const row of rows) {
    if (imgs.length === PER_CLASS) break
    const r = JSON.parse(row)
    if (!r.recognized) continue
    const lines = r.drawing.map(([xs, ys]) => xs.map((x, i) => [x, ys[i]]))
    const held = imgs.length >= PER_CLASS - 400
    if (held) strokes.push(lines)
    let used = lines
    if (!held) { // small tilt / stretch
      const a = (rnd() - 0.5) * 0.3, sx = 0.88 + rnd() * 0.24, sh = (rnd() - 0.5) * 0.2
      used = lines.map((l) => l.map(([x, y]) => [sx * (x * Math.cos(a) - y * Math.sin(a)) + sh * y, x * Math.sin(a) + y * Math.cos(a)]))
    }
    const g = raster(normalize(used))
    if (!held && rnd() < 0.15) { // players colour shapes in; people in the dataset rarely do
      const s = silhouette(g), step = 2 + rnd() * 2, dir2 = rnd() < 0.5 ? 1 : -1, amt = 0.5 + rnd() * 0.5
      for (let i = 0; i < g.length; i++) if (s[i] && ((i % N) + dir2 * ((i / N) | 0) + N) % step < 1.3) g[i] = Math.max(g[i], amt)
    }
    imgs.push(Buffer.from(g.map((v) => v * 255)))
  }
  if (imgs.length < PER_CLASS) throw new Error(name + ': only ' + imgs.length)
  fs.writeFileSync(path.join(out, c + '.bin'), Buffer.concat(imgs))
  fs.writeFileSync(path.join(out, c + '.json'), JSON.stringify(strokes))
})
