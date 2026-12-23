// Cloudflare entry: serves the game files and runs each private room in its own Durable Object.
import { DurableObject } from 'cloudflare:workers'
import judge from '../js/judge.js'
import bots from '../js/bots.js'
import model from '../js/model.js'
import { Room, RoomError } from './room.mjs'

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ' // no 0/O or 1/I
const MAX_MESSAGE = 120000, MAX_SOCKETS = 24
const newCode = () => [...crypto.getRandomValues(new Uint8Array(6))].map((b) => ALPHABET[b % 32]).join('')
const newToken = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('')

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname.match(/^\/rooms\/(new|[2-9A-HJ-NP-Z]{6})$/)
    if (!path) return new Response('Not found', { status: 404 })
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 })
    const open = (code, create) => {
      const headers = new Headers(request.headers)
      headers.set('x-room', code)
      headers.set('x-create', create ? '1' : '')
      return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(new Request(request, { headers }))
    }
    if (path[1] !== 'new') return open(path[1], false)
    for (let i = 0; i < 5; i++) {
      const res = await open(newCode(), true)
      if (res.status !== 409) return res // 409 = code already in use
    }
    return new Response('Try again', { status: 503 })
  },
}

let sharedJudge
export class KingDrawRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get('room')
      if (saved) this.open(saved, Object.fromEntries([...await ctx.storage.list({ prefix: 'ink:' })].map(([k, v]) => [k.slice(4), v])))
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
    this.ctx.acceptWebSocket(server)
    // Browsers cannot read HTTP errors on a WebSocket, so refusals are sent as messages.
    if (!create && !this.room) this.refuse(server, 'not_found')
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
        try { this.room.join(m) } finally { this.room.deps.send = send }
      }
      if (m.t === 'ping') return
      if (m.t === 'leave') { ws.serializeAttachment(null); ws.close(1000, 'left') }
      if (m.t === 'draft' || m.t === 'submit') { const ink = this.room.ink[id]; if (ink) await this.ctx.storage.put('ink:' + id, ink) }
      if (m.t === 'start') await this.ctx.storage.delete([...await this.ctx.storage.list({ prefix: 'ink:' })].map(([k]) => k).slice(0, 128))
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

  async save() {
    await this.ctx.storage.put('room', this.room.s)
    const at = this.room.nextAt()
    if (at === this.alarmAt) return
    this.alarmAt = at
    await (at ? this.ctx.storage.setAlarm(at) : this.ctx.storage.deleteAlarm())
  }
}
