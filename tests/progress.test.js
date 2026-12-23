const test = require('node:test')
const assert = require('node:assert/strict')
const { clean, add, merge } = require('../js/progress.js')

const round = (n, score = 50, rank = 2) => ({ id: `r${n}`, word: 'car', score, rank, of: 4, mode: 'easy', at: n })
const play = (from, to) => { let d = clean(null); for (let i = from; i <= to; i++) d = add(d, round(i)); return d }

test('a round counts once, wins need a first place with points', () => {
  let d = add(add(clean(null), round(1, 80, 1)), round(1, 80, 1))
  assert.deepEqual([d.points, d.rounds, d.wins], [80, 1, 1])
  d = add(d, round(2, 0, 1))
  assert.deepEqual([d.points, d.rounds, d.wins], [80, 2, 1])
})

test('damaged storage never breaks the record', () => {
  for (const bad of [null, 5, 'x', [], { points: -3, rounds: NaN, wins: 'a', history: [null, {}, 7] }]) assert.deepEqual(clean(bad), { points: 0, rounds: 0, wins: 0, history: [] })
})

test('merging device and account copies adds missing rounds without double counting', () => {
  assert.equal(merge(play(1, 5), play(4, 7)).rounds, 7)
  assert.equal(merge(play(1, 50), play(1, 40)).rounds, 50) // rounds older than the kept history are already in the total
  assert.equal(merge(play(1, 50), play(1, 50)).points, 2500)
})
