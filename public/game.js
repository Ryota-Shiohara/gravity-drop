import { WIDTH, HEIGHT, RADIUS, STEP, INPUT_MAX, MAX_RANKED_TICKS, advance, createRun, hazardX } from './physics.js'
import { tiltInput } from './tilt.js'

const $ = id => document.getElementById(id)
const canvas = $('arena')
const ctx = canvas.getContext('2d')
const fingers = new Map()
const keys = new Set()
const trail = []
const mobile = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0
const landscape = matchMedia('(orientation: landscape)')
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
const orientationEvent = window.DeviceOrientationEvent
const directionForKey = new Map([
  ['arrowleft', 'left'], ['a', 'left'], ['arrowright', 'right'], ['d', 'right'],
  ['arrowup', 'up'], ['w', 'up'], ['arrowdown', 'down'], ['s', 'down'],
])

let mode = mobile ? 'pending' : 'keyboard'
let screen = 'title'
let run = createRun(20320)
let ticket = null
let inputs = []
let sample = null
let pendingSensor = null
let audio
let muted = readLocal('gravity-muted') === 'true'
let previousFrame
let accumulator = 0
let hudSnapshot = ''
let displayWidth = 0
let displayHeight = 0
let pixelRatio = 1
let bumpAt = -Infinity
let allowPortrait = false
let autoFullscreen = true
let fillsViewport = false
let wasFullscreen = false

function readLocal(key) {
  try { return localStorage.getItem(key) } catch { return null }
}
function writeLocal(key, value) {
  try { localStorage.setItem(key, value) } catch { /* Private sessions can still play. */ }
}
function syncSound() {
  $('sound').setAttribute('aria-pressed', String(!muted))
  $('sound').setAttribute('aria-label', muted ? '効果音をオン' : '効果音をオフ')
}
function unlockSound() {
  if (muted) return
  const Audio = window.AudioContext || window.webkitAudioContext
  if (!Audio) return
  try {
    audio ??= new Audio()
    if (audio.state === 'suspended') audio.resume().catch(() => {})
  } catch { /* Audio is optional. */ }
}
function tone(start, end, duration, volume, offset = 0, type = 'sine') {
  if (muted || audio?.state !== 'running') return
  const oscillator = audio.createOscillator()
  const gain = audio.createGain()
  const time = audio.currentTime + offset
  oscillator.type = type
  oscillator.frequency.setValueAtTime(start, time)
  oscillator.frequency.exponentialRampToValueAtTime(end, time + duration)
  gain.gain.setValueAtTime(0.001, time)
  gain.gain.exponentialRampToValueAtTime(volume, time + 0.015)
  gain.gain.exponentialRampToValueAtTime(0.001, time + duration)
  oscillator.connect(gain).connect(audio.destination)
  oscillator.start(time)
  oscillator.stop(time + duration + 0.015)
}
function effect(event, now) {
  if (event === 'drop') {
    tone(520, 185, .33, .15)
    tone(780, 300, .3, .06, .06)
  } else if (event === 'floor') {
    tone(440, 560, .12, .1)
    tone(660, 875, .19, .09, .09)
    trail.length = 0
  } else if (event === 'hazard' || event === 'timeout') {
    tone(150, 55, .25, .12, 0, 'triangle')
    trail.length = 0
    $('flash').classList.remove('hit')
    requestAnimationFrame(() => $('flash').classList.add('hit'))
    navigator.vibrate?.(45)
  } else if (event === 'bounce' && now - bumpAt > 90) {
    bumpAt = now
    tone(140, 84, .075, .07, 0, 'triangle')
  }
}

