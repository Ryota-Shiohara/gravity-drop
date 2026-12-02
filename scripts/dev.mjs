import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import { readFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { loadAssets } from './assets.mjs'
import { handleRequest } from '../worker/index.js'

const local = new DatabaseSync('.gravity-drop.sqlite')
const sql = await readFile(new URL('../drizzle/0000_runs.sql', import.meta.url), 'utf8')
local.exec(sql.replaceAll(/CREATE (TABLE|INDEX) /g, 'CREATE $1 IF NOT EXISTS '))
const DB = {
  prepare(query) {
    const statement = local.prepare(query)
    const methods = (...args) => ({
      bind: (...values) => methods(...values),
      run: async () => statement.run(...args),
      all: async () => ({ results: statement.all(...args) }),
      first: async () => statement.get(...args) ?? null,
    })
    return methods()
  },
  batch: statements => Promise.all(statements.map(statement => statement.run())),
}
const portIndex = process.argv.indexOf('--port')
const port = Number(process.env.PORT || (portIndex >= 0 && process.argv[portIndex + 1]) || 4173)
createServer(async (incoming, outgoing) => {
  try {
    const init = { method: incoming.method, headers: incoming.headers }
    if (!['GET', 'HEAD'].includes(incoming.method)) {
      init.body = Readable.toWeb(incoming)
      init.duplex = 'half'
    }
    const origin = incoming.headers.origin
    const host = incoming.headers['x-forwarded-host'] || incoming.headers.host
    const protocol = incoming.headers['x-forwarded-proto'] || (origin?.startsWith('https:') ? 'https' : 'http')
    const request = new Request(protocol + '://' + host + incoming.url, init)
    const response = await handleRequest(request, { DB }, await loadAssets())
    outgoing.writeHead(response.status, Object.fromEntries(response.headers))
    if (response.body) Readable.fromWeb(response.body).pipe(outgoing)
    else outgoing.end()
  } catch (error) {
    console.error(error)
    outgoing.writeHead(500).end()
  }
}).listen(port, '0.0.0.0', () => console.log('GRAVITY DROP listening on ' + port))
