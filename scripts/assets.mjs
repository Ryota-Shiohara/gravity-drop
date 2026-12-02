import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

export async function loadAssets() {
  const files = {
    'index.html': 'text/html',
    'style.css': 'text/css',
    'game.js': 'text/javascript',
    'physics.js': 'text/javascript',
    'tilt.js': 'text/javascript',
  }
  const entries = await Promise.all(Object.entries(files).map(async ([name, type]) => {
    const contents = await readFile(new URL('../public/' + name, import.meta.url), 'utf8')
    return ['/' + name, [type + '; charset=utf-8', contents]]
  }))
  const version = createHash('sha256').update(JSON.stringify(entries)).digest('hex').slice(0, 12)
  for (const [path, asset] of entries) {
    if (path === '/index.html') {
      asset[1] = asset[1].replace(/(href|src)="(\/(?:style\.css|game\.js))"/g, '$1="$2?v=' + version + '"')
    } else if (path.endsWith('.js')) {
      asset[1] = asset[1].replace(/from '(\.\/[a-z-]+\.js)'/g, "from '$1?v=" + version + "'")
    }
  }
  return Object.fromEntries(entries)
}
