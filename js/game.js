'use strict'
{
  const $ = (id) => document.getElementById(id)
  const { OBJECTS, COLORS, plan, drawnBy, resample } = window.KingBots
  const { createJudge, visibleInk, inkLines } = window.KingJudge
  const { createProgress, read, write } = window.KingProgress
  const { connect, watchRooms, pack, unpack } = window.KingOnline
  const { play, mute } = window.KingSound
  const judge = createJudge(window.KING_MODEL)

  const king = window.KingGame // King SDK; missing when the platform cannot be reached
  // The single-file build carries its images inside the page.
  const asset = (name) => (window.KING_ASSETS && window.KING_ASSETS[name]) || `assets/${name}.webp`

  const ROUND_MS = 60000, COUNTDOWN_MS = 3000
  const ROUNDS = 5, BONUS = { easy: 1, medium: 2, hard: 3 } // a match against the bots, and what its points are worth on the leaderboard
  const RUSH = 12 // how much faster the bots finish once the player is done
  const BRUSHES = [{ size: 8, name: 'رفيع' }, { size: 14, name: 'متوسط' }, { size: 24, name: 'عريض' }]
  const COLOR_NAMES = ['أحمر', 'أزرق', 'أخضر', 'أصفر', 'أسود']
  const LEVEL_NAMES = { easy: 'سهل', medium: 'متوسط', hard: 'صعب' }
  const PARTS = { recognition: 'التعرّف على الرسمة', shape: 'تشابه الشكل', structure: 'دقة البنية', features: 'السمات المميزة', completeness: 'اكتمال الرسمة' }
  const ERRORS = {
    not_found: 'لا توجد غرفة بهذا الرمز.', room_full: 'الغرفة ممتلئة.', need_players: 'تحتاج المنافسة إلى متنافس آخر: انتظر لاعبًا أو أضف بوتًا.',
    not_ready: 'انتظر حتى يصبح الجميع جاهزين.', not_host: 'المضيف فقط يبدأ الجولة.', replaced: 'فُتحت الغرفة من نافذة أخرى.',
    kicked: 'أخرجك المضيف من هذه الغرفة.', rude_name: 'هذا الاسم غير مناسب للغرف. اختر اسمًا آخر.',
    too_many: 'فتحت غرفًا كثيرة. انتظر دقيقة ثم حاول مجددًا.', closed: 'أُغلقت الغرفة.', bad_name: 'اكتب اسمك أولًا.', bad_drawing: 'تعذّر إرسال الرسمة.',
  }
  const BANNER = 'من سيحصل على أعلى تقييم؟'

  const newPlayer = (p) => ({ sum: 0, score: 0, ink: [], h: 442, connected: true, playing: true, ...p })
  const me = newPlayer({ id: 'me', name: read('kingDrawName') || 'لاعب', photo: read('kingDrawPhoto') || asset('player'), color: 'me' })
  const bots = [1, 2, 3].map((n) => newPlayer({ id: `bot${n}`, name: `Bot ${n}`, photo: asset(`bot${n}`), color: `bot${n}`, bot: true }))

  const W = 924 // canvas units; the height follows the screen shape of each round
  let H = 442
  let players = [me, ...bots], level = LEVEL_NAMES[read('kingDrawLevel')] ? read('kingDrawLevel') : 'medium'
  let phase = 'menu' // menu | countdown | drawing | waiting | results
  let word = '', bag = [], round = 0, startAt = 0, endAt = 0, roundId = '', rushAt = 0
  let undone = [], tool = 'brush', color = COLORS[0], brush = 1, active = null
  let net = null, room = null, draftSent = 0, draftInk = null // online only

  let pausedAt = 0, held = 0 // a paused match against the bots stops its clock; a room cannot wait
  const clock = () => (net ? net.now() : (pausedAt || performance.now()) - held)
  const canvas = $('canvas'), ctx = canvas.getContext('2d')
  const progress = createProgress(() => showProgress(), fillPrefs)

  // ---- painting ----
  function paintAction(c, a, from = 0, h = H) {
    if (a.clear) return c.clearRect(0, 0, W, h)
    c.globalCompositeOperation = a.erase ? 'destination-out' : 'source-over'
    c.strokeStyle = a.color || '#000'
    c.lineWidth = a.erase ? a.erase * 2 : a.size || BRUSHES[1].size
    c.lineCap = c.lineJoin = 'round'
    c.beginPath()
    c.moveTo(...a.pts[from])
    for (let i = from; i < a.pts.length; i++) c.lineTo(...a.pts[i])
    c.stroke()
    c.globalCompositeOperation = 'source-over'
  }

  // Where a W x h drawing sits inside a box of another shape: [scale, left, top].
  const fit = (w, t, h) => { const s = Math.min(w / W, t / h); return [s, (w - W * s) / 2, (t - h * s) / 2] }

  function paint(cv, ink, h = H) {
    const c = cv.getContext('2d'), dpr = Math.min(2, window.devicePixelRatio || 1)
    const w = Math.round(cv.clientWidth * dpr), t = Math.round(cv.clientHeight * dpr)
    if (!w) return
    if (cv.width !== w || cv.height !== t) { cv.width = w; cv.height = t }
    const [s, left, top] = fit(w, t, h)
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.clearRect(0, 0, w, t)
    c.setTransform(s, 0, 0, s, left, top)
    ink.forEach((a) => paintAction(c, a, 0, h))
  }
  const canPlay = () => phase === 'drawing' || phase === 'waiting' // a round is running
  const canDraw = () => phase === 'drawing' && me.playing && !pausedAt
  function repaint() {
    paint(canvas, me.ink)
    const on = canDraw()
    $('undo').disabled = !on || !me.ink.length
    $('redo').disabled = !on || !undone.length
    $('clear').disabled = !on || !me.ink.length || !!me.ink.at(-1).clear
    $('finish').disabled = !on
    canvas.classList.toggle('locked', !on)
  }

  // ---- lists ----
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n }
  const img = (src, cls = '') => { const n = el('img', cls); n.src = src; n.alt = ''; return n }
  const icon = (name, cls) => img(asset(name), cls)

  const tagOf = (p) => {
    if (p.bot) return `بوت · ${LEVEL_NAMES[net ? room.level : level]}`
    if (!p.connected) return 'انقطع الاتصال'
    if (net && !p.playing && (phase === 'countdown' || canPlay())) return 'ينضم لاحقًا'
    if (p.submitted) return 'سلّم رسمته'
    return p === me ? 'أنت' : 'لاعب'
  }

  function showPlayers() {
    const top = Math.max(...players.map((p) => p.sum))
    $('players').replaceChildren(...players.map((p) => {
      const li = el('li', `${p === me ? 'me' : p.color} ${p.connected ? '' : 'away'}`), name = el('div', 'name')
      if (p.sum === top && top > 0) name.append(icon('crown'))
      name.append(p.name)
      li.append(img(p.photo, 'face'), name, el('span', 'tag', tagOf(p)), el('span', 'sum', p.sum), icon('star', 'star'))
      return li
    }))
    document.querySelector('.myName').textContent = me.name
    document.querySelectorAll('.myPhoto').forEach((n) => { n.src = me.photo })
  }

  function showLive() {
    for (const p of players) {
      if (p.row) continue
      p.row = el('li')
      p.thumb = el('canvas')
      p.num = el('b')
      p.label = el('small')
      p.meter = el('i')
      const text = el('div', 'num')
      text.append(p.num, p.label)
      p.row.append(p.thumb, text, p.meter, icon('crown', 'crown'))
    }
    const order = [...players].sort((a, b) => b.score - a.score), list = $('live')
    if (list.children.length !== order.length || order.some((p, i) => list.children[i] !== p.row)) list.replaceChildren(...order.map((p) => p.row))
    for (const p of players) {
      const score = String(Math.round(p.score))
      if (p.num.textContent !== score) p.num.textContent = score
      p.label.textContent = p.name
      p.meter.style.width = `${score}%`
      p.row.classList.toggle('lead', p === order[0] && p.score > 0)
      // Opponents online stay hidden until the results, so nobody can copy.
      const hidden = !!net && p !== me && phase !== 'results'
      p.row.classList.toggle('hidden-ink', hidden)
      const sign = `${p.thumb.clientWidth}/${p.h}/${p.ink.length}/${p.ink.reduce((n, a) => n + (a.pts ? a.pts.length : 1), 0)}`
      if (!hidden && sign !== p.sign) { p.sign = sign; paint(p.thumb, p.ink, p.h) }
    }
  }

  // ---- round ----
  function show(...ids) {
    for (const id of ['start', 'lobby', 'results', 'stats']) $(id).hidden = !ids.includes(id)
    $('app').inert = ids.length > 0
    followRooms(ids.includes('start'))
  }

  function prepareRound() { // everything both modes share before the clock runs
    const b = canvas.getBoundingClientRect()
    H = Math.round((W * b.height) / b.width)
    for (const p of players) Object.assign(p, { ink: [], h: H, score: 0, sign: '' })
    undone = []
    active = null
    jury = null
    $('banner').textContent = BANNER
    $('timer').classList.remove('hurry')
    $('seconds').textContent = ROUND_MS / 1000
    toggleName(false)
    show()
  }
  const setWord = (w) => { word = w || ''; $('word').textContent = word ? OBJECTS[word].ar : '…' }

  function startSolo() {
    players = [me, ...bots]
    players.forEach((p) => { p.sum = 0; p.connected = p.playing = true; p.submitted = false })
    round = 0
    soloRound()
  }

  function soloRound() {
    if (!bag.length) bag = Object.keys(OBJECTS).map((k) => [Math.random(), k]).sort((a, b) => a[0] - b[0]).map((x) => x[1])
    round++
    roundId = `solo-${Date.now()}`
    phase = 'countdown'
    prepareRound()
    setWord('')
    rushAt = 0
    startAt = clock() + COUNTDOWN_MS
    endAt = startAt + ROUND_MS
    showPlayers()
    showLive()
    repaint()
    tick()
  }

  function beginDrawing() {
    phase = 'drawing'
    play('go')
    $('count').hidden = true
    if (!net) {
      setWord(bag.pop())
      for (const p of bots) p.plan = plan(word, level, W, H, ROUND_MS)
    }
    showPlayers()
    repaint()
  }

  const soloElapsed = () => Math.min(ROUND_MS, Math.max(0, clock() - startAt + (rushAt && (clock() - rushAt) * (RUSH - 1))))
  const drawBots = () => bots.forEach((p) => { p.ink = drawnBy(p.plan, soloElapsed()) })

  // The live ranking compares drawings from one and the same moment. They are judged one per
  // tick so the player's hand is never interrupted, and shown together once all are done.
  let jury = null
  function judgeLive() {
    if (!jury) jury = players.map((p) => ({ p, lines: inkLines(p.ink) }))
    const next = jury.find((j) => j.exact === undefined)
    if (next) next.exact = judge.score(word, next.lines).exact
    if (jury.every((j) => j.exact !== undefined)) {
      for (const j of jury) j.p.score = j.exact
      jury = null
    }
  }

  let ticks = 0
  function tick() {
    const auto = net && room && room.autoAt ? `تبدأ الجولة تلقائيًا بعد ${Math.max(0, Math.ceil((room.autoAt - clock()) / 1000))} ثانية` : ''
    for (const n of document.querySelectorAll('.auto')) if (n.textContent !== auto) n.textContent = auto
    if (phase === 'countdown') {
      const left = startAt - clock()
      $('count').hidden = false
      const text = String(Math.max(1, Math.ceil(left / 1000)))
      if ($('count').textContent !== text) { $('count').textContent = text; play('count') }
      if (left <= 0 && !net) beginDrawing() // online the server opens the round
      return
    }
    if (phase === 'waiting' && !net) {
      drawBots()
      judgeLive()
      showLive()
      if (bots.every((p) => p.plan.at(-1).t1 <= soloElapsed())) endSolo()
      return
    }
    if (phase !== 'drawing') return
    const left = endAt - clock()
    const text = String(Math.min(ROUND_MS / 1000, Math.max(0, Math.ceil(left / 1000))))
    if ($('seconds').textContent !== text) { $('seconds').textContent = text; if (left > 0 && left <= 5000) play('hurry') }
    $('timer').classList.toggle('hurry', left <= 10000)
    if (left <= 0) return finishDrawing()
    ticks++
    if (!net) {
      if (ticks % 2) return
      drawBots()
      judgeLive()
      showLive()
    } else if (me.playing && !active && ticks % 5 === 0) sendDraft()
  }
  setInterval(tick, 100)

  function finishDrawing() {
    if (phase !== 'drawing') return
    active = null
    if (net) return submitOnline()
    // Finishing early hands in your drawing only: the bots still complete theirs, or a scribble would win.
    phase = 'waiting'
    rushAt = clock()
    $('banner').textContent = 'سلّمت رسمتك. البوتات تكمل رسوماتها…'
    repaint()
  }

  function endSolo() {
    phase = 'results'
    const results = players.map((p) => ({ p, ...judge.score(word, inkLines(p.ink)), ink: p.ink, h: p.h }))
    results.sort((a, b) => b.exact - a.exact)
    results.forEach((r, i) => {
      r.rank = i && r.exact === results[i - 1].exact ? results[i - 1].rank : i + 1
      r.p.score = r.total
      r.p.sum += r.total
    })
    showResults(results)
  }

  const matchOver = () => !net && round >= ROUNDS

  function showResults(results) {
    const winners = results.filter((r) => r.rank === 1), mine = results.find((r) => r.p === me)
    const best = Math.max(...players.map((p) => p.sum)), champions = players.filter((p) => p.sum === best)
    const text = matchOver() && best ? (champions.length > 1 ? `تعادل في المباراة: ${champions.map((p) => p.name).join(' و')}` : champions[0] === me ? 'مبروك! أنت بطل المباراة' : `بطل المباراة: ${champions[0].name}`)
      : !results[0].total ? 'لا فائز في هذه الجولة' : winners.length > 1 ? `تعادل: ${winners.map((r) => r.p.name).join(' و')}`
      : winners[0].p === me ? 'مبروك! أنت الفائز بالجولة' : `الفائز بالجولة: ${winners[0].p.name}`
    if (mine) progress.record({ id: roundId, word, score: mine.total, rank: mine.rank, of: results.length, mode: net ? 'online' : level, at: Date.now() })
    // Only finished rounds count: the platform keeps the highest number it ever sees.
    const points = me.sum * BONUS[level]
    if (!net && king) matchOver() ? king.gameOver(points) : king.score(points)
    play((matchOver() && best ? champions[0] === me : mine && mine.rank === 1 && mine.total) ? 'win' : 'end')
    $('count').hidden = true
    $('roundTitle').textContent = `الجولة ${round}${net ? '' : ` من ${ROUNDS}`} · ارسم: ${OBJECTS[word].ar}${matchOver() ? ` · نقاطك في الترتيب: ${points}` : ''}`
    $('winner').textContent = $('banner').textContent = text
    const cards = results.map((r) => {
      const li = el('li', r.rank === 1 && r.total ? 'first' : ''), who = el('div', 'who'), total = el('div', 'total', r.total), dl = el('dl')
      who.append(img(r.p.photo), el('b', '', r.p.name), r.rank === 1 && r.total ? icon('crown') : '', el('span', 'place', `#${r.rank}`))
      total.append(el('small', '', ' / 100'))
      for (const k in PARTS) {
        const m = el('meter'), dd = el('dd')
        m.max = 100
        m.value = r.parts[k]
        m.setAttribute('aria-label', PARTS[k])
        dd.append(m)
        dl.append(el('dt', '', PARTS[k]), dd, el('dd', '', r.parts[k]))
      }
      const pic = el('div', 'pic')
      pic.append(el('canvas'))
      if (!r.ink.length) pic.append(el('span', '', 'لم يرسم شيئًا'))
      li.append(who, pic, total, dl, el('div', 'cum', `المجموع: ${r.p.sum}`))
      return li
    })
    $('ranking').replaceChildren(...cards)
    showPlayers()
    showResultActions()
    show('results')
    repaint()
    showLive()
    cards.forEach((li, i) => paint(li.querySelector('canvas'), results[i].ink, results[i].h))
    $('results').scrollTop = 0
    if (!net) $(matchOver() ? 'newBtn' : 'nextBtn').focus({ preventScroll: true })
  }

  function showResultActions() {
    const mine = room && room.players.find((p) => p.id === me.netId)
    $('nextBtn').hidden = !!net || matchOver()
    $('newBtn').hidden = !!net
    $('newBtn').className = matchOver() ? 'go' : 'alt'
    $('roomBtn').hidden = !net
    $('menuBtn').textContent = net ? 'مغادرة الغرفة' : 'القائمة الرئيسية'
    if (mine) $('roomBtn').textContent = 'العودة إلى الغرفة'
  }

  function toMenu() {
    if (net) { net.leave(); net = null }
    room = null
    write('kingDrawRoom', '')
    phase = 'menu'
    players = [me, ...bots]
    players.forEach((p) => Object.assign(p, { sum: 0, score: 0, ink: [], sign: '', connected: true, playing: true, submitted: false }))
    setWord('')
    $('count').hidden = true
    $('netState').hidden = true
    $('banner').textContent = BANNER
    $('startForm').prepend($('who'))
    show('start')
    showPlayers()
    showLive()
    repaint()
  }

  // ---- online ----
  const SERVER = document.querySelector('meta[name=king-draw-server]').content || (location.protocol.startsWith('http') ? location.origin : '')
  const notice = (text) => { $('netState').textContent = text; $('netState').hidden = !text }
  function menuError(text) { $('startError').textContent = text; $('startError').hidden = !text }
  const busy = (on) => { $('openRooms').inert = on; for (const id of ['createBtn', 'joinBtn', 'soloBtn']) $(id).disabled = on; $('startForm').classList.toggle('busy', on) }

  // ---- list of open rooms, live while the start screen is up ----
  let unfollow = null
  function followRooms(on) {
    if (on && !unfollow && SERVER) unfollow = watchRooms(SERVER, showRooms)
    if (!on && unfollow) { unfollow(); unfollow = null }
  }
  const counted = (n) => (n === 1 ? 'لاعب واحد' : n === 2 ? 'لاعبان' : `${n} لاعبين`)
  function showRooms(rooms) {
    $('noRooms').hidden = !!rooms && rooms.length > 0
    $('noRooms').textContent = rooms ? 'لا توجد غرف مفتوحة الآن. افتح غرفة ليراها الجميع.' : 'تعذّر تحميل الغرف، جارٍ إعادة المحاولة…'
    $('roomList').replaceChildren(...(rooms || []).map((r) => {
      const li = el('li'), go = el('button', 'alt', 'ادخل')
      go.type = 'submit' // the form checks the name first
      go.dataset.code = r.code
      go.setAttribute('aria-label', `ادخل غرفة ${r.host}`)
      li.append(el('b', '', `غرفة ${r.host}`), el('span', '', counted(r.players) + (r.bots ? ` + ${r.bots === 1 ? 'بوت' : r.bots === 2 ? 'بوتان' : `${r.bots} بوتات`}` : '')),
        el('span', `state ${r.playing ? '' : 'ok'}`, r.playing ? 'يلعبون الآن' : 'بانتظار البدء'), go)
      return li
    }))
  }

  function openRoom({ code, token, open }) {
    menuError('')
    busy(true)
    const link = connect({ server: SERVER, code, token, open, name: me.name, on: {
      joined(m) {
        busy(false)
        net = link
        me.netId = m.you
        write('kingDrawRoom', JSON.stringify({ code: m.code, token: m.token }))
        $('roomCode').textContent = m.code
        $('nameForm').prepend($('who'))
        // After a page reload the server hands back this round's drawing.
        if (m.ink && !me.ink.length) me.restore = m.ink
        draftInk = null
        notice('')
      },
      state: applyState,
      live(m) { const p = players.find((q) => q.netId === m.id); if (p) { p.score = m.score; showLive() } },
      refused(why, fatal) {
        busy(false)
        if (why === 'already_submitted' || why === 'wrong_phase' || why === 'bad_message') return // the next state settles it
        const text = ERRORS[why] || 'حدث خطأ في الاتصال بالغرفة.'
        if (!fatal) { $('lobbyError').textContent = text; $('lobbyError').hidden = false; return }
        toMenu()
        menuError(token && why === 'not_found' ? 'انتهت الغرفة السابقة.' : text)
      },
      status(s) {
        if (s === 'retrying' && net) notice('انقطع الاتصال، جارٍ إعادة الاتصال…')
        if (s === 'lost') {
          busy(false)
          const saved = read('kingDrawRoom')
          toMenu()
          if (saved) { write('kingDrawRoom', saved); $('backBtn').hidden = false }
          menuError('تعذّر الاتصال بخادم اللعب الجماعي. تحقق من الإنترنت ثم حاول مجددًا.')
        }
      },
    } })
  }

  function applyState(st) {
    const before = room, people = (s) => s.players.filter((p) => !p.bot).length
    room = st
    if (before && people(st) > people(before)) play('join')
    const old = new Map(players.filter((p) => p.netId).map((p) => [p.netId, p]))
    players = st.players.map((q, i) => {
      const p = q.id === me.netId ? me : old.get(q.id) || newPlayer({ id: q.id, bot: q.bot, photo: asset(q.bot ? q.id : 'player'), color: q.bot ? q.id : `bot${(i % 3) + 1}` })
      const { name, connected, playing, submitted, sum, score } = q
      return Object.assign(p, { netId: q.id, name: p === me ? me.name : name, connected, playing, submitted, sum, score })
    })
    if (!players.includes(me)) return toMenu()
    players.sort((a, b) => (b === me) - (a === me)) // your own card comes first
    round = st.round
    startAt = st.startAt
    endAt = st.endAt
    const fresh = !before || before.round !== st.round
    $('lobbyError').hidden = true

    if (st.phase === 'countdown' && (fresh || phase !== 'countdown')) {
      phase = 'countdown'
      prepareRound()
      setWord('')
      tick()
    } else if (st.phase === 'drawing') {
      if (fresh || phase === 'countdown' || word !== st.word || phase === 'menu') {
        if (phase !== 'countdown') prepareRound()
        setWord(st.word)
        if (me.restore) { me.ink = unpack(me.restore, COLORS); me.restore = null }
        beginDrawing()
      }
      if (me.submitted) phase = 'waiting'
      if (!me.playing) $('banner').textContent = 'تنضم إلى المنافسة في الجولة التالية'
      else if (me.submitted) $('banner').textContent = 'سلّمت رسمتك. بانتظار بقية اللاعبين…'
    } else if (st.phase === 'results' && (phase !== 'results' || fresh)) {
      const first = phase !== 'menu' || !before
      phase = 'results'
      setWord(st.word)
      roundId = `${st.code}-${st.round}-${st.endAt}`
      const results = st.results.map((r) => {
        // Someone may have left since: their result still counts for this round.
        const p = players.find((q) => q.netId === r.id) || newPlayer({ name: r.name, photo: asset('player'), sum: r.total })
        p.ink = unpack(r.ink, COLORS)
        p.h = r.ink.h
        return { p, ...r, ink: p.ink, h: p.h }
      })
      if (first) showResults(results)
    } else if (st.phase === 'lobby') {
      phase = 'lobby'
    }
    showLobby()
    if (st.phase === 'lobby') show('lobby')
    else if (st.phase !== 'results' && !$('lobby').hidden) show()
    showPlayers()
    showLive()
    repaint()
  }

  function showLobby() {
    const mine = room.players.find((p) => p.id === me.netId), here = room.players.filter((p) => p.connected)
    $('members').replaceChildren(...room.players.map((p) => {
      const li = el('li', p.connected ? '' : 'away'), self = p.id === me.netId
      li.append(img(self ? me.photo : asset(p.bot ? p.id : 'player')), el('b', '', self ? `${p.name} (أنت)` : p.name),
        el('span', `state ${p.connected && (p.ready || p.host || room.open) ? 'ok' : ''}`, !p.connected ? 'غير متصل' : p.bot ? `بوت · ${LEVEL_NAMES[room.level]}` : p.host ? 'المضيف' : room.open ? 'في الغرفة' : p.ready ? 'جاهز' : 'غير جاهز'))
      if (mine.host && !p.bot && !self) {
        const kick = el('button', 'kick', 'طرد')
        kick.type = 'button'
        kick.setAttribute('aria-label', `طرد ${p.name}`)
        kick.onclick = () => { if (net && confirm(`طرد ${p.name}؟ لن يستطيع العودة إلى هذه الغرفة.`)) net.send({ t: 'kick', id: p.id }) }
        li.append(kick)
      }
      return li
    }))
    const waiting = !room.open && here.some((p) => !p.host && !p.ready)
    $('lobbyTitle').textContent = room.open ? 'غرفة عامة' : 'غرفة خاصة'
    $('botRow').hidden = !mine.host
    $('botCount').value = room.players.filter((p) => p.bot).length
    $('botLevel').value = room.level
    $('readyBtn').hidden = mine.host || room.open
    $('readyBtn').textContent = mine.ready ? 'إلغاء الجاهزية' : 'أنا جاهز'
    $('readyBtn').setAttribute('aria-pressed', mine.ready)
    $('beginBtn').hidden = !mine.host
    $('beginBtn').disabled = here.length < 2 || waiting
    $('lobbyHint').textContent = here.length < 2 ? (room.open ? 'غرفتك ظاهرة للجميع. انتظر لاعبًا أو أضف بوتًا.' : 'أرسل الرمز إلى أصدقائك، أو أضف بوتًا.')
      : mine.host ? (waiting ? 'بانتظار جاهزية اللاعبين…' : room.open ? 'غرفتك ظاهرة للجميع. ابدأ الآن، ومن يدخل لاحقًا يلعب الجولة التالية.' : 'الجميع جاهز. ابدأ المنافسة!')
        : mine.ready || room.open ? 'بانتظار المضيف ليبدأ المنافسة…' : 'اضغط «أنا جاهز» لتنضم إلى الجولة.'
  }

  const packed = () => pack(visibleInk(me.ink), H, COLORS)
  function sendDraft() {
    const sign = `${me.ink.length}/${me.ink.length ? (me.ink.at(-1).pts || []).length : 0}/${undone.length}`
    if (sign === draftInk || performance.now() - draftSent < 1500) return
    if (net.send({ t: 'draft', round, ink: packed() })) { draftInk = sign; draftSent = performance.now() }
  }
  function submitOnline() {
    phase = 'waiting'
    if (me.playing && !me.submitted) net.send({ t: 'submit', round, ink: packed() })
    $('seconds').textContent = Math.max(0, Math.ceil((endAt - clock()) / 1000))
    $('banner').textContent = 'سُلّمت الرسمة. جارٍ انتظار النتائج…'
    repaint()
  }

  // ---- drawing input ----
  const at = (e) => { const b = canvas.getBoundingClientRect(), [s, left, top] = fit(b.width, b.height, H); return [(e.clientX - b.left - left) / s, (e.clientY - b.top - top) / s] }
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]

  // Rounds the corner at `b` on the way from a-b to b-c, in steps of 3 units or less,
  // so fast strokes stay smooth and the eraser can cut anywhere.
  function curveTo(pts, a, b, c) {
    const from = mid(a, b), to = mid(b, c), n = Math.max(1, Math.ceil((Math.hypot(from[0] - b[0], from[1] - b[1]) + Math.hypot(to[0] - b[0], to[1] - b[1])) / 3))
    pts.push(...resample([pts[pts.length - 1], from], 3).slice(1))
    for (let i = 1; i <= n; i++) {
      const t = i / n, u = 1 - t
      pts.push([0, 1].map((k) => u * u * from[k] + 2 * u * t * b[k] + t * t * to[k]))
    }
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (!canDraw() || active || e.button) return
    e.preventDefault()
    canvas.setPointerCapture(e.pointerId)
    const p = at(e), size = BRUSHES[brush].size
    active = { id: e.pointerId, raw: [p, p], a: tool === 'eraser' ? { erase: Math.round(size * 1.4), pts: [p] } : { color, size, pts: [p] } }
    me.ink.push(active.a)
    undone = []
    repaint()
  })
  canvas.addEventListener('pointermove', (e) => {
    preview(e)
    if (!active || e.pointerId !== active.id) return
    const { pts } = active.a, from = pts.length - 1
    const events = e.getCoalescedEvents ? e.getCoalescedEvents() : []
    for (const ev of events.length ? events : [e]) {
      const p = at(ev), [a, b] = active.raw
      if (Math.hypot(p[0] - b[0], p[1] - b[1]) < 1.5) continue // sensor noise
      curveTo(pts, a, b, p)
      active.raw = [b, p]
    }
    if (pts.length - 1 > from) paintAction(ctx, active.a, from)
  })
  function lift(e) {
    if (!active || e.pointerId !== active.id) return
    const { pts } = active.a, end = active.raw[1], from = pts.length - 1
    pts.push(...resample([pts[from], end], 3).slice(1))
    if (pts.length - 1 > from) paintAction(ctx, active.a, from)
    active = null
  }
  canvas.addEventListener('pointerup', lift)
  canvas.addEventListener('pointercancel', lift)
  new ResizeObserver(repaint).observe(canvas)

  // Shows the size and colour under the mouse before drawing.
  function preview(e) {
    const dot = $('cursor'), on = e.pointerType === 'mouse' && canDraw()
    dot.hidden = !on
    if (!on) return
    const b = canvas.getBoundingClientRect(), d = ((tool === 'eraser' ? Math.round(BRUSHES[brush].size * 1.4) * 2 : BRUSHES[brush].size) * fit(b.width, b.height, H)[0])
    dot.style.cssText = `width:${d}px;height:${d}px;transform:translate(${e.clientX - b.left - d / 2}px,${e.clientY - b.top - d / 2}px);background:${tool === 'eraser' ? '#fff' : color}`
  }
  canvas.addEventListener('pointerleave', () => { $('cursor').hidden = true })

  // ---- controls ----
  function pick(nextTool, nextColor = color) {
    tool = nextTool
    color = nextColor
    $('brush').setAttribute('aria-pressed', tool === 'brush')
    $('eraser').setAttribute('aria-pressed', tool === 'eraser')
    ;[...$('colors').children].forEach((b, i) => b.setAttribute('aria-pressed', tool === 'brush' && COLORS[i] === color))
    showSize()
  }
  function showSize() {
    const { size, name } = BRUSHES[brush], dot = $('size').firstElementChild
    dot.style.cssText = `width:${size / 10 + 0.6}rem;height:${size / 10 + 0.6}rem;background:${tool === 'eraser' ? '#fff' : color}`
    $('size').title = `الحجم: ${name}`
    $('size').setAttribute('aria-label', `حجم الخط: ${name}`)
  }
  COLORS.forEach((c, i) => {
    const b = el('button'), dot = el('i')
    b.type = 'button'
    b.title = COLOR_NAMES[i]
    b.setAttribute('aria-label', COLOR_NAMES[i])
    dot.style.background = c
    b.append(dot)
    b.onclick = () => pick('brush', c)
    $('colors').append(b)
  })
  $('brush').onclick = () => pick('brush')
  $('eraser').onclick = () => pick('eraser')
  $('size').onclick = () => { brush = (brush + 1) % BRUSHES.length; showSize() }
  const edit = (change) => () => { if (canDraw() && !active) { change(); repaint() } }
  $('clear').onclick = edit(() => { if (me.ink.length && !me.ink.at(-1).clear) { me.ink.push({ clear: true }); undone = [] } })
  $('undo').onclick = edit(() => { if (me.ink.length) undone.push(me.ink.pop()) })
  $('redo').onclick = edit(() => { if (undone.length) me.ink.push(undone.pop()) })
  $('finish').onclick = finishDrawing
  $('nextBtn').onclick = soloRound
  $('newBtn').onclick = () => { bag = []; startSolo() }
  $('menuBtn').onclick = toMenu

  // ---- sound: off when the player or the platform says so ----
  let quiet = read('kingDrawQuiet') === '1'
  function setQuiet(on) {
    quiet = on
    write('kingDrawQuiet', on ? '1' : '')
    mute(quiet || !!(king && king.muted))
    $('soundBtn').setAttribute('aria-pressed', !quiet)
  }
  $('soundBtn').onclick = () => { setQuiet(!quiet); savePrefs() }
  setQuiet(quiet)
  if (king) for (const event of ['mute', 'connect']) king.on(event, () => setQuiet(quiet))

  // ---- menu, name and photo ----
  function toggleName(open) { $('nameForm').hidden = !open; $('profile').setAttribute('aria-expanded', open) }
  $('profile').onclick = () => { toggleName($('nameForm').hidden); $('nameInput').value = me.name; if (!$('nameForm').hidden) $('nameInput').select() }
  function saveName() {
    me.name = $('nameInput').value.trim()
    write('kingDrawName', me.name)
    savePrefs()
    toggleName(false)
    showPlayers()
    showLive()
  }
  $('nameForm').onsubmit = (e) => { e.preventDefault(); saveName() }
  $('startForm').onsubmit = (e) => {
    e.preventDefault()
    const how = e.submitter ? e.submitter.id : 'soloBtn', code = $('codeInput').value.trim().toUpperCase()
    menuError('')
    saveName()
    if (how === 'createBtn') return openRoom({ open: !$('privateRoom').checked })
    if (e.submitter && e.submitter.dataset.code) return openRoom({ code: e.submitter.dataset.code })
    if (how === 'joinBtn') return /^[2-9A-HJ-NP-Z]{6}$/.test(code) ? openRoom({ code }) : menuError('رمز الغرفة مكوّن من 6 أحرف وأرقام إنجليزية.')
    level = $('startForm').elements.level.value
    write('kingDrawLevel', level)
    savePrefs()
    $('nameForm').prepend($('who'))
    startSolo()
  }
  $('codeInput').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); $('joinBtn').click() } }

  // The photo is cropped to a small square and stays on this device.
  $('photoInput').onchange = async () => {
    const file = $('photoInput').files[0]
    if (!file) return
    $('photoError').hidden = true
    try {
      const pic = await createImageBitmap(file), side = Math.min(pic.width, pic.height), c = el('canvas')
      c.width = c.height = 200
      c.getContext('2d').drawImage(pic, (pic.width - side) / 2, (pic.height - side) / 2, side, side, 0, 0, 200, 200)
      pic.close()
      me.photo = c.toDataURL('image/webp', 0.85)
      write('kingDrawPhoto', me.photo)
      showPlayers()
    } catch { $('photoError').hidden = false }
    $('photoInput').value = ''
  }

  // ---- lobby ----
  $('readyBtn').onclick = () => net && net.send({ t: 'ready', ready: $('readyBtn').getAttribute('aria-pressed') !== 'true' })
  $('botCount').onchange = $('botLevel').onchange = () => net && net.send({ t: 'bots', n: Number($('botCount').value), level: $('botLevel').value })
  $('beginBtn').onclick = () => net && net.send({ t: 'start' })
  $('leaveBtn').onclick = toMenu
  $('roomBtn').onclick = () => show('lobby')
  $('copyBtn').onclick = async () => {
    let copied = true
    try { await navigator.clipboard.writeText($('roomCode').textContent) } catch { // KING GAME's frame blocks the clipboard API
      getSelection().selectAllChildren($('roomCode'))
      copied = document.execCommand('copy')
    }
    $('copyBtn').textContent = copied ? 'نُسخ الرمز' : 'انسخه يدويًا'
    setTimeout(() => { $('copyBtn').textContent = 'نسخ الرمز' }, 1800)
  }
  const savedRoom = () => { try { return JSON.parse(read('kingDrawRoom') || 'null') } catch { return null } }
  $('backBtn').onclick = () => { $('backBtn').hidden = true; const s = savedRoom(); if (s) openRoom(s) }

  // ---- progress ----
  function showProgress() {
    const d = progress.get()
    $('totals').replaceChildren(...[['مجموع النقاط', d.points], ['الجولات', d.rounds], ['الانتصارات', d.wins], ['معدل الرسمة', d.average]].map(([k, v]) => {
      const n = el('div')
      n.append(el('b', '', v), el('span', '', k))
      return n
    }))
    $('noHistory').hidden = d.history.length > 0
    $('history').replaceChildren(...d.history.map((h) => {
      const li = el('li')
      li.append(el('b', '', OBJECTS[h.word] ? OBJECTS[h.word].ar : h.word), el('span', '', h.mode === 'online' ? 'مع لاعبين' : `بوتات · ${LEVEL_NAMES[h.mode] || ''}`),
        el('span', '', `المركز ${h.rank} من ${h.of}`), el('time', '', new Date(h.at).toLocaleDateString('ar', { day: 'numeric', month: 'short' })), el('strong', '', h.score))
      return li
    }))
  }
  let statsBack = []
  const openStats = () => { statsBack = ['start', 'lobby', 'results'].filter((id) => !$(id).hidden); toggleName(false); showProgress(); show('stats'); $('statsClose').focus() }
  $('statsBtn').onclick = $('statsBtn2').onclick = openStats
  $('statsClose').onclick = () => show(...statsBack)

  // ---- KING GAME ----
  // Inside the platform nothing stays on the device, so name and level travel with the account.
  function savePrefs() { progress.setPrefs({ name: me.name, level, quiet }) }
  function fillPrefs({ name, level: saved, quiet: silent }) {
    if (silent === true) setQuiet(true)
    if (phase !== 'menu' || $('nameInput').value) return
    if (typeof name === 'string') $('nameInput').value = name.trim().slice(0, 14)
    if (LEVEL_NAMES[saved]) $('startForm').elements.level.value = saved
  }
  if (window.parent !== window) document.querySelector('.top nav').style.visibility = 'hidden' // the platform has its own menu and blocks these links
  $('friends').hidden = $('openRooms').hidden = !SERVER
  if (king) {
    king.on('pause', () => { if (!net && !pausedAt) { pausedAt = performance.now(); repaint() } })
    king.on('resume', () => { if (pausedAt) { held += performance.now() - pausedAt; pausedAt = 0; repaint() } })
  }

  // ---- start ----
  $('nameInput').value = read('kingDrawName') || ''
  $('startForm').elements.level.value = level
  pick('brush')
  toMenuFirst()
  function toMenuFirst() {
    const back = savedRoom()
    toMenu()
    $('loading').hidden = true
    if (back && back.code && back.token && SERVER) { write('kingDrawRoom', JSON.stringify(back)); openRoom(back) } // a reload returns to the room
    else $('nameInput').focus()
  }
}
