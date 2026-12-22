// Shared e2e helpers: static server for dist/ and a result recorder.
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { extname, join, normalize, resolve } from 'node:path'

export const DIST = resolve(process.cwd(), process.env.E2E_DIST || 'dist')

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
}

/** With E2E_ORIGIN set (NV-260: the running container) the tests use that server instead of serving dist/ here. */
export async function startServer(dist = DIST) {
  if (process.env.E2E_ORIGIN) return { server: { close() {} }, origin: process.env.E2E_ORIGIN }
  await stat(join(dist, 'index.html')) // fail fast when build is missing
  const server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    let file = normalize(join(dist, decodeURIComponent(url.pathname)))
    if (!file.startsWith(dist)) {
      res.writeHead(403).end()
      return
    }
    try {
      if (!(await stat(file)).isFile()) throw new Error('not a file')
    } catch {
      file = join(dist, 'index.html') // SPA fallback
    }
    const body = await readFile(file)
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' })
    res.end(body)
  })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  return { server, origin: `http://127.0.0.1:${server.address().port}` }
}

export function recorder() {
  const results = []
  const record = (name, passed, detail) => {
    results.push(detail === undefined ? { name, passed: !!passed } : { name, passed: !!passed, detail })
    return !!passed
  }
  const finish = () => {
    console.log(JSON.stringify(results, null, 2))
    const failed = results.filter((r) => !r.passed)
    console.log(`\n${results.length - failed.length}/${results.length} passed`)
    if (failed.length) console.log('FAILED:\n' + failed.map((f) => `- ${f.name}${f.detail !== undefined ? ' :: ' + JSON.stringify(f.detail) : ''}`).join('\n'))
    if (failed.length || results.length === 0) process.exitCode = 1
  }
  return { results, record, finish }
}

export const near = (a, b, tol) => Math.abs(a - b) <= tol
