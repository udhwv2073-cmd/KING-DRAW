// One private competition: rules, clock and scores. No network or platform code, so tests can drive it directly.
// The server owns the word, the clock and every score; clients only send ink.

import bots from '../js/bots.js'
import online from '../js/online.js'

export const ROUND_MS = 60000
export const COUNTDOWN_MS = 3500
export const GRACE_MS = 1500 // final drawings may still be in flight when the clock stops
export const EMPTY_ROOM_MS = 10 * 60000
export const MAX_PLAYERS = 8
export const AUTO_START_MS = 25000 // an open room with two or more people does not wait longer for its host
export const MAX_BOTS = 3 // an open room starts with all of them, so its host can play at once
const LEVELS = ['easy', 'medium', 'hard'], BOT_H = 442, BOT_SCORE_GAP_MS = 3000
const DRAFT_GAP_MS = 900
const MAX_POINTS = 6000, MAX_STROKES = 1500

export class RoomError extends Error {}

// Returns clean ink or throws. ink = { h, strokes: [{ c: palette index, s: brush size, p: [x0, y0, x1, y1, ...] }] }
export function checkInk(ink) {
  const bad = () => { throw new RoomError('bad_drawing') }
  const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi
  if (!ink || !int(ink.h, 200, 2000) || !Array.isArray(ink.strokes) || ink.strokes.length > MAX_STROKES) bad()
  let points = 0
  const strokes = ink.strokes.map((k) => {
    if (!k || !int(k.c, 0, 4) || !int(k.s, 1, 60) || !Array.isArray(k.p) || k.p.length < 2 || k.p.length % 2) bad()
    points += k.p.length / 2
    if (points > MAX_POINTS || !k.p.every((v) => int(v, -200, 2200))) bad()
    return { c: k.c, s: k.s, p: k.p }
  })
  return { h: ink.h, strokes }
}

