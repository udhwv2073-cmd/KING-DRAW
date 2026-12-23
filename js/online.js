// Connection to a private room: joins, keeps the clock in step with the server and reconnects after drop-outs.
(function (root) {
  'use strict'
  const RETRY = [500, 1000, 2000, 4000, 8000, 8000, 8000] // about half a minute, then ask the player
  const MAX_POINTS = 6000, MAX_STROKES = 1500

  // Visible strokes -> compact message. Spacing grows until a very busy drawing fits the server's limit.
  function pack(ink, h, colors) {
    ink = ink.slice(-MAX_STROKES)
    for (let gap = 3; ; gap *= 1.5) {
      const strokes = ink.map(({ color, size, pts }) => {
        const p = []
        let last = null
        pts.forEach((q, i) => {
          if (last && i < pts.length - 1 && Math.hypot(q[0] - last[0], q[1] - last[1]) < gap) return
          p.push(Math.round(q[0]), Math.round(q[1]))
          last = q
        })
        return { c: colors.indexOf(color), s: size, p }
      })
      if (strokes.reduce((n, k) => n + k.p.length / 2, 0) <= MAX_POINTS) return { h, strokes }
    }
  }
  const unpack = (ink, colors) => ink.strokes.map((k) => ({
    color: colors[k.c], size: k.s, pts: Array.from({ length: k.p.length / 2 }, (_, i) => [k.p[2 * i], k.p[2 * i + 1]]),
  }))

  // on: joined(m), state(m), live(m), refused(code), status('connecting' | 'open' | 'retrying' | 'lost')
  function connect({ server, code, token, name, on }) {
    let ws = null, tries = 0, closed = false, offset = 0, best = Infinity, pinger = 0, timer = 0

    const send = (m) => { if (ws && ws.readyState === 1) { ws.send(JSON.stringify(m)); return true } return false }
    const ping = () => send({ t: 'ping', c: Math.round(performance.now()) })

    function open() {
      on.status(tries ? 'retrying' : 'connecting')
      const sock = new WebSocket(`${server.replace(/^http/, 'ws')}/rooms/${code || 'new'}`)
      ws = sock
      const slow = setTimeout(() => sock.close(), 10000)
      sock.onopen = () => send({ t: 'join', name, token })
      sock.onmessage = (e) => {
        if (sock !== ws) return
        const m = JSON.parse(e.data)
        if (m.t === 'joined') {
          clearTimeout(slow)
          code = m.code
          token = m.token
          tries = 0
          best = Infinity // the network may have changed: measure again
          clearInterval(pinger)
          ;[0, 300, 600].forEach((ms) => setTimeout(ping, ms))
          pinger = setInterval(ping, 20000)
          on.status('open')
          on.joined(m)
        } else if (m.t === 'pong') {
          const now = performance.now(), trip = now - m.c
          if (trip < best) { best = trip; offset = m.s - (now - trip / 2) }
        } else if (m.t === 'state') {
          if (best === Infinity) offset = m.now - performance.now()
          on.state(m)
        } else if (m.t === 'live') on.live(m)
        else if (m.t === 'error') {
          if (m.fatal) stop()
          on.refused(m.code, !!m.fatal)
        }
      }
      sock.onclose = (e) => {
        clearTimeout(slow)
        clearInterval(pinger)
        if (closed || sock !== ws) return
        if (e.code === 4001) { stop(); return on.refused('replaced', true) }
        if (tries >= RETRY.length || (!token && tries >= 1)) { stop(); return on.status('lost') }
        on.status('retrying')
        timer = setTimeout(open, RETRY[tries++])
      }
    }
    function stop() { closed = true; clearTimeout(timer); clearInterval(pinger); if (ws) ws.close() }

    open()
    return {
      send,
      now: () => performance.now() + offset, // server time
      leave() { send({ t: 'leave' }); stop() },
    }
  }

  const api = { connect, pack, unpack }
  if (typeof module !== 'undefined') module.exports = api
  else root.KingOnline = api
})(typeof window === 'undefined' ? globalThis : window)
