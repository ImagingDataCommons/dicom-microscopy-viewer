/**
 * Static server for the e2e harness. Serves the repository root, so the
 * harness can load this branch's build (dist/), the published baseline build
 * (node_modules/dmv-baseline/dist/) and dicomweb-client.
 *
 * Usage: node e2e/server.mjs [port]
 */
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = normalize(join(dirname(fileURLToPath(import.meta.url)), '..'))
const port = Number(process.argv[2] || process.env.E2E_PORT || 3200)

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.css': 'text/css',
  '.map': 'application/json',
}

createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost')
  let file = normalize(join(root, decodeURIComponent(url.pathname)))
  if (file !== root && !file.startsWith(root + sep)) {
    response.writeHead(403)
    response.end()
    return
  }
  if (existsSync(file) && statSync(file).isDirectory()) {
    file = join(file, 'index.html')
  }
  if (!existsSync(file)) {
    response.writeHead(404)
    response.end()
    return
  }
  response.writeHead(200, {
    'Content-Type': TYPES[extname(file)] || 'application/octet-stream',
    'Cache-Control': 'no-store',
  })
  createReadStream(file).pipe(response)
}).listen(port, '127.0.0.1', () => {
  console.log(`e2e server on http://127.0.0.1:${port}`)
})
