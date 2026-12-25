// Private room rules, driven with a fake clock: node --test tests/room.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import judge from '../js/judge.js'
import model from '../js/model.js'
import bots from '../js/bots.js'
import online from '../js/online.js'
import { Room, checkInk, cleanName, isRude, AUTO_START_MS, ROUND_MS, COUNTDOWN_MS, GRACE_MS, EMPTY_ROOM_MS, MAX_PLAYERS } from '../server/room.mjs'

const theJudge = judge.createJudge(model)
function setup(names = ['A', 'B']) {
  let n = 0
  const t = { now: 1e6, inbox: {} }
  const deps = {
    now: () => t.now, random: Math.random, token: () => String(++n).padStart(8, '0') + 'secret', judge: theJudge, words: ['apple', 'car'],
    send: (id, m) => (t.inbox[id] ||= []).push(JSON.parse(JSON.stringify(m))),
  }
  t.deps = deps
  t.room = new Room(deps)
  t.room.s.code = 'ABC234'
  t.p = names.map((name) => t.room.join({ name }))
  t.last = (p, type = 'state') => t.inbox[p.id].filter((m) => m.t === type).at(-1)
  t.play = () => {
    t.p.slice(1).forEach((p) => t.room.message(p.id, { t: 'ready', ready: true }))
    t.room.message(t.p[0].id, { t: 'start' })
    t.now += COUNTDOWN_MS
    t.room.tick()
  }
  return t
}
const drawing = (name, level = 'hard') => online.pack(bots.plan(name, level, 924, 442, ROUND_MS).map((s) => ({ ...s, size: 14 })), 442, bots.COLORS)
const fails = (code, f) => assert.throws(f, { message: code })

test('everyone gets the same word and the same clock, and the word stays secret until the start', () => {
  const t = setup(['A', 'B', 'C'])
  t.p.slice(1).forEach((p) => t.room.message(p.id, { t: 'ready', ready: true }))
  t.room.message(t.p[0].id, { t: 'start' })
  for (const p of t.p) { assert.equal(t.last(p).phase, 'countdown'); assert.equal(t.last(p).word, null) }
  t.now += COUNTDOWN_MS - 1; t.room.tick(); assert.equal(t.room.s.phase, 'countdown')
  t.now += 1; t.room.tick()
  const views = t.p.map((p) => t.last(p))
  assert.ok(views.every((v) => v.phase === 'drawing' && v.word && v.word === views[0].word && v.startAt === views[0].startAt && v.endAt === v.startAt + ROUND_MS))
})

test('start needs the host, two players and everyone ready', () => {
  const t = setup(['A'])
  fails('need_players', () => t.room.message(t.p[0].id, { t: 'start' }))
  const b = t.room.join({ name: 'B' })
  fails('not_ready', () => t.room.message(t.p[0].id, { t: 'start' }))
  fails('not_host', () => t.room.message(b.id, { t: 'start' }))
  t.room.message(b.id, { t: 'ready', ready: true })
  t.room.message(t.p[0].id, { t: 'start' })
  fails('wrong_phase', () => t.room.message(t.p[0].id, { t: 'start' }))
})

test('the server scores the ink itself: claimed scores are ignored and the better drawing wins', () => {
  const t = setup()
  t.play()
  const { word, round } = t.room.s
  t.room.message(t.p[0].id, { t: 'submit', round, score: 100, total: 100, ink: drawing(word === 'apple' ? 'car' : 'apple') })
  t.room.message(t.p[1].id, { t: 'submit', round, ink: drawing(word) })
  const r = t.last(t.p[0]).results
  assert.equal(r[0].name, 'B')
  assert.ok(r[0].total > 60 && r[1].total < 40, `${r[0].total} / ${r[1].total}`)
  assert.deepEqual(t.last(t.p[0]).results, t.last(t.p[1]).results)
  const ink = r[0].ink.strokes.map(({ p }) => Array.from({ length: p.length / 2 }, (_, i) => [p[2 * i], p[2 * i + 1]]))
  assert.equal(theJudge.score(word, ink).total, r[0].total)
})

