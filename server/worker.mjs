// Cloudflare entry: serves the game files, runs each room in its own Durable Object and lists the open rooms in one more.
import { DurableObject } from 'cloudflare:workers'
import judge from '../js/judge.js'
import bots from '../js/bots.js'
import model from '../js/model.js'
import { Room, RoomError, MAX_PLAYERS } from './room.mjs'

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ' // no 0/O or 1/I
const MAX_MESSAGE = 120000, MAX_SOCKETS = 24, NEW_ROOMS_PER_MINUTE = 6 // per address
const newCode = () => [...crypto.getRandomValues(new Uint8Array(6))].map((b) => ALPHABET[b % 32]).join('')
const newToken = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('')

// Who is on the other end, as far as the network tells: one IPv6 home owns a whole /64.
const network = (request) => {
  const address = request.headers.get('cf-connecting-ip') || 'local'
  return address.includes(':') ? address.split(':').slice(0, 4).join(':') : address
}
const lobby = (env) => env.LOBBY.get(env.LOBBY.idFromName('open'))

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url), path = pathname.match(/^\/rooms\/(new|[2-9A-HJ-NP-Z]{6})$/)
    if (!path && pathname !== '/lobby') return new Response('Not found', { status: 404 })
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 })
    if (!path) return lobby(env).fetch(request)
    const open = (code, create) => {
      const headers = new Headers(request.headers)
      headers.set('x-room', code)
      headers.set('x-create', create ? '1' : '')
      return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(new Request(request, { headers }))
    }
    if (path[1] !== 'new') return open(path[1], false)
    if (!await lobby(env).mayOpen(network(request))) {
      const [client, server] = Object.values(new WebSocketPair())
      server.accept()
      server.send(JSON.stringify({ t: 'error', code: 'too_many', fatal: true }))
      server.close(4000, 'too_many')
      return new Response(null, { status: 101, webSocket: client })
    }
    for (let i = 0; i < 5; i++) {
      const res = await open(newCode(), true)
      if (res.status !== 409) return res // 409 = code already in use
    }
    return new Response('Try again', { status: 503 })
  },
}

// The live list of open rooms. Rooms report to it; everyone on the start screen listens.
export class KingDrawLobby extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    this.opened = new Map() // address -> times it opened a room; forgetting them on a restart is fine
    ctx.blockConcurrencyWhile(async () => { this.rooms = await ctx.storage.list() }) // code -> listing
  }

  view() {
    const rooms = [...this.rooms].map(([code, r]) => ({ code, ...r })).filter((r) => r.players < MAX_PLAYERS)
    return JSON.stringify({ t: 'rooms', rooms: rooms.sort((a, b) => a.playing - b.playing || b.players - a.players).slice(0, 30) })
  }

  // Counted here because Cloudflare's own rate limiter let 30 rooms in 30 s through when measured.
  mayOpen(key) {
    const now = Date.now(), recent = (this.opened.get(key) || []).filter((t) => t > now - 60000)
    if (recent.length >= NEW_ROOMS_PER_MINUTE) return false
    if (this.opened.size > 5000) this.opened.clear()
    this.opened.set(key, [...recent, now])
    return true
  }

  async report(code, listing) {
    if (JSON.stringify(this.rooms.get(code) || null) === JSON.stringify(listing)) return
    if (listing) this.rooms.set(code, listing)
    else this.rooms.delete(code)
    await (listing ? this.ctx.storage.put(code, listing) : this.ctx.storage.delete(code))
    const text = this.view()
    for (const ws of this.ctx.getWebSockets()) try { ws.send(text) } catch { /* closing */ }
  }

  fetch() {
    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server)
    server.send(this.view())
    return new Response(null, { status: 101, webSocket: client })
  }
  webSocketMessage() { /* listeners have nothing to say */ }
  webSocketClose(ws) { ws.close() }
}

