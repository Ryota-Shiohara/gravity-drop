import { replay } from '../public/physics.js'

const json = (value, status = 200) => Response.json(value, {
  status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
})

async function api(request, db, path) {
  if (path === '/api/ranks' && request.method === 'GET') {
    const { results } = await db.prepare(
      'SELECT name, floors, ticks FROM runs WHERE floors IS NOT NULL ORDER BY floors DESC, ticks ASC, started_at ASC, id ASC LIMIT 20',
    ).all()
    return json({ ranks: results })
  }

  if (request.method !== 'POST' || !['/api/run', '/api/ranks'].includes(path)) {
    return json({ error: 'この操作は利用できません。' }, 405)
  }

  const origin = request.headers.get('Origin')
  if (origin && origin !== new URL(request.url).origin) return json({ error: '送信元を確認できません。' }, 403)

  if (path === '/api/run') {
    const id = crypto.randomUUID()
    const seed = crypto.getRandomValues(new Uint32Array(1))[0]
    const now = Date.now()
    await db.batch([
      db.prepare('DELETE FROM runs WHERE floors IS NULL AND started_at < ?').bind(now - 86400000),
      db.prepare('INSERT INTO runs (id, seed, started_at) VALUES (?, ?, ?)').bind(id, seed, now),
    ])
    return json({ id, seed }, 201)
  }

  if (!request.headers.get('Content-Type')?.startsWith('application/json')) {
    return json({ error: '記録の形式が正しくありません。' }, 415)
  }

  const reader = request.body?.getReader()
  if (!reader) return json({ error: '記録がありません。' }, 400)
  const decoder = new TextDecoder()
  let content = ''
  let bytes = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    bytes += value.byteLength
    if (bytes > 1024 * 1024) {
      await reader.cancel()
      return json({ error: '記録サイズの上限を超えています。' }, 413)
    }
    content += decoder.decode(value, { stream: true })
  }
  content += decoder.decode()
  let data
  try { data = JSON.parse(content) } catch { return json({ error: '記録を読み取れません。' }, 400) }
  const { id, inputs } = data ?? {}
  const name = typeof data?.name === 'string' ? data.name.trim().normalize('NFC') : ''
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id) || !/^[\p{L}\p{M}\p{N} _.-]{1,16}$/u.test(name)) {
    return json({ error: '名前は文字・数字・空白・「_ . -」で1〜16文字にしてください。' }, 400)
  }

  const record = await db.prepare('SELECT seed, started_at, name, floors, ticks FROM runs WHERE id = ?').bind(id).first()
  if (!record) return json({ error: 'プレイ記録の有効期限が切れています。' }, 410)
  if (record.floors !== null) return json({ name: record.name, floors: record.floors, ticks: record.ticks })
  const run = replay(record.seed, inputs)
  if (!run || !run.over || run.floor < 2 || run.tick / 60 * 1000 > Date.now() - record.started_at + 3000) {
    return json({ error: 'プレイ記録を検証できませんでした。' }, 422)
  }
  await db.prepare('UPDATE runs SET name = ?, floors = ?, ticks = ? WHERE id = ? AND floors IS NULL')
    .bind(name, run.floor - 1, run.clearTick, id).run()
  const saved = await db.prepare('SELECT name, floors, ticks FROM runs WHERE id = ?').bind(id).first()
  return json(saved, 201)
}

export async function handleRequest(request, env, assets) {
  const { pathname } = new URL(request.url)
  if (pathname.startsWith('/api/')) {
    try {
      if (!env.DB) return json({ error: 'ランキングを準備中です。' }, 503)
      return await api(request, env.DB, pathname)
    } catch (error) {
      console.error('Leaderboard request failed', error)
      return json({ error: 'ランキングに接続できません。時間をおいて再試行してください。' }, 503)
    }
  }
  const asset = assets[pathname === '/' ? '/index.html' : pathname]
  if (!asset || !Array.isArray(asset)) return new Response('Not found', { status: 404 })
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 })
  const [type, content] = asset
  return new Response(request.method === 'HEAD' ? null : content, {
    headers: {
      'Content-Type': type,
      'Cache-Control': type.startsWith('text/html') ? 'no-store' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Permissions-Policy': 'accelerometer=(self), gyroscope=(self)',
      'Content-Security-Policy': "default-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'",
    },
  })
}