test('one submission per round, and none for another round, phase or after the clock', () => {
  const t = setup()
  fails('wrong_phase', () => t.room.message(t.p[0].id, { t: 'submit', round: 0, ink: drawing('car') }))
  t.play()
  const { round } = t.room.s, good = { t: 'submit', round, ink: drawing('car') }
  fails('wrong_phase', () => t.room.message(t.p[0].id, { ...good, round: round + 1 }))
  t.room.message(t.p[0].id, good)
  fails('already_submitted', () => t.room.message(t.p[0].id, good))
  t.now = t.room.s.endAt + GRACE_MS + 1
  fails('wrong_phase', () => t.room.message(t.p[1].id, good))
})

test('finishing early ends only your own drawing', () => {
  const t = setup()
  t.play()
  t.room.message(t.p[0].id, { t: 'submit', round: 1, ink: drawing(t.room.s.word) })
  assert.equal(t.room.s.phase, 'drawing')
  t.now = t.room.s.endAt - 1
  t.room.message(t.p[1].id, { t: 'draft', round: 1, ink: drawing(t.room.s.word) })
  t.now = t.room.nextAt(); t.room.tick()
  assert.equal(t.room.s.phase, 'results')
  assert.ok(t.room.s.results.every((r) => r.total > 40))
})

test('totals add up over rounds, exactly once', () => {
  const t = setup()
  const sums = [0, 0]
  for (let i = 0; i < 3; i++) {
    t.play()
    t.p.forEach((p) => t.room.message(p.id, { t: 'submit', round: t.room.s.round, ink: drawing(t.room.s.word, 'medium') }))
    t.room.tick()
    t.p.forEach((p, k) => { sums[k] += t.room.s.results.find((r) => r.id === p.id).total; assert.equal(p.sum, sums[k]) })
  }
})

test('dropping out keeps the last draft, and the secret token brings the player back mid-round', () => {
  const t = setup()
  t.play()
  t.now += 5000
  t.room.message(t.p[1].id, { t: 'draft', round: 1, ink: drawing(t.room.s.word) })
  t.room.drop(t.p[1].id)
  assert.equal(t.last(t.p[0]).players[1].connected, false)
  const back = t.room.join({ token: t.p[1].token, name: 'x' })
  assert.equal(back, t.p[1])
  assert.equal(back.name, 'B')
  assert.ok(t.last(back, 'joined').ink.strokes.length)
  t.room.drop(back.id)
  t.now = t.room.nextAt(); t.room.tick()
  assert.ok(t.room.s.results.find((r) => r.id === back.id).total > 40, 'draft was not scored')
})

test('a wrong token is a new player, tokens are never shown to others, and late guests wait a round', () => {
  const t = setup()
  t.play()
  const c = t.room.join({ name: 'C', token: 'guess' })
  assert.ok(!t.p.includes(c))
  assert.equal(t.last(c).players[2].playing, false)
  fails('wrong_phase', () => t.room.message(c.id, { t: 'submit', round: 1, ink: drawing('car') }))
  assert.ok(!JSON.stringify(t.inbox[c.id].filter((m) => m.t === 'state')).includes('secret'))
})

test('host passes on, the room is full at the limit, and empty rooms close', () => {
  const t = setup(Array.from({ length: MAX_PLAYERS }, (_, i) => `P${i}`))
  fails('room_full', () => t.room.join({ name: 'late' }))
  t.room.leave(t.p[0].id)
  assert.equal(t.room.host(), t.p[1])
  t.p.slice(1).forEach((p) => t.room.drop(p.id))
  assert.equal(t.room.tick(), false)
  t.now += EMPTY_ROOM_MS
  assert.equal(t.room.tick(), true)
})

test('a room survives being saved and loaded in the middle of a round', () => {
  const t = setup()
  t.play()
  t.room.message(t.p[0].id, { t: 'submit', round: 1, ink: drawing(t.room.s.word) })
  const again = new Room(t.deps, JSON.parse(JSON.stringify(t.room.s)), JSON.parse(JSON.stringify(t.room.ink)))
  t.now = again.nextAt(); again.tick()
  assert.equal(again.s.phase, 'results')
  assert.equal(again.s.results[0].id, t.p[0].id)
})