let sharedJudge
export class KingDrawRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get('room')
      if (!saved) return
      this.open(saved, Object.fromEntries([...await ctx.storage.list({ prefix: 'ink:' })].map(([k, v]) => [k.slice(4), v])))
      // A restart can cut sockets without a close event: a host who is gone must not keep the room.
      const here = new Set(ctx.getWebSockets().map((ws) => ws.deserializeAttachment()))
      const gone = this.room.s.players.filter((p) => p.connected && !here.has(p.id))
      for (const p of gone) this.room.drop(p.id)
      if (gone.length) await this.save()
    })
  }

  open(saved, inks) {
    this.room = new Room({
      now: Date.now, random: Math.random, token: newToken, words: Object.keys(bots.OBJECTS),
      judge: sharedJudge ||= judge.createJudge(model),
      send: (id, m) => { for (const ws of this.ctx.getWebSockets()) if (ws.deserializeAttachment() === id) this.post(ws, m) },
    }, saved, inks)
  }

  post(ws, m) { try { ws.send(JSON.stringify(m)) } catch { /* socket already closing: its close event follows */ } }

  async fetch(request) {
    const create = !!request.headers.get('x-create')
    if (create && this.room) return new Response('Code in use', { status: 409 })
    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server, [network(request)])
    // Browsers cannot read HTTP errors on a WebSocket, so refusals are sent as messages.
    if (!create && !this.room) {
      this.refuse(server, 'not_found')
      this.tellLobby(new URL(request.url).pathname.slice(-6), null) // in case the list still shows it
    }
    else if (this.ctx.getWebSockets().length > MAX_SOCKETS) this.refuse(server, 'room_full')
    else if (create) {
      this.open()
      this.room.s.code = request.headers.get('x-room')
      this.room.s.emptyAt = Date.now() + 60000 // removed if the creator never finishes joining
      await this.save()
    }
    return new Response(null, { status: 101, webSocket: client })
  }

  refuse(ws, code) { this.post(ws, { t: 'error', code, fatal: true }); ws.close(4000, code) }

  async webSocketMessage(ws, raw) {
    if (!this.room) return this.refuse(ws, 'not_found')
    let id = ws.deserializeAttachment()
    try {
      if (typeof raw !== 'string' || raw.length > MAX_MESSAGE) throw new RoomError('bad_message')
      let m
      try { m = JSON.parse(raw) } catch { throw new RoomError('bad_message') }
      if (id) this.room.message(id, m)
      else {
        if (!m || m.t !== 'join') throw new RoomError('bad_message')
        const known = this.room.s.players.find((p) => p.token === m.token)
        if (known) for (const old of this.ctx.getWebSockets()) if (old.deserializeAttachment() === known.id) { old.serializeAttachment(null); old.close(4001, 'replaced') }
        // The id must be on the socket before join() sends the welcome.
        const send = this.room.deps.send
        this.room.deps.send = (to, msg) => { if (msg.t === 'joined') ws.serializeAttachment(id = to); send(to, msg) }
        try { this.room.join({ ...m, address: this.ctx.getTags(ws)[0] }) } finally { this.room.deps.send = send }
      }
      if (m.t === 'ping') return
      if (m.t === 'leave') { ws.serializeAttachment(null); ws.close(1000, 'left') }
      if (m.t === 'kick') for (const other of this.ctx.getWebSockets()) if (other.deserializeAttachment() === m.id) { other.serializeAttachment(null); other.close(4000, 'kicked') }
      if (m.t === 'draft' || m.t === 'submit') { const ink = this.room.ink[id]; if (ink) await this.ctx.storage.put('ink:' + id, ink) }
      await this.save()
    } catch (e) {
      if (!(e instanceof RoomError)) throw e
      if (id) this.post(ws, { t: 'error', code: e.message })
      else this.refuse(ws, e.message)
    }
  }

  async webSocketClose(ws) {
    const id = ws.deserializeAttachment()
    if (!id || !this.room) return
    ws.serializeAttachment(null)
    this.room.drop(id)
    await this.save()
  }
  webSocketError(ws) { return this.webSocketClose(ws) }

  async alarm() {
    if (!this.room) return
    if (this.room.tick()) {
      for (const ws of this.ctx.getWebSockets()) ws.close(4000, 'closed')
      this.room = null
      return this.ctx.storage.deleteAll()
    }
    this.alarmAt = 0
    await this.save()
  }

  // The game never waits for the list, and a failed report must not break a round.
  tellLobby(code, listing) { this.ctx.waitUntil(lobby(this.env).report(code, listing).catch((e) => console.error('lobby', e))) }

  async save() {
    await this.ctx.storage.put('room', this.room.s)
    // A round can also begin by itself, so the old drawings are cleared here and not on a message.
    if (this.room.s.phase === 'countdown' && this.cleared !== this.room.s.round) {
      this.cleared = this.room.s.round
      await this.ctx.storage.delete([...await this.ctx.storage.list({ prefix: 'ink:' })].map(([k]) => k).slice(0, 128))
    }
    const listing = this.room.listing(), text = JSON.stringify(listing)
    if (this.room.s.open && text !== this.listed) { this.listed = text; this.tellLobby(this.room.s.code, listing) }
    const at = this.room.nextAt()
    if (at === this.alarmAt) return
    this.alarmAt = at
    await (at ? this.ctx.storage.setAlarm(at) : this.ctx.storage.deleteAlarm())
  }
}
