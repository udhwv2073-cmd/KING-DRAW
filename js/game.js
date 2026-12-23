'use strict'
{
  const $ = (id) => document.getElementById(id)
  const { OBJECTS, COLORS, plan, drawnBy, resample } = window.KingBots
  const { createJudge, inkLines } = window.KingJudge
  const judge = createJudge(window.KING_MODEL)

  const ROUND_MS = 60000
  const BOT_LEVEL = 'medium' // all bots play at this level: easy, medium or hard
  const BRUSH = 14, ERASER = 40
  const COLOR_NAMES = ['أحمر', 'أزرق', 'أخضر', 'أصفر', 'أسود']
  const PARTS = { recognition: 'التعرّف على الرسمة', shape: 'تشابه الشكل', structure: 'دقة البنية', features: 'السمات المميزة', completeness: 'اكتمال الرسمة' }

  const players = [
    { id: 'player', name: 'لاعب', tag: 'أنت' },
    { id: 'bot1', name: 'Bot 1', tag: 'بوت' },
    { id: 'bot2', name: 'Bot 2', tag: 'بوت' },
    { id: 'bot3', name: 'Bot 3', tag: 'بوت' },
  ].map((p) => ({ ...p, sum: 0, score: 0, ink: [] }))
  const me = players[0]
  me.photo = 'assets/player.webp'
  let savedName = ''
  try {
    savedName = localStorage.getItem('kingDrawName') || ''
    me.name = savedName || me.name
    me.photo = localStorage.getItem('kingDrawPhoto') || me.photo
  } catch { /* storage blocked: keep the defaults */ }

  let W = 924, H = 442 // canvas units of the current round
  let word = '', bag = [], round = 0, drawing = false, endAt = 0, ticks = 0
  let undone = [], tool = 'brush', color = COLORS[0], active = null

  const canvas = $('canvas'), ctx = canvas.getContext('2d')

  // ---- painting ----
  function paintAction(c, a, from = 0) {
    if (a.clear) return c.clearRect(0, 0, W, H)
    c.globalCompositeOperation = a.erase ? 'destination-out' : 'source-over'
    c.strokeStyle = a.color || '#000'
    c.lineWidth = a.erase ? ERASER : BRUSH
    c.lineCap = c.lineJoin = 'round'
    c.beginPath()
    c.moveTo(...a.pts[from])
    for (let i = from; i < a.pts.length; i++) c.lineTo(...a.pts[i])
    c.stroke()
    c.globalCompositeOperation = 'source-over'
  }

  function paint(cv, ink) {
    const c = cv.getContext('2d'), dpr = window.devicePixelRatio || 1
    const w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr)
    if (!w) return
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h }
    const s = Math.min(w / W, h / H)
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.clearRect(0, 0, w, h)
    c.setTransform(s, 0, 0, s, (w - W * s) / 2, (h - H * s) / 2)
    ink.forEach((a) => paintAction(c, a))
  }
  const repaint = () => { paint(canvas, me.ink); $('undo').disabled = !drawing || !me.ink.length; $('redo').disabled = !drawing || !undone.length }

  // ---- lists ----
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n }
  const img = (name, cls = '') => { const n = el('img', cls); n.src = name === me.id ? me.photo : `assets/${name}.webp`; n.alt = ''; return n }

  function showPlayers() {
    const top = Math.max(...players.map((p) => p.sum))
    $('players').replaceChildren(...players.map((p) => {
      const li = el('li', p === me ? 'me' : p.id), name = el('div', 'name')
      if (p.sum === top && top > 0) name.append(img('crown'))
      name.append(p.name)
      li.append(img(p.id, 'face'), name, el('span', 'tag', p.tag), el('span', 'sum', p.sum), img('star', 'star'))
      return li
    }))
    document.querySelector('.myName').textContent = me.name
    document.querySelectorAll('.myPhoto').forEach((n) => { n.src = me.photo })
  }

  for (const p of players) {
    p.row = el('li')
    p.thumb = el('canvas')
    p.num = el('div', 'num')
    p.row.append(p.thumb, p.num, img('crown', 'crown'))
  }
  function showLive() {
    const order = [...players].sort((a, b) => b.score - a.score)
    if (order.some((p, i) => $('live').children[i] !== p.row)) $('live').replaceChildren(...order.map((p) => p.row))
    for (const p of players) {
      p.num.replaceChildren(String(Math.round(p.score)), el('small', '', p.name))
      paint(p.thumb, p.ink)
    }
  }

  // ---- round ----
  function startRound() {
    if (!bag.length) bag = Object.keys(OBJECTS).map((k) => [Math.random(), k]).sort((a, b) => a[0] - b[0]).map((x) => x[1])
    word = bag.pop()
    round++
    const b = canvas.getBoundingClientRect()
    W = 924
    H = Math.round((924 * b.height) / b.width)
    for (const p of players) {
      p.ink = []
      p.score = 0
      if (p !== me) p.plan = plan(word, BOT_LEVEL, W, H, ROUND_MS)
    }
    undone = []
    active = null
    drawing = true
    endAt = performance.now() + ROUND_MS
    $('word').textContent = OBJECTS[word].ar
    $('banner').textContent = 'من سيحصل على أعلى تقييم؟'
    $('start').hidden = $('results').hidden = true
    $('app').inert = false
    $('finish').disabled = false
    showPlayers()
    repaint()
    tick()
  }

  function tick() {
    if (!drawing) return
    const left = endAt - performance.now()
    $('seconds').textContent = Math.max(0, Math.ceil(left / 1000))
    $('timer').classList.toggle('hurry', left <= 10000)
    if (left <= 0) return endRound()
    if (ticks++ % 3) return
    for (const p of players) if (p !== me) p.ink = drawnBy(p.plan, ROUND_MS - left)
    // judge one drawing per step so scoring never interrupts the player's hand
    const p = players[((ticks / 3) | 0) % players.length]
    p.score = judge.score(word, inkLines(p.ink)).exact
    showLive()
  }
  setInterval(tick, 100)

  function endRound() {
    if (!drawing) return
    drawing = false
    active = null
    for (const p of players) {
      // Ending early gives up the player's own time only: bots still get their full minute of drawing.
      if (p !== me) p.ink = p.plan
      p.result = judge.score(word, inkLines(p.ink))
      p.score = p.result.exact
      p.sum += p.result.total
    }
    $('finish').disabled = true
    repaint()
    showPlayers()
    showLive()
    showResults()
  }

  function showResults() {
    const order = [...players].sort((a, b) => b.score - a.score)
    const text = order[0] === me ? 'مبروك! أنت الفائز بالجولة' : `الفائز بالجولة: ${order[0].name}`
    $('roundTitle').textContent = `الجولة ${round} · ارسم: ${OBJECTS[word].ar}`
    $('winner').textContent = $('banner').textContent = text
    const cards = order.map((p, i) => {
      const li = el('li', i ? '' : 'first'), who = el('div', 'who'), total = el('div', 'total', p.result.total), dl = el('dl')
      who.append(img(p.id), el('b', '', p.name), i ? '' : img('crown'), el('span', 'place', `#${i + 1}`))
      total.append(el('small', '', ' / 100'))
      for (const k in PARTS) {
        const m = el('meter'), dd = el('dd')
        m.max = 100
        m.value = p.result.parts[k]
        m.setAttribute('aria-label', PARTS[k])
        dd.append(m)
        dl.append(el('dt', '', PARTS[k]), dd, el('dd', '', p.result.parts[k]))
      }
      li.append(who, el('canvas'), total, dl, el('div', 'cum', `المجموع: ${p.sum}`))
      return li
    })
    $('ranking').replaceChildren(...cards)
    $('results').hidden = false
    $('app').inert = true
    cards.forEach((li, i) => paint(li.querySelector('canvas'), order[i].ink))
    $('nextBtn').focus({ preventScroll: true })
    $('results').scrollTop = 0
  }

  // ---- drawing input ----
  const at = (e) => { const b = canvas.getBoundingClientRect(); return [((e.clientX - b.left) * W) / b.width, ((e.clientY - b.top) * H) / b.height] }

  canvas.addEventListener('pointerdown', (e) => {
    if (!drawing || active || e.button) return
    e.preventDefault()
    canvas.setPointerCapture(e.pointerId)
    active = { id: e.pointerId, a: tool === 'eraser' ? { erase: ERASER / 2, pts: [at(e)] } : { color, pts: [at(e)] } }
    me.ink.push(active.a)
    undone = []
    repaint()
  })
  canvas.addEventListener('pointermove', (e) => {
    if (!active || e.pointerId !== active.id) return
    const { pts } = active.a, from = pts.length - 1
    const events = e.getCoalescedEvents ? e.getCoalescedEvents() : []
    // dense points let the eraser cut lines anywhere
    for (const ev of events.length ? events : [e]) pts.push(...resample([pts[pts.length - 1], at(ev)], 3).slice(1))
    paintAction(ctx, active.a, from)
  })
  const lift = (e) => { if (active && e.pointerId === active.id) active = null }
  canvas.addEventListener('pointerup', lift)
  canvas.addEventListener('pointercancel', lift)
  new ResizeObserver(repaint).observe(canvas)

  // ---- controls ----
  function pick(nextTool, nextColor = color) {
    tool = nextTool
    color = nextColor
    $('brush').setAttribute('aria-pressed', tool === 'brush')
    $('eraser').setAttribute('aria-pressed', tool === 'eraser')
    ;[...$('colors').children].forEach((b, i) => b.setAttribute('aria-pressed', tool === 'brush' && COLORS[i] === color))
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
  const edit = (change) => () => { if (drawing && !active) { change(); repaint() } }
  $('clear').onclick = edit(() => { if (me.ink.length && !me.ink.at(-1).clear) { me.ink.push({ clear: true }); undone = [] } })
  $('undo').onclick = edit(() => { if (me.ink.length) undone.push(me.ink.pop()) })
  $('redo').onclick = edit(() => { if (undone.length) me.ink.push(undone.pop()) })
  $('finish').onclick = endRound
  $('nextBtn').onclick = startRound
  $('newBtn').onclick = () => { players.forEach((p) => { p.sum = 0 }); round = 0; bag = []; startRound() }

  const toggleName = (open) => { $('nameForm').hidden = !open; $('profile').setAttribute('aria-expanded', open) }
  $('profile').onclick = () => { toggleName($('nameForm').hidden); $('nameInput').value = me.name; if (!$('nameForm').hidden) $('nameInput').select() }
  const store = (key, value) => { try { localStorage.setItem(key, value) } catch { /* storage blocked: lasts for this visit */ } }
  function saveName(e) {
    e.preventDefault()
    me.name = $('nameInput').value.trim()
    store('kingDrawName', me.name)
    toggleName(false)
    showPlayers()
    showLive()
  }
  $('nameForm').onsubmit = saveName
  $('startForm').onsubmit = (e) => { saveName(e); $('nameForm').prepend($('who')); startRound() }

  // The photo is cropped to a small square and stays on this device.
  $('photoInput').onchange = async () => {
    const file = $('photoInput').files[0]
    if (!file) return
    $('photoError').hidden = true
    try {
      const pic = await createImageBitmap(file), side = Math.min(pic.width, pic.height), c = el('canvas')
      c.width = c.height = 200
      c.getContext('2d').drawImage(pic, (pic.width - side) / 2, (pic.height - side) / 2, side, side, 0, 0, 200, 200)
      me.photo = c.toDataURL('image/webp', 0.85)
      store('kingDrawPhoto', me.photo)
      showPlayers()
    } catch { $('photoError').hidden = false }
    $('photoInput').value = ''
  }

  pick('brush')
  showPlayers()
  showLive()
  repaint()
  $('app').inert = true
  $('nameInput').value = savedName
  $('nameInput').focus()
}
