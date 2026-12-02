export const WIDTH = 520
export const HEIGHT = 530
export const RADIUS = 11
export const STEP = 1 / 60
export const MAX_RANKED_TICKS = 108000
export const INPUT_MAX = 7

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value))

function randomFrom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

export function makeFloor(seed, floor) {
  const random = randomFrom(seed ^ Math.imul(floor, 2654435761))
  const difficulty = Math.min(floor - 1, 20)
  const mirrored = random() < 0.5
  const x = position => mirrored ? WIDTH - position : position
  const walls = []
  const hazards = []
  const rows = floor < 3 ? 2 : 3
  const spacing = rows === 2 ? 147 : 110

  for (let row = 0; row < rows; row++) {
    const y = 143 + row * spacing
    const width = 310 + Math.round(difficulty * 3.8 + random() * 35)
    const left = (row % 2 === 0) !== mirrored
    walls.push({ x: left ? 12 : WIDTH - width - 12, y, width, height: 17 })
    if (floor > 1 || row === 1) {
      const fixedX = x(row % 2 === 0 ? 91 : 429)
      hazards.push({ x: fixedX, y: y - 40, radius: 15 + difficulty * 0.22, travel: 0, rate: 0, phase: 0 })
    }
    if (floor >= 4) {
      hazards.push({
        x: x(row % 2 === 0 ? 275 : 245), y: y + 53, radius: 14 + difficulty * 0.18,
        travel: Math.min(63, 18 + difficulty * 2.3), rate: 1.25 + difficulty * 0.06, phase: random() * 6.28,
      })
    }
  }
  return {
    walls, hazards,
    start: { x: x(260 + (random() - 0.5) * 90), y: 59 },
    goal: { x: x(rows % 2 === 0 ? 404 : 116), y: HEIGHT - 58, radius: Math.max(23, 31 - difficulty * 0.4) },
    limit: Math.max(24, 43 - difficulty * 0.9) * 60 | 0,
  }
}

export const hazardX = (hazard, time) => hazard.x + Math.sin(time * hazard.rate + hazard.phase) * hazard.travel

export function createRun(seed) {
  const map = makeFloor(seed, 1)
  return {
    seed, floor: 1, lives: 3, map, x: map.start.x, y: map.start.y,
    vx: 0, vy: 0, tick: 0, floorTick: 0, penalty: 0, transition: 0,
    clearTick: 0, over: false, event: '',
  }
}

function bounceWall(state, wall) {
  const nearestX = clamp(state.x, wall.x, wall.x + wall.width)
  const nearestY = clamp(state.y, wall.y, wall.y + wall.height)
  const dx = state.x - nearestX
  const dy = state.y - nearestY
  const distanceSquared = dx * dx + dy * dy
  if (distanceSquared >= RADIUS * RADIUS) return
  let normalX
  let normalY
  let depth
  if (distanceSquared > 0) {
    const distance = Math.sqrt(distanceSquared)
    normalX = dx / distance
    normalY = dy / distance
    depth = RADIUS - distance
  } else {
    const sides = [
      state.x - wall.x, wall.x + wall.width - state.x,
      state.y - wall.y, wall.y + wall.height - state.y,
    ]
    const side = sides.indexOf(Math.min(...sides))
    normalX = [-1, 1, 0, 0][side]
    normalY = [0, 0, -1, 1][side]
    depth = RADIUS + sides[side]
  }
  state.x += depth * normalX
  state.y += depth * normalY
  const impact = state.vx * normalX + state.vy * normalY
  if (impact < 0) {
    state.vx -= impact * 1.38 * normalX
    state.vy -= impact * 1.38 * normalY
    if (impact < -110) state.event = 'bounce'
  }
}

function loseLife(state, reason) {
  state.lives--
  state.event = reason
  state.over = state.lives === 0
  state.penalty = 42
  if (state.over) return
  if (reason === 'timeout') state.floorTick = 0
  state.x = state.map.start.x
  state.y = state.map.start.y
  state.vx = 0
  state.vy = 0
}

export function advance(state, inputX, inputY) {
  if (state.over) return
  state.tick++
  state.event = ''
  if (state.transition > 0) {
    state.transition--
    if (state.transition === 0) {
      state.floor++
      state.clearTick = state.tick
      state.map = makeFloor(state.seed, state.floor)
      state.floorTick = 0
      state.x = state.map.start.x
      state.y = state.map.start.y
      state.vx = 0
      state.vy = 0
      state.event = 'floor'
    }
    return
  }
  state.floorTick++
  if (state.floorTick >= state.map.limit) {
    loseLife(state, 'timeout')
    return
  }
  state.penalty = Math.max(0, state.penalty - 1)
  const magnitude = Math.max(INPUT_MAX, Math.hypot(inputX, inputY))
  state.vx = (state.vx + inputX / magnitude * 850 * STEP) * 0.974
  state.vy = (state.vy + inputY / magnitude * 850 * STEP) * 0.974
  state.x += state.vx * STEP
  state.y += state.vy * STEP
  for (const wall of state.map.walls) bounceWall(state, wall)
  const left = 12 + RADIUS
  const right = WIDTH - left
  const bottom = HEIGHT - left
  if (state.x < left || state.x > right) {
    if (Math.abs(state.vx) > 110) state.event = 'bounce'
    state.x = clamp(state.x, left, right)
    state.vx *= -0.38
  }
  if (state.y < left || state.y > bottom) {
    if (Math.abs(state.vy) > 110) state.event = 'bounce'
    state.y = clamp(state.y, left, bottom)
    state.vy *= -0.38
  }
  const goal = state.map.goal
  if ((state.x - goal.x) ** 2 + (state.y - goal.y) ** 2 < (goal.radius - 9) ** 2) {
    state.transition = 35
    state.event = 'drop'
    return
  }
  if (!state.penalty) {
    const time = state.floorTick * STEP
    for (const hazard of state.map.hazards) {
      const hx = hazardX(hazard, time)
      if ((state.x - hx) ** 2 + (state.y - hazard.y) ** 2 < (hazard.radius + RADIUS - 3) ** 2) {
        loseLife(state, 'hazard')
        return
      }
    }
  }
}

export function replay(seed, inputs) {
  if (!Array.isArray(inputs) || inputs.length === 0 || inputs.length > MAX_RANKED_TICKS) return null
  const state = createRun(seed)
  for (const pair of inputs) {
    if (!Array.isArray(pair) || pair.length !== 2) return null
    const [code, ticks] = pair
    if (!Number.isInteger(code) || code < 0 || code > 224 || !Number.isInteger(ticks) ||
        ticks < 1 || state.tick + ticks > MAX_RANKED_TICKS) return null
    const x = code % 15 - INPUT_MAX
    const y = Math.floor(code / 15) - INPUT_MAX
    for (let i = 0; i < ticks; i++) {
      if (state.over) return null
      advance(state, x, y)
    }
  }
  return state
}