function showScreen(next, focus = true) {
  screen = next
  const playing = screen === 'playing'
  const title = screen === 'title'
  const over = screen === 'over'
  const starting = screen === 'starting'
  const paused = screen === 'paused'
  $('overlay').hidden = playing
  $('pause').disabled = !playing && !paused
  $('pause').setAttribute('aria-label', paused ? '再開' : '一時停止')
  $('pause-icon').setAttribute('d', paused ? 'm8 5 12 7-12 7z' : 'M9 6v12m6-12v12')
  $('primary').disabled = starting
  $('secondary').hidden = !paused
  $('submit-score').hidden = !over || !ticket || run.floor < 2
  $('notice').textContent = over && !ticket && run.floor > 1 ? 'このプレイは自己ベストに記録されます。' : ''
  $('submit-status').textContent = ''
  $('mode-tag').lastChild.textContent = over ? ' RUN COMPLETE' : paused ? ' PAUSED' : ' ENDLESS MODE'
  const heading = $('heading')
  heading.classList.toggle('compact', !title && !starting)
  if (title || starting) {
    heading.innerHTML = 'GRAVITY<br><em>DROP</em>'
    $('primary').textContent = starting ? '準備中…' : 'プレイ開始'
  } else if (paused) {
    heading.textContent = '一時停止'
    $('primary').textContent = '再開'
  } else if (over) {
    heading.textContent = '潜行終了'
    $('intro').textContent = (run.floor - 1) + ' 階層クリア' + (run.clearTick ? ' ／ ' + formatTime(run.clearTick) : '')
    $('primary').textContent = 'もう一度プレイ'
    $('nickname').value = readLocal('gravity-name') ?? ''
    $('submit-score').querySelector('button').disabled = false
  }
  if (!playing) clearInput()
  syncControls()
  updateHud()
  if (focus && (paused || over)) $('primary').focus({ preventScroll: true })
}

function needsLandscape() {
  return mobile && !landscape.matches && !allowPortrait
}

function fullscreenElement() {
  return document.fullscreenElement || document.webkitFullscreenElement
}

function syncFullscreen() {
  const active = Boolean(fullscreenElement())
  if (!active && wasFullscreen) {
    fillsViewport = false
    autoFullscreen = false
  }
  wasFullscreen = active
  document.documentElement.classList.toggle('fills-viewport', fillsViewport)
  const pressed = active || fillsViewport
  const supported = document.fullscreenEnabled || document.webkitFullscreenEnabled
  const label = pressed ? (active ? '全画面表示を終了' : 'ゲーム表示を元に戻す')
    : (supported ? '全画面表示' : '画面に合わせる')
  $('fullscreen').setAttribute('aria-label', label)
  $('fullscreen').setAttribute('title', label)
  $('fullscreen').setAttribute('aria-pressed', String(pressed))
  $('fullscreen-icon').setAttribute('d', pressed
    ? 'M9 4v5H4m16 0h-5V4m0 16v-5h5M4 15h5v5'
    : 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5')
}

async function enterFullscreen() {
  const root = document.documentElement
  fillsViewport = true
  syncFullscreen()
  try {
    if (!fullscreenElement() && document.fullscreenEnabled && root.requestFullscreen) {
      await root.requestFullscreen({ navigationUI: 'hide' })
    } else if (!fullscreenElement() && document.webkitFullscreenEnabled && root.webkitRequestFullscreen) {
      await root.webkitRequestFullscreen()
    }
    const orientation = window.screen.orientation
    if (mobile && fullscreenElement() && orientation?.lock) {
      await Promise.race([
        orientation.lock('landscape'),
        new Promise(resolve => setTimeout(resolve, 500)),
      ])
    }
  } catch { /* Browsers can keep their navigation bars or require manual rotation. */ }
  syncFullscreen()
}

async function toggleFullscreen() {
  if (!fillsViewport && !fullscreenElement()) {
    autoFullscreen = true
    await enterFullscreen()
    return
  }
  autoFullscreen = false
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else if (document.webkitFullscreenElement) await document.webkitExitFullscreen()
  } catch { /* Reflect the browser's actual fullscreen state below. */ }
  fillsViewport = false
  syncFullscreen()
}

function syncControls() {
  if (screen === 'title' || screen === 'starting') {
    $('intro').innerHTML = mobile
      ? 'スマホを横向きに。<br>光る球を穴へ導こう。'
      : '光る球を穴へ。<br>どこまで深く潜れる？'
  } else if (screen === 'paused') {
    const rotate = needsLandscape()
    $('primary').textContent = rotate ? '縦向きで続ける' : '再開'
    $('pause').disabled = rotate
    $('intro').textContent = rotate
      ? 'スマホを横向きにすると「再開」できます。'
      : mode === 'tilt' ? '画面を真上に向け、スマホを水平に持って再開してください。'
        : '準備ができたら再開してください。'
  }
  $('input-mode').hidden = !mobile || screen === 'starting'
  $('input-mode').textContent = mode === 'touch' ? '傾き操作' : 'タッチ操作'
  $('touch-controls').hidden = mode !== 'touch' || !['playing', 'paused'].includes(screen)
  const caption = { pending: 'スマホの傾き / タッチ', tilt: '傾きセンサー', touch: '方向ボタン', keyboard: '矢印キー / WASD' }
  $('control-hint').lastChild.textContent = ' ' + caption[mode]
}

