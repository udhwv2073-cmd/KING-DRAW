// Player progress: kept on this device and, when the game runs inside KING GAME, in the player's account (King SDK).
(function (root) {
  'use strict'
  const KEY = 'kingDrawProgress', KEEP = 30
  const read = (key) => { try { return localStorage.getItem(key) } catch { return null } }
  const write = (key, value) => { try { localStorage.setItem(key, value) } catch { /* storage blocked: lasts for this visit */ } }

  const count = (v) => (Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0)
  // Anything read back is untrusted: old versions, edits, other devices.
  function clean(raw) {
    const d = raw && typeof raw === 'object' ? raw : {}
    const history = (Array.isArray(d.history) ? d.history : [])
      .filter((h) => h && typeof h.id === 'string' && typeof h.word === 'string' && Number.isFinite(h.score) && Number.isFinite(h.at))
      .slice(0, KEEP)
    return { points: count(d.points), rounds: count(d.rounds), wins: count(d.wins), history }
  }

  function add(data, round) {
    if (data.history.some((h) => h.id === round.id)) return data // the same round is never counted twice
    return {
      points: data.points + round.score, rounds: data.rounds + 1, wins: data.wins + (round.rank === 1 && round.score > 0 ? 1 : 0),
      history: [round, ...data.history].slice(0, KEEP),
    }
  }

  function merge(base, other) {
    // Rounds older than a full history may already be in base's totals.
    const oldest = base.history.length >= KEEP ? base.history[base.history.length - 1].at : 0
    return other.history.filter((h) => h.at > oldest).reverse().reduce(add, base)
  }

  function createProgress(onChange, onPrefs) {
    let data, prefs = null
    try { data = clean(JSON.parse(read(KEY))) } catch { data = clean(null) }
    const embedded = root.parent && root.parent !== root
    const tell = (m) => { if (embedded) root.parent.postMessage({ channel: 'king', ...m }, '*') }
    let synced = false // never overwrite the account copy before it has been read
    const upload = () => { if (synced) tell({ type: 'save', id: 'progress', payload: { ...data, prefs } }) }
    const keep = () => { write(KEY, JSON.stringify(data)); upload(); onChange() }

    if (embedded) {
      root.addEventListener('message', (e) => {
        const m = e.data
        if (e.source !== root.parent || !m || m.channel !== 'king') return
        if (m.type === 'hello') tell({ type: 'load', id: 'progress' })
        if (m.type === 'load:ok' && m.id === 'progress' && !synced) {
          const raw = m.payload && m.payload.data ? m.payload.data : m.payload, saved = clean(raw)
          if (!prefs && raw && raw.prefs) onPrefs(prefs = raw.prefs)
          synced = true
          // Both copies may hold the same rounds, so take the longer record and add the rounds it lacks.
          const [base, other] = saved.rounds >= data.rounds ? [saved, data] : [data, saved]
          data = merge(base, other)
          keep()
        }
      })
      tell({ type: 'ready' })
    }

    return {
      get: () => ({ ...data, average: data.rounds ? Math.round(data.points / data.rounds) : 0 }),
      record(round) {
        const next = add(data, round)
        if (next === data) return
        data = next
        keep()
      },
      setPrefs(next) { prefs = next; upload() },
    }
  }

  const api = { createProgress, clean, add, merge, read, write }
  if (typeof module !== 'undefined') module.exports = api
  else root.KingProgress = api
})(typeof window === 'undefined' ? globalThis : window)
