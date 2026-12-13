import type { IncomingMessage, ServerResponse } from 'node:http'
import { EventEmitter } from 'node:events'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  SAND_DUNE_LOADING_ASSETS,
  buildDevBundlingLoadingHtml,
  createDevBundlingLoadingMiddleware,
  extractViteFallbackHeadScripts,
  isViteBundlingFallbackHtml
} from '../../../build-plugins/dev-bundling-loading-screen'
import { withBundledRendererDev } from '../../../build-plugins/renderer-bundled-dev'

const VITE_FALLBACK_HTML = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <script>globalThis.__vite_is_fallback_page__ = true</script>
  <script type="module">
    const ws = new WebSocket("ws://localhost:5173");
    const literal = "<\\/script>";
    ws.onmessage = () => location.reload();
  </script>
  <style>
    :root { --spinner-accent: #0071e3; }
    .spinner { border-radius: 50%; }
  </style>
</head>
<body>
  <div class="container">
    <h1>Bundling in progress</h1>
    <p>The page will automatically reload when ready.</p>
    <div class="spinner"></div>
  </div>
</body>
</html>
`

type MockResponse = ServerResponse & {
  headersMap: Map<string, number | string | string[]>
  chunks: Buffer[]
  ended: boolean
}

function createMockRequest(url: string, method = 'GET'): IncomingMessage {
  return { url, method, headers: {} } as IncomingMessage
}

function createMockResponse(): MockResponse {
  const emitter = new EventEmitter()
  const headersMap = new Map<string, number | string | string[]>()
  const chunks: Buffer[] = []
  const res = Object.assign(emitter, {
    statusCode: 200,
    headersMap,
    chunks,
    ended: false,
    setHeader(name: string, value: number | string | string[]) {
      headersMap.set(name.toLowerCase(), value)
      return res
    },
    getHeader(name: string) {
      return headersMap.get(name.toLowerCase())
    },
    removeHeader(name: string) {
      headersMap.delete(name.toLowerCase())
    },
    write(chunk: string | Buffer | Uint8Array) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      return true
    },
    end(chunk?: string | Buffer | Uint8Array | (() => void), cb?: () => void) {
      if (chunk !== undefined && typeof chunk !== 'function') {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      }
      res.ended = true
      if (typeof chunk === 'function') {
        chunk()
      } else if (typeof cb === 'function') {
        cb()
      }
      return res
    }
  })
  return res as unknown as MockResponse
}

describe('dev bundling sand dune loading screen', () => {
  it('replaces Vite fallback bundling HTML while preserving HMR auto-reload scripts', () => {
    const middleware = createDevBundlingLoadingMiddleware(resolve('src/renderer/public/loading'))
    const req = createMockRequest('/index.html')
    const res = createMockResponse()
    let nextCalled = false

    middleware(req, res, () => {
      nextCalled = true
      res.setHeader('Content-Type', 'text/html')
      res.setHeader('Etag', 'W/"stale-vite-etag"')
      res.setHeader('Content-Length', Buffer.byteLength(VITE_FALLBACK_HTML))
      res.end(VITE_FALLBACK_HTML)
    })

    expect(nextCalled).toBe(true)
    expect(res.ended).toBe(true)
    expect(res.getHeader('etag')).toBeUndefined()
    expect(res.getHeader('cache-control')).toBe('no-store')

    const body = Buffer.concat(res.chunks).toString('utf8')
    expect(body).toContain(SAND_DUNE_LOADING_ASSETS.lightPath)
    expect(body).toContain(SAND_DUNE_LOADING_ASSETS.darkPath)
    expect(body).toContain('globalThis.__vite_is_fallback_page__ = true')
    expect(body).toContain('new WebSocket("ws://localhost:5173")')
    expect(body).toContain('location.reload()')
    expect(body).toContain('@media (prefers-reduced-motion: reduce)')
    expect(body).toContain('object-fit: cover')
    expect(body).toContain('-webkit-app-region: drag')
    expect(body).toContain('Bundling workspace')
    expect(body).toContain('#f6f2ea')
    expect(body).toContain('#07090e')
    expect(body).toContain('#a68255')
    expect(body).toContain('#f2dfc0')
    expect(body).not.toContain('Bundling in progress')
    expect(body).not.toContain('#0071e3')
    expect(body).not.toContain('Times New Roman')
    expect(body).not.toContain('class="spinner"')
  })

  it('adds a meta refresh fallback when HMR module script is absent', () => {
    const html = buildDevBundlingLoadingHtml({ headScripts: '' })
    expect(html).toContain('<meta http-equiv="refresh" content="1" />')
    expect(isViteBundlingFallbackHtml(VITE_FALLBACK_HTML)).toBe(true)
    expect(extractViteFallbackHeadScripts(VITE_FALLBACK_HTML)).toContain(
      '__vite_is_fallback_page__'
    )
  })

  it('serves both Sand Dune JPEG assets directly during GET and HEAD requests', () => {
    const middleware = createDevBundlingLoadingMiddleware(resolve('src/renderer/public/loading'))

    for (const assetPath of [
      SAND_DUNE_LOADING_ASSETS.lightPath,
      SAND_DUNE_LOADING_ASSETS.darkPath
    ]) {
      const getRes = createMockResponse()
      let nextCalled = false
      middleware(createMockRequest(assetPath, 'GET'), getRes, () => {
        nextCalled = true
      })
      expect(nextCalled).toBe(false)
      expect(getRes.statusCode).toBe(200)
      expect(getRes.getHeader('content-type')).toBe('image/jpeg')
      const bytes = Buffer.concat(getRes.chunks)
      expect(bytes.byteLength).toBeGreaterThan(20_000)
      // JPEG SOI magic bytes (FF D8)
      expect(bytes[0]).toBe(0xff)
      expect(bytes[1]).toBe(0xd8)

      const headRes = createMockResponse()
      middleware(createMockRequest(assetPath, 'HEAD'), headRes, () => {
        nextCalled = true
      })
      expect(headRes.statusCode).toBe(200)
      expect(Buffer.concat(headRes.chunks).byteLength).toBe(0)
      expect(headRes.getHeader('content-length')).toBe(bytes.byteLength)
    }
  })

  it('passes normal HTML, static asset, non-GET, and streamed responses through untouched', () => {
    const middleware = createDevBundlingLoadingMiddleware(resolve('src/renderer/public/loading'))

    const appHtml = '<!doctype html><html><body><div id="root"></div></body></html>'
    const htmlRes = createMockResponse()
    middleware(createMockRequest('/index.html'), htmlRes, () => {
      htmlRes.setHeader('Content-Type', 'text/html')
      htmlRes.setHeader('Etag', 'W/"real-app"')
      htmlRes.end(appHtml)
    })
    expect(Buffer.concat(htmlRes.chunks).toString('utf8')).toBe(appHtml)
    expect(htmlRes.getHeader('etag')).toBe('W/"real-app"')

    const jsPayload = 'console.log("Bundling in progress", "__vite_is_fallback_page__")'
    const jsRes = createMockResponse()
    middleware(createMockRequest('/assets/main.js'), jsRes, () => {
      jsRes.setHeader('Content-Type', 'application/javascript')
      jsRes.end(jsPayload)
    })
    expect(Buffer.concat(jsRes.chunks).toString('utf8')).toBe(jsPayload)

    const streamedRes = createMockResponse()
    middleware(createMockRequest('/stream'), streamedRes, () => {
      streamedRes.setHeader('Content-Type', 'text/html')
      streamedRes.write('<!doctype html>')
      streamedRes.end(VITE_FALLBACK_HTML)
    })
    expect(Buffer.concat(streamedRes.chunks).toString('utf8')).toBe(
      `<!doctype html>${VITE_FALLBACK_HTML}`
    )
  })

  it('registers the dev bundling loading screen plugin when bundled dev is enabled', () => {
    const enabled = withBundledRendererDev({ renderer: { plugins: [] } }, {})
    const pluginNames = (
      enabled.renderer && typeof enabled.renderer === 'object'
        ? (enabled.renderer.plugins ?? [])
        : []
    )
      .flat()
      .map((plugin) =>
        plugin && typeof plugin === 'object' && 'name' in plugin ? plugin.name : ''
      )
    expect(pluginNames).toContain('knotport-dev-bundling-loading-screen')

    const disabled = withBundledRendererDev(
      { renderer: { plugins: [] } },
      { KNOTPORT_DEV_BUNDLED: '0' }
    )
    expect(disabled.renderer).toEqual({ plugins: [] })
  })
})