function clearInput() {
  keys.clear()
  for (const button of fingers.values()) button.classList.remove('active')
  fingers.clear()
}
window.addEventListener('deviceorientation', event => {
  if (!Number.isFinite(event.beta) || !Number.isFinite(event.gamma)) return
  sample = { beta: event.beta, gamma: event.gamma }
  pendingSensor?.()
})
function screenOrientation() {
  return window.screen.orientation?.angle ?? (Number(window.orientation) || 0)
}

async function enableTilt() {
  if (!orientationEvent || !window.isSecureContext) return false
  try {
    if (typeof orientationEvent.requestPermission === 'function' &&
        await orientationEvent.requestPermission() !== 'granted') return false
  } catch { return false }
  if (!sample) {
    await new Promise(resolve => {
      pendingSensor = resolve
      setTimeout(resolve, 750)
    })
    pendingSensor = null
  }
  return sample !== null
}

async function rankedTicket() {
  try {
    const response = await fetch('/api/run', { method: 'POST', signal: AbortSignal.timeout(3500) })
    if (!response.ok) return null
    const result = await response.json()
    return typeof result.id === 'string' && Number.isInteger(result.seed) ? result : null
  } catch { return null }
}

async function startRun() {
  unlockSound()
  allowPortrait = false
  showScreen('starting')
  const sensor = mode === 'pending' ? enableTilt() : Promise.resolve(mode === 'tilt')
  const display = mobile && autoFullscreen && !fillsViewport ? enterFullscreen() : null
  const [available, record] = await Promise.all([sensor, rankedTicket(), display])
  if (mode === 'pending') mode = available ? 'tilt' : 'touch'
  ticket = record
  const seed = record?.seed ?? crypto.getRandomValues(new Uint32Array(1))[0]
  run = createRun(seed)
  trail.length = 0
  inputs = []
  accumulator = 0
  showScreen('playing')
  if (document.hidden || $('rank-dialog').open || $('help-dialog').open || needsLandscape()) pause(false)
}

function pause(focus = true) {
  if (screen === 'playing') showScreen('paused', focus)
}
function resume() {
  if (needsLandscape()) return
  unlockSound()
  accumulator = 0
  showScreen('playing')
}
function finishRun() {
  const best = Math.max(Number(readLocal('gravity-best')) || 0, run.floor - 1)
  writeLocal('gravity-best', best)
  $('best').textContent = best ? best + ' 階層' : '—'
  showScreen('over')
}

function inputVector() {
  let x = 0
  let y = 0
  const active = new Set(Array.from(keys, key => directionForKey.get(key)))
  for (const button of fingers.values()) active.add(button.dataset.dir)
  if (active.size) {
    x = Number(active.has('right')) - Number(active.has('left'))
    y = Number(active.has('down')) - Number(active.has('up'))
  } else if (mode === 'tilt' && sample) {
    return tiltInput(sample.beta, sample.gamma, screenOrientation())
  }
  return [Math.round(x * INPUT_MAX), Math.round(y * INPUT_MAX)]
}
function recordInput(x, y) {
  if (!ticket) return
  if (run.tick >= MAX_RANKED_TICKS) {
    ticket = null
    inputs = []
    return
  }
  const code = x + INPUT_MAX + 15 * (y + INPUT_MAX)
  const last = inputs.at(-1)
  if (last?.[0] === code) last[1]++
  else inputs.push([code, 1])
}

function updateHud() {
  const remaining = Math.max(0, run.map.limit - run.floorTick)
  const value = (remaining * STEP).toFixed(1)
  const snapshot = [run.floor, value, run.lives].join('/')
  if (hudSnapshot === snapshot) return
  hudSnapshot = snapshot
  $('floor').textContent = 'B' + String(run.floor).padStart(2, '0')
  $('clock').firstChild.nodeValue = value
  $('clock').parentElement.classList.toggle('danger', remaining < 360)
  $('timer').value = remaining / run.map.limit
  const lives = $('lives')
  lives.setAttribute('aria-label', 'シールド残り' + run.lives)
  Array.from(lives.children).forEach((light, index) => light.classList.toggle('empty', index >= run.lives))
}
function formatTime(ticks) {
  const seconds = ticks / 60
  const minutes = Math.floor(seconds / 60)
  const remainder = (Math.floor(seconds * 10) / 10 - minutes * 60).toFixed(1)
  return minutes + ':' + remainder.padStart(4, '0')
}

