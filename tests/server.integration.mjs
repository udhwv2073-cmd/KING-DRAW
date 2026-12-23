// Talks to a running server over real WebSockets, one full 60 s round included.
// Terminal 1: npm run dev -- --port 8799     Terminal 2: node tests/server.integration.mjs http://127.0.0.1:8799
import assert from 'node:assert/strict'
import bots from '../js/bots.js'
import online from '../js/online.js'

const base = (process.argv[2] || 'http://127.0.0.1:8799').replace(/^http/, 'ws')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (what, f, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(20)) { const v = f(); if (v) return v } throw new Error('timeout: ' + what) }

function client(code, join) {
  const c = { got: [], closed: null }
  c.ws = new WebSocket(`${base}/rooms/${code}`)
  c.ws.onopen = () => c.send({ t: 'join', ...join })
  c.ws.onmessage = (e) => { const m = JSON.parse(e.data); c.got.push({ ...m, at: performance.now() }) }
  c.ws.onclose = (e) => { c.closed = e.code }
  c.send = (m) => c.ws.send(typeof m === 'string' ? m : JSON.stringify(m))
  c.last = (t) => c.got.filter((m) => m.t === t).at(-1)
  c.state = (f) => until('state', () => { const s = c.last('state'); return s && f(s) && s })
  c.error = async (e) => { await until(e, () => c.got.some((m) => m.t === 'error' && m.code === e)); c.got = c.got.filter((m) => m.t !== 'error') }
  return c
}
const drawing = (word, level) => online.pack(bots.plan(word, level, 924, 442, 60000).map((s) => ({ ...s, size: 14 })), 442, bots.COLORS)
const ok = (s) => console.log('ok  ' + s)

const a = client('new', { name: 'A' })
const { code } = await until('room', () => a.last('joined'), 30000)
assert.match(code, /^[2-9A-HJ-NP-Z]{6}$/)
const lost = client('ZZZZZZ', { name: 'X' })
await lost.error('not_found'); await until('close', () => lost.closed === 4000)
ok('unknown code is refused')

let b = client(code, { name: 'B' })
await b.state((s) => s.players.length === 2)
const { token, you } = b.last('joined')
b.send('not json'); await b.error('bad_message')
b.send({ t: 'start' }); await b.error('not_host')
b.send({ t: 'ready', ready: true })
await a.state((s) => s.players[1].ready)
a.send({ t: 'start' })
const [sa, sb] = await Promise.all([a, b].map((c) => c.state((s) => s.phase === 'drawing')))
assert.ok(sa.word === sb.word && sa.endAt === sb.endAt && sa.endAt - sa.startAt === 60000)
ok(`same word and clock; the start reached both players ${Math.abs(sa.at - sb.at).toFixed(1)} ms apart`)

b.send({ t: 'draft', round: 1, ink: drawing(sa.word, 'easy') })
await until('live score', () => a.last('live') && a.last('live').id === you)
b.ws.close()
await a.state((s) => !s.players[1].connected)
b = client(code, { token })
const again = await until('rejoin', () => b.last('joined'))
assert.ok(again.you === you && again.ink.strokes.length)
ok('live score arrives; drop-out is shown; reconnect restores the player and drawing')

const sent = performance.now()
a.send({ t: 'submit', round: 1, total: 100, ink: drawing(sa.word, 'hard') })
await a.state((s) => s.players[0].submitted)
console.log(`    scoring round trip ${(performance.now() - sent).toFixed(0)} ms`)
a.send({ t: 'submit', round: 1, ink: drawing(sa.word, 'hard') }); await a.error('already_submitted')
ok('second submission refused')

// B never submits: the server must end the round itself.
const end = await until('results', () => { const s = b.last('state'); return s.phase === 'results' && s }, 70000)
const late = end.now - sa.endAt
assert.ok(late >= 1500 && late < 4000, `server ended the round ${late} ms after the clock`)
assert.deepEqual(end.results, a.last('state').results)
assert.equal(end.results.length, 2)
ok(`server closed the round ${late} ms after the clock (1500 ms is the delivery allowance); both see ${end.results.map((r) => `${r.name} ${r.total}`).join(', ')}`)
a.send({ t: 'leave' }); await b.state((s) => s.players.length === 1 && s.players[0].host)
ok('leaving passes the host role on')
b.ws.close()
process.exit(0)
