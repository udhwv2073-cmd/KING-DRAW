// The list of open rooms on a running server: node tests/lobby.integration.mjs http://127.0.0.1:8799 (opens several rooms, so once a minute)
import assert from 'node:assert/strict'

const base = (process.argv[2] || 'http://127.0.0.1:8799').replace(/^http/, 'ws')
const until = async (what, f, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) { const v = f(); if (v) return v } throw new Error('timeout: ' + what) }
function socket(path, join) {
  const c = { got: [] }
  c.ws = new WebSocket(base + path)
  c.ws.onopen = () => join && c.send({ t: 'join', ...join })
  c.ws.onmessage = (e) => c.got.push(JSON.parse(e.data))
  c.send = (m) => c.ws.send(JSON.stringify(m))
  c.last = (t) => c.got.filter((m) => m.t === t).at(-1)
  return c
}
const ok = (s) => console.log('ok  ' + s)

const list = socket('/lobby')
await until('first list', () => list.last('rooms'))
const entry = (code) => list.last('rooms').rooms.find((r) => r.code === code)

const host = socket('/rooms/new', { name: 'Host', open: true })
const { code } = await until('room', () => host.last('joined'))
await until('listed', () => entry(code))
assert.deepEqual(entry(code), { code, host: 'Host', players: 1, bots: 3, playing: false })
ok('an open room appears in the list with its bots')

const hidden = socket('/rooms/new', { name: 'Hidden' })
const secret = await until('private room', () => hidden.last('joined'))
const guest = socket(`/rooms/${code}`, { name: 'Guest' })
await until('two players listed', () => entry(code).players === 2)
assert.ok(!entry(secret.code))
ok('a guest joins from the list; a private room stays out of it')

const rude = socket('/rooms/new', { name: 'fuck', open: true })
await until('name refused', () => rude.last('error')?.code === 'rude_name')
const pest = socket(`/rooms/${code}`, { name: 'Pest' })
const { you } = await until('pest in', () => pest.last('joined'))
host.send({ t: 'kick', id: you })
await until('pest out', () => pest.last('error')?.code === 'kicked' && pest.ws.readyState === 3 && entry(code).players === 2)
const again = socket(`/rooms/${code}`, { name: 'Other' })
await until('pest stays out', () => again.last('error')?.code === 'kicked')
ok('rude names are refused; someone sent away is disconnected and cannot return')

host.send({ t: 'start' })
await until('playing', () => entry(code).playing)
const drawing = await until('drawing', () => guest.last('state').phase === 'drawing' && guest.last('state'))
for (const c of [host, guest]) c.send({ t: 'submit', round: 1, ink: { h: 442, strokes: [{ c: 0, s: 14, p: [100, 100, 300, 300] }] } })
const end = await until('results', () => guest.last('state').phase === 'results' && guest.last('state'))
assert.ok(end.results.length === 5 && end.results[0].id.startsWith('bot') && drawing.word)
ok(`bots race with the guests: ${end.results.map((r) => `${r.name} ${r.total}`).join(', ')}`)

host.ws.close()
await until('host passes on', () => entry(code).host === 'Guest')
guest.send({ t: 'leave' })
await until('unlisted', () => !entry(code))
ok('the room changes host, then leaves the list when it is empty')

const many = []
for (let i = 0; i < 6; i++) { many.push(socket('/rooms/new', { name: 'Many' })); await until('answer', () => many[i].got.length) }
assert.ok(many.some((c) => c.last('error')?.code === 'too_many'))
ok('one address cannot flood the list with rooms')
process.exit(0)