function fitCanvas() {
  const { width, height } = canvas.getBoundingClientRect()
  pixelRatio = Math.min(devicePixelRatio || 1, 2.5)
  displayWidth = width
  displayHeight = height
  canvas.width = Math.max(1, Math.round(width * pixelRatio))
  canvas.height = Math.max(1, Math.round(height * pixelRatio))
}
new ResizeObserver(fitCanvas).observe(canvas)
fitCanvas()
function circle(x, y, radius) {
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, Math.PI * 2)
}
function ellipse(x, y, radiusX, radiusY) {
  ctx.beginPath()
  ctx.ellipse(x, y, radiusX, radiusY, 0, 0, Math.PI * 2)
}
function roundRect(x, y, width, height, radius) {
  ctx.beginPath()
  ctx.roundRect(x, y, width, height, radius)
}
function drawBoard(now) {
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)
  ctx.fillStyle = '#0b1220'
  ctx.fillRect(0, 0, displayWidth, displayHeight)
  const scale = Math.min((displayWidth - 12) / WIDTH, (displayHeight - 10) / HEIGHT)
  if (scale <= 0) return
  ctx.translate((displayWidth - WIDTH * scale) / 2, (displayHeight - HEIGHT * scale) / 2)
  ctx.scale(scale, scale)
  const base = ctx.createLinearGradient(0, 0, WIDTH * .7, HEIGHT)
  base.addColorStop(0, '#1b2c47')
  base.addColorStop(.53, '#101b2d')
  base.addColorStop(1, '#161831')
  roundRect(3, 3, WIDTH - 6, HEIGHT - 6, 15)
  ctx.fillStyle = base
  ctx.fill()
  ctx.save()
  ctx.clip()
  for (let x = 15; x <= WIDTH; x += 17) {
    for (let y = 15; y <= HEIGHT; y += 17) {
      ctx.fillStyle = (x + y) % 51 === 30 ? '#739bc045' : '#739bc027'
      ctx.fillRect(x, y, (x + y) % 51 === 30 ? 2 : 1.4, 1.4)
    }
  }
  ctx.strokeStyle = '#45648038'
  ctx.setLineDash([4, 12])
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(WIDTH / 2, 8)
  ctx.lineTo(WIDTH / 2, HEIGHT - 8)
  ctx.stroke()
  ctx.restore()
  ctx.strokeStyle = '#3c5374'
  ctx.lineWidth = 1.5
  roundRect(4, 4, WIDTH - 8, HEIGHT - 8, 14)
  ctx.stroke()
  ctx.strokeStyle = '#476076'
  ctx.lineWidth = 3
  for (const x of [12, WIDTH - 12]) {
    ctx.beginPath()
    ctx.moveTo(x, 21)
    ctx.lineTo(x, HEIGHT - 21)
    ctx.stroke()
  }

  for (const wall of run.map.walls) {
    const { x, y, width, height } = wall
    roundRect(x, y + 5, width, height + 2, 5)
    ctx.fillStyle = '#050a15b9'
    ctx.fill()
    const finish = ctx.createLinearGradient(0, y, 0, y + height)
    finish.addColorStop(0, '#48637f')
    finish.addColorStop(.32, '#354d69')
    finish.addColorStop(1, '#1c2b41')
    roundRect(x, y, width, height, 5)
    ctx.fillStyle = finish
    ctx.fill()
    ctx.lineWidth = 1.2
    ctx.strokeStyle = '#5e7e98'
    ctx.stroke()
    for (const dot of [x + 10, x + width - 10]) {
      circle(dot, y + height / 2, 2)
      ctx.fillStyle = '#92c1d8'
      ctx.fill()
    }
  }
  const time = run.floorTick * STEP
  for (const hazard of run.map.hazards) {
    const x = hazardX(hazard, time)
    const { y, radius } = hazard
    if (hazard.travel) {
      ctx.strokeStyle = '#fa67834d'
      ctx.lineWidth = 1
      ctx.setLineDash([4, 4])
      ctx.beginPath()
      ctx.moveTo(hazard.x - hazard.travel, y)
      ctx.lineTo(hazard.x + hazard.travel, y)
      ctx.stroke()
      ctx.setLineDash([])
    }
    circle(x, y, radius + 5)
    ctx.fillStyle = '#ed366422'
    ctx.fill()
    circle(x, y, radius)
    ctx.fillStyle = '#681e43'
    ctx.fill()
    ctx.strokeStyle = '#ff7597'
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(x - 4, y - 4)
    ctx.lineTo(x + 4, y + 4)
    ctx.moveTo(x + 4, y - 4)
    ctx.lineTo(x - 4, y + 4)
    ctx.strokeStyle = '#ffb3c4'
    ctx.stroke()
  }
  const goal = run.map.goal
  const pulse = reducedMotion.matches ? 0 : (1 + Math.sin(now * .004)) * 3
  const glow = ctx.createRadialGradient(goal.x, goal.y, 0, goal.x, goal.y, goal.radius + 25)
  glow.addColorStop(0, '#9852ff9e')
  glow.addColorStop(.6, '#773cfa54')
  glow.addColorStop(1, '#5f30d800')
  circle(goal.x, goal.y, goal.radius + 25)
  ctx.fillStyle = glow
  ctx.fill()
  circle(goal.x, goal.y, goal.radius + 5 + pulse)
  ctx.strokeStyle = '#aa7ff65e'
  ctx.lineWidth = 1
  ctx.stroke()
  circle(goal.x, goal.y, goal.radius)
  ctx.fillStyle = '#0c071c'
  ctx.fill()
  ctx.strokeStyle = '#bc91ff'
  ctx.lineWidth = 2.7
  ctx.stroke()
  circle(goal.x, goal.y, goal.radius - 10)
  ctx.strokeStyle = '#6435a3'
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(goal.x - 5, goal.y - 2)
  ctx.lineTo(goal.x, goal.y + 4)
  ctx.lineTo(goal.x + 5, goal.y - 2)
  ctx.strokeStyle = '#c19bfb'
  ctx.lineWidth = 2
  ctx.stroke()
  if (!reducedMotion.matches) {
    trail.forEach(({ x, y }, index) => {
      circle(x, y, 2 + index * .39)
      ctx.fillStyle = 'rgba(66, 245, 224, ' + ((index + 1) / 68) + ')'
      ctx.fill()
    })
  }
  const drop = run.transition > 0 ? run.transition / 35 : 1
  const x = run.x * drop + goal.x * (1 - drop)
  const y = run.y * drop + goal.y * (1 - drop)
  const radius = RADIUS * Math.max(.05, drop)
  ctx.globalAlpha = run.penalty > 0 && Math.floor(run.penalty / 5) % 2 ? .47 : 1
  ellipse(x + 3, y + radius * .66, radius + 4, radius * .68 + 3)
  ctx.fillStyle = '#040a15ad'
  ctx.fill()
  const orb = ctx.createRadialGradient(x - radius * .36, y - radius * .42, 0, x, y, radius)
  orb.addColorStop(0, '#f6fffd')
  orb.addColorStop(.35, '#a0fff0')
  orb.addColorStop(.7, '#47e8d8')
  orb.addColorStop(1, '#139eae')
  circle(x, y, radius)
  ctx.fillStyle = orb
  ctx.shadowColor = '#47fae7'
  ctx.shadowBlur = 18 * scale
  ctx.fill()
  ctx.shadowBlur = 0
  ctx.globalAlpha = 1
}