test('bad ink and names are refused', () => {
  const ok = { h: 442, strokes: [{ c: 0, s: 14, p: [1, 2, 3, 4] }] }
  assert.deepEqual(checkInk(ok), ok)
  const bad = [null, {}, { h: 442 }, { h: 1e9, strokes: [] }, ...[{ c: 9 }, { s: 0 }, { p: [1] }, { p: [1, 'x'] }, { p: [1, NaN] }, { p: [1, 1e9] }, { p: Array(12002).fill(1) }].map((x) => ({ h: 442, strokes: [{ ...ok.strokes[0], ...x }] }))]
  for (const b of bad) fails('bad_drawing', () => checkInk(b))
  for (const n of ['', '   ', '\u202e', 5, undefined]) fails('bad_name', () => cleanName(n))
  assert.equal(cleanName(' راشد\u202e '), 'راشد')
})

test('a very busy drawing still fits the message limit and keeps its score', () => {
  const busy = Array.from({ length: 200 }, (_, k) => ({ color: bots.COLORS[k % 5], size: 14, pts: Array.from({ length: 200 }, (_, i) => [(i * 7 + k) % 900, (i * 3 + k * 2) % 440]) }))
  checkInk(online.pack(busy, 442, bots.COLORS))
  const s = bots.plan('car', 'hard', 924, 442, ROUND_MS).map((x) => ({ ...x, size: 14 }))
  const back = online.unpack(online.pack(s, 442, bots.COLORS), bots.COLORS)
  assert.ok(Math.abs(theJudge.score('car', s.map((x) => x.pts)).exact - theJudge.score('car', back.map((x) => x.pts)).exact) < 2)
})

const openRoom = (host = 'A') => { const t = setup([]); t.p = [t.room.join({ name: host, open: true })]; return t }

test('an open room is listed, starts with bots, and one person can play at once', () => {
  const t = openRoom()
  assert.deepEqual(t.room.listing(), { host: 'A', players: 1, bots: 3, playing: false })
  t.play()
  assert.equal(t.room.listing().playing, true)
  t.now += 40000 // bots are done by now
  t.room.message(t.p[0].id, { t: 'draft', round: 1, ink: drawing(t.room.s.word, 'easy') })
  assert.ok(t.inbox[t.p[0].id].some((m) => m.t === 'live' && m.id === 'bot1' && m.score > 40))
  t.room.drop(t.p[0].id)
  assert.equal(t.room.listing(), null)
})

test('private rooms are never listed and have no bots until the host adds them', () => {
  const t = setup(['A', 'B'])
  assert.equal(t.room.listing(), null)
  assert.equal(t.last(t.p[0]).players.length, 2)
  t.room.join({ name: 'C', open: true }) // only the creator decides
  assert.equal(t.room.listing(), null)
  fails('not_host', () => t.room.message(t.p[1].id, { t: 'bots', n: 1, level: 'hard' }))
  for (const m of [{ n: 4, level: 'hard' }, { n: -1, level: 'hard' }, { n: 1.5, level: 'hard' }, { n: 1, level: 'x' }]) fails('bad_message', () => t.room.message(t.p[0].id, { t: 'bots', ...m }))
  t.room.message(t.p[0].id, { t: 'bots', n: 2, level: 'hard' })
  assert.deepEqual(t.last(t.p[1]).players.filter((p) => p.bot).map((p) => p.id), ['bot1', 'bot2'])
})

test('bots hand in complete drawings, so an early scribble loses, and the shown ink earns the shown score', () => {
  const t = openRoom()
  t.play()
  t.now += 5000
  t.room.message(t.p[0].id, { t: 'submit', round: 1, ink: { h: 442, strokes: [{ c: 0, s: 14, p: [100, 100, 300, 300] }] } })
  const { results, word } = t.last(t.p[0])
  assert.equal(results.length, 4)
  assert.equal(results.at(-1).name, 'A')
  for (const r of results) {
    checkInk(r.ink)
    assert.equal(theJudge.score(word, online.unpack(r.ink, bots.COLORS).map((s) => s.pts)).total, r.total)
  }
  assert.equal(t.last(t.p[0]).players.find((p) => p.id === results[0].id).sum, results[0].total)
})

