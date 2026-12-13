import {
  connect,
  constants,
  sensitiveHeaders,
  type ClientHttp2Session,
  type ClientHttp2Stream,
  type OutgoingHttpHeaders
} from 'node:http2'

export const GITHUB_BROKER_API_ORIGIN = 'https://api.github.com'
let session: ClientHttp2Session | undefined

function githubSession(): ClientHttp2Session {
  if (session && !session.closed && !session.destroyed) {
    return session
  }
  const opened = connect(GITHUB_BROKER_API_ORIGIN, { settings: { enablePush: false } })
  session = opened
  const forget = () => {
    if (session === opened) {
      session = undefined
    }
  }
  opened.on('error', forget)
  opened.on('close', forget)
  opened.on('goaway', forget)
  opened.unref()
  return opened
}

export function prewarmGithubBrokerConnection(): void {
  githubSession()
}

function responseBody(stream: ClientHttp2Stream): ReadableStream<Uint8Array> {
  const chunks = stream[Symbol.asyncIterator]()
  return new ReadableStream({
    async pull(controller) {
      const next = await chunks.next()
      if (next.done) {
        controller.close()
      } else if (Buffer.isBuffer(next.value)) {
        controller.enqueue(next.value)
      } else {
        throw new Error('GitHub returned an invalid HTTP/2 body chunk')
      }
    },
    async cancel() {
      await chunks.return?.()
    }
  })
}

export async function requestGithubBrokerApi(url: string, init: RequestInit): Promise<Response> {
  const target = new URL(url)
  if (target.origin !== GITHUB_BROKER_API_ORIGIN || target.username || target.password) {
    throw new Error('Unexpected GitHub broker upstream')
  }
  if (init.body != null && typeof init.body !== 'string') {
    throw new Error('Invalid GitHub broker request body')
  }
  const { signal } = init
  signal?.throwIfAborted()
  const headers: OutgoingHttpHeaders = {
    ...Object.fromEntries(new Headers(init.headers)),
    ':method': init.method ?? 'GET',
    ':path': target.pathname + target.search,
    'accept-encoding': 'identity',
    [sensitiveHeaders]: ['authorization']
  }
  const body = init.body ?? undefined
  return await new Promise((resolve, reject) => {
    const stream = githubSession().request(headers)
    const abort = () => stream.close(constants.NGHTTP2_CANCEL)
    signal?.addEventListener('abort', abort, { once: true })
    stream.on('error', reject)
    stream.once('close', () => {
      signal?.removeEventListener('abort', abort)
      reject(new Error('GitHub closed the HTTP/2 request'))
    })
    stream.once('response', (responseHeaders) => {
      const status = responseHeaders[':status']
      if (typeof status !== 'number' || status < 200 || status > 599) {
        abort()
        reject(new Error('GitHub returned an invalid HTTP/2 response'))
        return
      }
      const encoding = responseHeaders['content-encoding']
      if (encoding && encoding !== 'identity') {
        abort()
        reject(new Error('GitHub returned an unsupported content encoding'))
        return
      }
      const empty = status === 204 || status === 205 || status === 304
      if (empty) {
        stream.resume()
      }
      resolve(new Response(empty ? null : responseBody(stream), { status }))
    })
    stream.end(body)
  })
}