function frame(now) {
  const elapsed = Math.min(.075, (now - (previousFrame ?? now)) / 1000)
  previousFrame = now
  if (screen === 'playing') {
    accumulator += elapsed
    const [x, y] = inputVector()
    while (accumulator >= STEP && screen === 'playing') {
      accumulator -= STEP
      recordInput(x, y)
      advance(run, x, y)
      if (run.event) effect(run.event, now)
      if (run.tick % 3 === 0 && !run.transition && Math.hypot(run.vx, run.vy) > 25) {
        trail.push({ x: run.x, y: run.y })
        if (trail.length > 10) trail.shift()
      } else if (run.tick % 4 === 0 && (run.transition || Math.hypot(run.vx, run.vy) <= 25)) trail.shift()
      if (run.over) finishRun()
    }
    updateHud()
  }
  drawBoard(now)
  requestAnimationFrame(frame)
}

async function showRanking() {
  pause(false)
  $('rank-dialog').showModal()
  $('rank-list').replaceChildren()
  $('rank-status').textContent = '記録を読み込み中…'
  try {
    const response = await fetch('/api/ranks', { signal: AbortSignal.timeout(4500) })
    if (!response.ok) throw new Error()
    const { ranks } = await response.json()
    $('rank-list').replaceChildren(...ranks.map((record, index) => {
      const row = document.createElement('li')
      const place = document.createElement('span')
      place.className = 'place'
      place.textContent = String(index + 1).padStart(2, '0')
      const name = document.createElement('strong')
      name.textContent = record.name
      const floors = document.createElement('span')
      floors.textContent = record.floors + ' 階層'
      const time = document.createElement('span')
      time.className = 'rank-time'
      time.textContent = formatTime(record.ticks)
      row.append(place, name, floors, time)
      return row
    }))
    $('rank-status').textContent = ranks.length ? '' : 'まだ記録がありません。'
  } catch {
    $('rank-status').textContent = 'ランキングを取得できませんでした。'
  }
}