// Rude names, in the spelling simplify() produces. PARTS match anywhere, WORDS only as a whole word:
// they also occur inside decent names and words.
// shortcut: a short list that creative spelling still gets past, use a moderation service if reports come in.
const PARTS = /fuck|fuk|bitch|cunt|pusy|whore|slut|porn|ashole|hitler|شرموط|قحب|منيوك|متناك|كسمك|كساختك|طيز|داعش/
const WORDS = new Set('nazi dick cock shit sex rape anal كس كسي كسك زب زبي زبك نيك انيك نيكني عرص لوطي سكس خرا'.split(' '))
const LOOKS = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's' }
const simplify = (s) => s.normalize('NFKC').toLowerCase().replace(/[\u064b-\u065f\u0670ـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي')
  .replace(/[013457@$]/g, (c) => LOOKS[c])
export function isRude(name) {
  const plain = simplify(name), short = plain.replace(/(.)\1+/gu, '$1'), joined = short.replace(/[^\p{L}]/gu, '')
  return PARTS.test(joined) || /nig{2,}(er|a)/.test(plain) || [joined, ...short.split(/[^\p{L}]+/u)].some((w) => WORDS.has(w))
}

export const cleanName = (name) => {
  const s = typeof name === 'string' ? name.replace(/[\p{Cc}\p{Cf}]/gu, '').trim() : ''
  if (!s) throw new RoomError('bad_name')
  if (isRude(s)) throw new RoomError('rude_name')
  return [...s].slice(0, 14).join('')
}

const lines = (ink) => ink.strokes.map(({ p }) => Array.from({ length: p.length / 2 }, (_, i) => [p[2 * i], p[2 * i + 1]]))

// Repeatable random numbers: a bot's drawing is rebuilt from its seed instead of being stored.
const seeded = (a) => () => {
  a = (a + 0x6d2b79f5) | 0
  let t = Math.imul(a ^ (a >>> 15), 1 | a)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

export class Room {
  // deps: now(), token(), random(), judge.score(word, lines), words[], send(playerId, message)
  constructor(deps, saved, inks) {
    this.deps = deps
    // open: listed for everyone; undefined until the creator joins.
    // autoAt: when an open room starts by itself (0 = it does not). asleep: nobody drew last round, so stop doing that.
    // banned: network addresses of people the host sent away; deleted together with the room.
    this.s = { open: undefined, bots: [], level: 'medium', botsAt: 0, autoAt: 0, asleep: false, banned: [], ...(saved || { code: '', phase: 'lobby', round: 0, word: null, bag: [], startAt: 0, endAt: 0, emptyAt: 0, players: [], results: null }) }
    this.plans = {} // bot id -> planned strokes of the current round
    this.ink = inks || {} // player id -> latest ink of the current round
  }

  get(id) { return this.s.players.find((p) => p.id === id) }
  // The first connected player runs the room; it passes on when they drop out.
  host() { return this.s.players.find((p) => p.connected) }

  join({ name, token, open, address }) {
    const old = typeof token === 'string' && this.s.players.find((p) => p.token === token)
    if (old) {
      old.connected = true
      this.s.emptyAt = 0
      return this.welcome(old)
    }
    if (address && this.s.banned.includes(address)) throw new RoomError('kicked')
    name = cleanName(name)
    this.s.asleep = false
    if (this.s.players.length >= MAX_PLAYERS && this.idle()) this.s.players = this.s.players.filter((p) => p.connected)
    if (this.s.players.length >= MAX_PLAYERS) throw new RoomError('room_full')
    if (this.s.open === undefined) {
      this.s.open = open === true
      if (this.s.open) this.setBots(MAX_BOTS)
    }
    const p = { id: this.deps.token().slice(0, 8), token: this.deps.token(), address, name, connected: true, ready: false, playing: false, submitted: false, score: 0, sum: 0, wins: 0, draftAt: 0 }
    this.s.players.push(p)
    this.s.emptyAt = 0
    return this.welcome(p)
  }

  welcome(p) {
    this.deps.send(p.id, { t: 'joined', code: this.s.code, you: p.id, token: p.token, ink: this.drawing(p) ? this.ink[p.id] || null : null })
    this.broadcast()
    return p
  }

  setBots(n) {
    this.s.bots = Array.from({ length: n }, (_, i) => this.s.bots[i] || { id: `bot${i + 1}`, name: `Bot ${i + 1}`, seed: 0, playing: false, score: 0, sum: 0, wins: 0 })
  }

  // What a bot has on paper `t` ms into the round.
  botInk(b, t) {
    const strokes = this.plans[b.id] ||= bots.plan(this.s.word, this.s.level, 924, BOT_H, ROUND_MS, seeded(b.seed))
    return online.pack(bots.drawnBy(strokes, t).map((k) => ({ ...k, size: 14 })), BOT_H, bots.COLORS)
  }

  // What strangers see in the list of open rooms; null = not listed.
  listing() {
    const { s } = this, host = this.host()
    return s.open && host ? { host: host.name, players: s.players.filter((p) => p.connected).length, bots: s.bots.length, playing: !this.idle() } : null
  }

  idle() { return this.s.phase === 'lobby' || this.s.phase === 'results' }
  drawing(p) { return this.s.phase === 'drawing' && p.playing }

  drop(id) {
    const p = this.get(id)
    if (!p) return
    p.connected = false
    p.ready = false
    this.afterExit()
  }

  leave(id) {
    this.s.players = this.s.players.filter((p) => p.id !== id)
    this.afterExit()
  }

  afterExit() {
    if (!this.host()) this.s.emptyAt = this.deps.now() + EMPTY_ROOM_MS
    if (!this.finishIfDone()) this.broadcast()
  }

  message(id, m) {
    const p = this.get(id)
    if (!p || !m || typeof m !== 'object') throw new RoomError('bad_message')
    if (m.t === 'ping') return this.deps.send(id, { t: 'pong', c: Number(m.c) || 0, s: this.deps.now() })
    if (m.t === 'leave') return this.leave(id)
    if (m.t === 'ready') {
      if (!this.idle()) throw new RoomError('wrong_phase')
      p.ready = !!m.ready
      this.s.asleep = false
      return this.broadcast()
    }
    if (m.t === 'start') return this.start(p)
    if (m.t === 'kick') {
      if (p !== this.host()) throw new RoomError('not_host')
      const q = this.get(m.id)
      if (!q || q === p) throw new RoomError('bad_message')
      if (q.address) this.s.banned = [...this.s.banned, q.address].slice(-50)
      this.deps.send(q.id, { t: 'error', code: 'kicked', fatal: true })
      return this.leave(q.id)
    }
    if (m.t === 'bots') {
      if (!this.idle()) throw new RoomError('wrong_phase')
      if (p !== this.host()) throw new RoomError('not_host')
      if (!Number.isInteger(m.n) || m.n < 0 || m.n > MAX_BOTS || !LEVELS.includes(m.level)) throw new RoomError('bad_message')
      this.setBots(m.n)
      this.s.level = m.level
      this.s.asleep = false
      return this.broadcast()
    }
    if (m.t === 'draft' || m.t === 'submit') return this.receive(p, m)
    throw new RoomError('bad_message')
  }

  start(p) {
    if (!this.idle()) throw new RoomError('wrong_phase')
    if (p !== this.host()) throw new RoomError('not_host')
    const here = this.s.players.filter((q) => q.connected)
    if (here.length + this.s.bots.length < 2) throw new RoomError('need_players')
    // One idle stranger must not hold up an open room.
    if (!this.s.open && here.some((q) => q !== p && !q.ready)) throw new RoomError('not_ready')
    this.begin()
  }

  begin() {
    const { s } = this, here = s.players.filter((q) => q.connected)
    if (!s.bag.length) s.bag = this.deps.words.map((w) => [this.deps.random(), w]).sort((a, b) => a[0] - b[0]).map((x) => x[1])
    s.word = s.bag.pop()
    s.round++
    s.phase = 'countdown'
    s.startAt = this.deps.now() + COUNTDOWN_MS
    s.endAt = s.startAt + ROUND_MS
    s.results = null
    this.ink = {}
    this.plans = {}
    s.bots = s.bots.slice(0, MAX_PLAYERS - here.length) // people come first
    for (const b of s.bots) Object.assign(b, { playing: true, score: 0, seed: Math.floor(this.deps.random() * 4294967296) })
    for (const q of s.players) Object.assign(q, { playing: q.connected, submitted: false, score: 0, draftAt: 0 })
    this.broadcast()
  }

  receive(p, m) {
    const now = this.deps.now()
    if (m.round !== this.s.round || !this.drawing(p) || now > this.s.endAt + GRACE_MS) throw new RoomError('wrong_phase')
    if (p.submitted) throw new RoomError('already_submitted')
    if (m.t === 'draft' && (now > this.s.endAt || now - p.draftAt < DRAFT_GAP_MS)) return // late or too frequent: ignore
    this.ink[p.id] = checkInk(m.ink)
    p.draftAt = now
    p.submitted = m.t === 'submit'
    p.score = this.deps.judge.score(this.s.word, lines(this.ink[p.id])).total
    if (!p.submitted) {
      this.toAll({ t: 'live', id: p.id, score: p.score })
      this.scoreBots(now)
    } else if (!this.finishIfDone()) this.broadcast()
  }

  // Bots have no messages of their own, so their live scores ride on the players' drafts.
  scoreBots(now) {
    if (now - this.s.botsAt < BOT_SCORE_GAP_MS) return
    this.s.botsAt = now
    for (const b of this.s.bots.filter((q) => q.playing)) {
      b.score = this.deps.judge.score(this.s.word, lines(this.botInk(b, now - this.s.startAt))).total
      this.toAll({ t: 'live', id: b.id, score: b.score })
    }
  }

  finishIfDone() {
    if (this.s.phase !== 'drawing') return false
    const racing = this.s.players.filter((p) => p.playing)
    // Someone who dropped out may still return before the clock stops, so only submissions end a round early.
    if (racing.length && !racing.every((p) => p.submitted)) return false
    this.finish()
    return true
  }

  finish() {
    const { s } = this, people = s.players.filter((p) => p.playing)
    // Bots always hand in their complete drawing, or handing in a scribble early would beat them.
    s.asleep = !people.some((p) => this.ink[p.id] && this.ink[p.id].strokes.length)
    const racing = people.length ? [...people, ...s.bots.filter((b) => b.playing)] : []
    const results = racing.map((p) => {
      const ink = p.seed === undefined ? this.ink[p.id] || { h: 442, strokes: [] } : this.botInk(p, ROUND_MS)
      const r = this.deps.judge.score(s.word, lines(ink))
      return { id: p.id, name: p.name, total: r.total, exact: r.exact, parts: r.parts, ink }
    }).sort((a, b) => b.exact - a.exact)
    results.forEach((r, i) => {
      r.rank = i && r.exact === results[i - 1].exact ? results[i - 1].rank : i + 1
      const p = racing.find((q) => q.id === r.id)
      p.score = r.total
      p.sum += r.total
      if (r.rank === 1 && r.total > 0) p.wins++
    })
    for (const p of s.players) Object.assign(p, { playing: false, ready: false })
    for (const b of s.bots) b.playing = false
    s.results = results
    s.phase = results.length ? 'results' : 'lobby'
    this.broadcast()
  }

  // When the platform should call tick() next (0 = no timer).
  nextAt() {
    const { phase, startAt, endAt, emptyAt, autoAt } = this.s
    if (phase === 'countdown') return startAt
    if (phase === 'drawing') return endAt + GRACE_MS
    return emptyAt || autoAt
  }

  // Returns true when the room is over and can be deleted.
  tick() {
    const now = this.deps.now(), { s } = this
    if (s.phase === 'countdown' && now >= s.startAt) { s.phase = 'drawing'; this.broadcast() }
    if (s.phase === 'drawing' && now >= s.endAt + GRACE_MS) this.finish()
    if (this.idle() && s.autoAt && now >= s.autoAt) this.begin()
    return this.idle() && !this.host() && s.emptyAt > 0 && now >= s.emptyAt
  }

  view() {
    const { s } = this, host = this.host()
    return {
      t: 'state', now: this.deps.now(), code: s.code, open: !!s.open, level: s.level, phase: s.phase, round: s.round, startAt: s.startAt, endAt: s.endAt, autoAt: s.autoAt,
      word: s.phase === 'drawing' || s.phase === 'results' ? s.word : null, // no early look during the countdown
      players: [
        ...s.players.map(({ id, name, connected, ready, playing, submitted, score, sum, wins }) => ({ id, name, connected, ready, playing, submitted, score, sum, wins, host: !!host && host.id === id })),
        ...s.bots.map(({ id, name, playing, score, sum, wins }) => ({ id, name, connected: true, ready: true, playing, submitted: false, score, sum, wins, host: false, bot: true })),
      ],
      results: s.phase === 'results' ? s.results : null,
    }
  }

  toAll(m) { for (const p of this.s.players) if (p.connected) this.deps.send(p.id, m) }
  broadcast() {
    const { s } = this, wanted = s.open && this.idle() && !s.asleep && s.players.filter((p) => p.connected).length > 1
    s.autoAt = wanted ? s.autoAt || this.deps.now() + AUTO_START_MS : 0
    this.toAll(this.view())
  }
}
