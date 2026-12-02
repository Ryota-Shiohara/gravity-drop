import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { loadAssets } from './assets.mjs'

const root = new URL('../', import.meta.url)
const [physics, api, assets] = await Promise.all([
  readFile(new URL('public/physics.js', root), 'utf8'),
  readFile(new URL('worker/index.js', root), 'utf8'),
  loadAssets(),
])
await mkdir(new URL('dist/server/', root), { recursive: true })
const entry = physics + '\n' + api.replace(/^import[^\n]*\n/, '') +
  '\nconst assets = ' + JSON.stringify(assets) +
  '\nexport default { fetch(request, env) { return handleRequest(request, env, assets) } }\n'
await writeFile(new URL('dist/server/index.js', root), entry)