test('an open room starts without waiting for idle guests, and bots make way for people', () => {
  const t = openRoom()
  for (let i = 1; i < 7; i++) t.p.push(t.room.join({ name: `G${i}` }))
  t.room.message(t.p[0].id, { t: 'start' })
  assert.equal(t.room.s.bots.length, 1)
  assert.equal(t.last(t.p[0]).players.length, MAX_PLAYERS)
})

test('a bot keeps its drawing when the room is reloaded, and rooms saved by the previous version still open', () => {
  const t = openRoom()
  t.play()
  const [b] = t.room.s.bots, again = new Room(t.deps, JSON.parse(JSON.stringify(t.room.s)))
  assert.deepEqual(again.botInk(b, 20000), t.room.botInk(b, 20000))
  const { bots: _, level, open, botsAt, ...old } = JSON.parse(JSON.stringify(setup().room.s))
  assert.deepEqual(new Room(t.deps, old).view().players.length, 2)
})

test('rude names are refused in common disguises, decent names that contain the same letters are not', () => {
  for (const n of ['fuck', 'F.U.C.K', 'fuuuck', 'sh1t', 'كـس', 'ك س', 'شَرموطة', 'nigger', 'Mr Dick']) assert.ok(isRude(n), n)
  for (const n of ['راشد', 'كسرى', 'مكسيم', 'زبيدة', 'نيكول', 'Nazir', 'Nigeria', 'Hassan', 'Cassie', 'Sussex', 'عبدالرحمن', 'Ali 2010', '7amad']) assert.ok(!isRude(n), n)
  fails('rude_name', () => openRoom('fuck'))
})

test('only the host sends people away, and they cannot come back from the same address', () => {
  const t = openRoom()
  const guest = t.room.join({ name: 'G', address: '1.2.3.4' }), other = t.room.join({ name: 'O', address: '5.6.7.8' })
  fails('not_host', () => t.room.message(guest.id, { t: 'kick', id: other.id }))
  for (const id of [t.p[0].id, 'bot1', 'nobody']) fails('bad_message', () => t.room.message(t.p[0].id, { t: 'kick', id }))
  t.room.message(t.p[0].id, { t: 'kick', id: guest.id })
  assert.deepEqual(t.last(guest, 'error'), { t: 'error', code: 'kicked', fatal: true })
  assert.ok(!t.room.get(guest.id))
  fails('kicked', () => t.room.join({ name: 'G2', address: '1.2.3.4' }))
  fails('kicked', () => t.room.join({ name: 'G', token: guest.token, address: '1.2.3.4' }))
  t.room.join({ name: 'friend', address: '9.9.9.9' })
  assert.ok(!JSON.stringify(t.last(other)).includes('5.6.7.8'), 'addresses must stay on the server')
})

test('an open room with company starts by itself, and stops doing so once nobody draws', () => {
  const t = openRoom()
  assert.equal(t.room.nextAt(), 0) // a lone host decides alone
  const guest = t.room.join({ name: 'G' })
  assert.equal(t.last(guest).autoAt, t.now + AUTO_START_MS)
  t.now += AUTO_START_MS - 1; t.room.tick(); assert.equal(t.room.s.phase, 'lobby')
  t.now = t.room.nextAt(); t.room.tick(); assert.equal(t.room.s.phase, 'countdown')
  const finish = () => { while (t.room.s.phase !== 'results') { t.now = t.room.nextAt(); t.room.tick() } }
  t.now = t.room.nextAt(); t.room.tick()
  t.room.message(guest.id, { t: 'draft', round: 1, ink: drawing(t.room.s.word) })
  finish()
  assert.equal(t.room.nextAt(), t.now + AUTO_START_MS)
  t.now = t.room.nextAt(); t.room.tick(); finish() // this time nobody draws
  assert.equal(t.room.nextAt(), 0)
  t.room.join({ name: 'new' })
  assert.ok(t.room.nextAt() > 0)
  assert.equal(setup(['A', 'B']).room.nextAt(), 0) // private rooms wait for their host
})
