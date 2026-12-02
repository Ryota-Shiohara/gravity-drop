import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { WIDTH, RADIUS, advance, clamp, createRun, makeFloor, replay } from '../public/physics.js'
import { tiltInput } from '../public/tilt.js'
import { handleRequest } from '../worker/index.js'

const migration = readFileSync(new URL('../drizzle/0000_runs.sql', import.meta.url), 'utf8')

function makeReplay(seed) {
  const run = createRun(seed)
  const right = run.map.walls[0].x === 12
  const firstLane = right ? WIDTH - 52 : 52
  const secondLane = WIDTH - firstLane
  const goals = [
    [firstLane, 82], [firstLane, 204], [secondLane, 204], [secondLane, 365],
    [run.map.goal.x, run.map.goal.y],
  ]
  let waypoint = 0
  const inputs = []
  while (!run.over && run.tick < 12000) {
    let x = 0
    let y = 0
    if (run.floor === 1 && !run.transition) {
      const [targetX, targetY] = goals[waypoint]
      x = clamp(Math.round((targetX - run.x) * .34 - run.vx * .07), -7, 7)
      y = clamp(Math.round((targetY - run.y) * .34 - run.vy * .07), -7, 7)
      if (Math.hypot(targetX - run.x, targetY - run.y) < 10) {
        waypoint = Math.min(waypoint + 1, goals.length - 1)
      }
    }
    const code = x + 7 + 15 * (y + 7)
    if (inputs.at(-1)?.[0] === code) inputs.at(-1)[1]++
    else inputs.push([code, 1])
    advance(run, x, y)
  }
  return { run, inputs }
}

test('walls prevent the ball from crossing and reverse its velocity on impact', () => {
  const run = createRun(20320)
  const wall = run.map.walls[0]
  run.x = wall.x + wall.width / 2
  run.y = wall.y - RADIUS - 2
  run.vy = 220
  advance(run, 0, 7)
  assert.equal(run.event, 'bounce')
  assert.ok(run.y <= wall.y - RADIUS)
  assert.ok(run.vy < 0)
})

test('both first-floor layouts can be cleared and ending a run is deterministic', () => {
  const seeds = new Map()
  for (let seed = 0; seeds.size < 2 && seed < 100; seed++) {
    seeds.set(makeFloor(seed * 65537, 1).walls[0].x === 12, seed * 65537)
  }
  assert.equal(seeds.size, 2)
  for (const seed of seeds.values()) {
    const { run, inputs } = makeReplay(seed)
    assert.equal(run.floor, 2)
    assert.equal(run.over, true)
    assert.equal(run.lives, 0)
    assert.deepEqual(replay(seed, inputs), run)
    assert.equal(replay(seed, [...inputs, [112, 1]]), null)
  }
  assert.equal(replay(123, [[225, 1]]), null)
  assert.equal(replay(123, [[112, 108001]]), null)
})

test('later floors add moving hazards, narrow lanes, and reduce the time limit', () => {
  const initial = makeFloor(90, 1)
  const later = makeFloor(90, 17)
  assert.ok(later.walls.length > initial.walls.length)
  assert.ok(later.walls[0].width > initial.walls[0].width)
  assert.ok(later.hazards.some(hazard => hazard.travel > 0))
  assert.ok(later.goal.radius < initial.goal.radius)
  assert.ok(later.limit < initial.limit)
  assert.equal(makeFloor(90, 80).walls.length, 3)
})

test('ranking verifies a completed replay, persists it, and is retry-safe', async () => {
  const sqlite = new DatabaseSync(':memory:')
  try {
    sqlite.exec(migration)
    const DB = {
      prepare(sql) {
        const query = sqlite.prepare(sql)
        const methods = args => ({
          bind: (...values) => methods(values),
          all: async () => ({ results: query.all(...args) }),
          first: async () => query.get(...args) ?? null,
          run: async () => query.run(...args),
        })
        return methods([])
      },
      batch: statements => Promise.all(statements.map(statement => statement.run())),
    }
    const request = (path, method = 'GET', body) => handleRequest(
      new Request('https://gravity-drop.test' + path, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : {},
        body: body && JSON.stringify(body),
      }), { DB }, {},
    )
    const start = await request('/api/run', 'POST')
    assert.equal(start.status, 201)
    const { id, seed } = await start.json()
    const { run, inputs } = makeReplay(seed)
    assert.equal(run.over, true)
    assert.equal(run.floor, 2)
    assert.equal((await request('/api/ranks', 'POST', { id, name: '試験', inputs })).status, 422)
    sqlite.prepare('UPDATE runs SET started_at = ? WHERE id = ?').run(Date.now() - 300000, id)
    assert.equal((await request('/api/ranks', 'POST', { id, name: '試験', inputs: [[112, 1]] })).status, 422)
    const submission = await request('/api/ranks', 'POST', { id, name: '試験', inputs })
    assert.equal(submission.status, 201)
    const score = { name: '試験', floors: 1, ticks: run.clearTick }
    assert.deepEqual(await submission.json(), score)
    const retry = await request('/api/ranks', 'POST', { id, name: '別名', inputs })
    assert.deepEqual(await retry.json(), score)
    assert.deepEqual(await (await request('/api/ranks')).json(), { ranks: [score] })
  } finally {
    sqlite.close()
  }
})


test('tilt is neutral face-up and points toward the lowered edge in portrait and landscape', () => {
  for (const angle of [0, 90, 180, 270, -90]) {
    assert.deepEqual(tiltInput(0, 0, angle), [0, 0])
    assert.deepEqual(tiltInput(1, -1, angle), [0, 0])
  }
  assert.deepEqual(tiltInput(24, 0, 0), [0, 7])
  assert.deepEqual(tiltInput(-24, 0, 0), [0, -7])
  assert.deepEqual(tiltInput(0, 24, 0), [7, 0])
  assert.deepEqual(tiltInput(0, -24, 0), [-7, 0])
  assert.deepEqual(tiltInput(0, 24, 90), [0, -7])
  assert.deepEqual(tiltInput(24, 0, 90), [7, 0])
  assert.deepEqual(tiltInput(24, 0, 180), [0, -7])
  assert.deepEqual(tiltInput(24, 0, 270), [-7, 0])
  assert.ok(tiltInput(0, 12, 0)[0] > 0 && tiltInput(0, 12, 0)[0] < 7)
})