$('submit-score').addEventListener('submit', async event => {
  event.preventDefault()
  const name = $('nickname').value.trim()
  const button = event.currentTarget.querySelector('button')
  if (!name || !ticket) return
  const id = ticket.id
  button.disabled = true
  $('submit-status').textContent = '記録を検証中…'
  try {
    const response = await fetch('/api/ranks', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, name, inputs }), signal: AbortSignal.timeout(6500),
    })
    const result = await response.json()
    if (!response.ok) throw new Error(result.error)
    writeLocal('gravity-name', result.name)
    if (ticket?.id === id) {
      $('submit-status').textContent = 'ランキングに登録しました。'
      ticket = null
    }
  } catch (error) {
    if (ticket?.id === id) {
      $('submit-status').textContent = error.name === 'TimeoutError' ? '通信がタイムアウトしました。再試行できます。' : error.message
      button.disabled = false
    }
  }
})

$('primary').addEventListener('click', () => {
  if (screen === 'paused') {
    if (needsLandscape()) allowPortrait = true
    resume()
  } else if (screen === 'title' || screen === 'over') startRun()
})
$('secondary').addEventListener('click', () => {
  run = createRun(20320)
  trail.length = 0
  showScreen('title')
})
$('fullscreen').addEventListener('click', toggleFullscreen)
document.addEventListener('fullscreenchange', syncFullscreen)
document.addEventListener('webkitfullscreenchange', syncFullscreen)
landscape.addEventListener('change', () => {
  clearInput()
  if (needsLandscape() && screen === 'playing') pause(false)
  else if (screen === 'paused') syncControls()
})
$('pause').addEventListener('click', () => screen === 'paused' ? resume() : pause())
$('sound').addEventListener('click', () => {
  muted = !muted
  writeLocal('gravity-muted', muted)
  syncSound()
  unlockSound()
  if (!muted) tone(490, 620, .11, .09)
})
$('input-mode').addEventListener('click', async () => {
  const button = $('input-mode')
  pause(false)
  if (mode === 'touch') {
    button.disabled = true
    const available = await enableTilt()
    button.disabled = false
    if (!available) {
      $('notice').textContent = '傾きセンサーを利用できません。タッチ操作でプレイできます。'
      return
    }
    mode = 'tilt'
  } else {
    mode = 'touch'
  }
  $('notice').textContent = ''
  syncControls()
})
$('ranking').addEventListener('click', showRanking)
$('help').addEventListener('click', () => {
  pause(false)
  $('help-dialog').showModal()
})
for (const button of $('touch-controls').querySelectorAll('button')) {
  button.addEventListener('pointerdown', event => {
    if (screen !== 'playing') return
    event.preventDefault()
    button.setPointerCapture(event.pointerId)
    button.classList.add('active')
    fingers.set(event.pointerId, button)
  })
  const release = event => {
    fingers.delete(event.pointerId)
    if (!Array.from(fingers.values()).includes(button)) button.classList.remove('active')
  }
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(event, release)
}
window.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey || $('rank-dialog').open || $('help-dialog').open) return
  const key = event.key.toLowerCase()
  if ((key === 'escape' || key === 'p') && !event.repeat && (screen === 'playing' || screen === 'paused')) {
    event.preventDefault()
    if (screen === 'paused') resume()
    else pause()
  }
  if (directionForKey.has(key) && screen === 'playing') {
    event.preventDefault()
    keys.add(key)
  }
})
window.addEventListener('keyup', event => keys.delete(event.key.toLowerCase()))
window.addEventListener('blur', () => {
  clearInput()
  if (!mobile) pause(false)
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause(false)
})

const best = Number(readLocal('gravity-best'))
$('best').textContent = best ? best + ' 階層' : '—'
syncSound()
syncFullscreen()
showScreen('title', false)
requestAnimationFrame(frame)
