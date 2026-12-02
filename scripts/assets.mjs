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
  return Object.fromEntries(entries)
}
