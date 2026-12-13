import { readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, join, resolve } from 'node:path'
import type { Connect, Plugin } from 'vite'
import {
  SAND_DUNE_LOADING_ASSETS,
  buildDevBundlingLoadingHtml,
  extractViteFallbackHeadScripts,
  isViteBundlingFallbackHtml
} from './sand-dune-loading-html'

export {
  DEFAULT_DEV_BUNDLING_SUBTITLE,
  SAND_DUNE_LOADING_ASSETS,
  buildDevBundlingLoadingHtml,
  extractViteFallbackHeadScripts,
  isViteBundlingFallbackHtml,
  type SandDuneLoadingHtmlOptions
} from './sand-dune-loading-html'

const DEFAULT_LOADING_ASSETS_DIR = resolve('src/renderer/public/loading')
const NON_HTML_ASSET_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.jsx',
  '.css',
  '.map',
  '.json',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.svg',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.wasm',
  '.mp4',
  '.webm'
])

function requestPathname(url: string | undefined): string | null {
  try {
    return new URL(url ?? '/', 'http://localhost').pathname
  } catch {
    return null
  }
}

function serveSandDuneAsset(
  assetsDir: string,
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string
): boolean {
  const filename =
    pathname === SAND_DUNE_LOADING_ASSETS.lightPath
      ? SAND_DUNE_LOADING_ASSETS.lightFile
      : pathname === SAND_DUNE_LOADING_ASSETS.darkPath
        ? SAND_DUNE_LOADING_ASSETS.darkFile
        : null
  if (!filename) {
    return false
  }
  let data: Buffer
  try {
    data = readFileSync(join(assetsDir, filename))
  } catch {
    return false
  }
  res.statusCode = 200
  res.setHeader('Content-Type', 'image/jpeg')
  res.setHeader('Content-Length', data.byteLength)
  res.setHeader('Cache-Control', 'public, max-age=3600')
  if (req.method === 'HEAD') {
    res.end()
  } else {
    res.end(data)
  }
  return true
}

function isHtmlCandidatePath(pathname: string): boolean {
  const extension = extname(pathname).toLowerCase()
  return extension === '' || extension === '.html' || !NON_HTML_ASSET_EXTENSIONS.has(extension)
}

function isHtmlContentType(header: number | string | string[] | undefined): boolean {
  if (header === undefined) {
    return true
  }
  const value = Array.isArray(header) ? header.join(',') : String(header)
  return value.toLowerCase().includes('text/html')
}

function decodeHtmlChunk(chunk: unknown): string | null {
  if (typeof chunk === 'string') {
    return chunk
  }
  if (Buffer.isBuffer(chunk)) {
    return chunk.toString('utf8')
  }
  if (chunk instanceof Uint8Array) {
    return Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength).toString('utf8')
  }
  return null
}

export function createDevBundlingLoadingMiddleware(
  assetsDir = DEFAULT_LOADING_ASSETS_DIR
): Connect.NextHandleFunction {
  return function knotportDevBundlingLoadingMiddleware(req, res, next) {
    const pathname = requestPathname(req.url)
    if (!pathname) {
      next()
      return
    }
    if (
      (req.method === 'GET' || req.method === 'HEAD') &&
      serveSandDuneAsset(assetsDir, req, res, pathname)
    ) {
      return
    }
    if (req.method !== 'GET' || !isHtmlCandidatePath(pathname)) {
      next()
      return
    }

    const originalWrite = res.write.bind(res)
    const originalEnd = res.end.bind(res)
    let streamedChunks = false

    const wrappedWrite: ServerResponse['write'] = (
      chunk: unknown,
      encodingOrCallback?: BufferEncoding | ((error: Error | null | undefined) => void),
      callback?: (error: Error | null | undefined) => void
    ): boolean => {
      streamedChunks = true
      if (typeof encodingOrCallback === 'function') {
        return originalWrite(chunk, encodingOrCallback)
      }
      if (encodingOrCallback !== undefined) {
        return originalWrite(chunk, encodingOrCallback, callback)
      }
      return originalWrite(chunk, callback)
    }

    const wrappedEnd: ServerResponse['end'] = (
      chunkOrCb?: unknown,
      encodingOrCb?: BufferEncoding | (() => void),
      cb?: () => void
    ): ServerResponse => {
      res.write = originalWrite
      res.end = originalEnd
      if (!streamedChunks && chunkOrCb !== undefined && typeof chunkOrCb !== 'function') {
        if (isHtmlContentType(res.getHeader('content-type'))) {
          const html = decodeHtmlChunk(chunkOrCb)
          if (html !== null && isViteBundlingFallbackHtml(html)) {
            const replacement = Buffer.from(
              buildDevBundlingLoadingHtml({
                headScripts: extractViteFallbackHeadScripts(html)
              }),
              'utf8'
            )
            res.removeHeader('etag')
            res.removeHeader('content-length')
            res.setHeader('Content-Type', 'text/html; charset=utf-8')
            res.setHeader('Cache-Control', 'no-store')
            const callback = typeof encodingOrCb === 'function' ? encodingOrCb : cb
            return callback ? originalEnd(replacement, callback) : originalEnd(replacement)
          }
        }
      }
      if (typeof chunkOrCb === 'function') {
        return originalEnd(chunkOrCb as () => void)
      }
      if (typeof encodingOrCb === 'function') {
        return originalEnd(chunkOrCb, encodingOrCb)
      }
      if (encodingOrCb !== undefined) {
        return originalEnd(chunkOrCb, encodingOrCb, cb)
      }
      return originalEnd(chunkOrCb)
    }

    res.write = wrappedWrite
    res.end = wrappedEnd
    next()
  }
}

export function createDevBundlingLoadingScreenPlugin(
  assetsDir = DEFAULT_LOADING_ASSETS_DIR
): Plugin {
  return {
    name: 'knotport-dev-bundling-loading-screen',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(createDevBundlingLoadingMiddleware(assetsDir))
    }
  }
}
