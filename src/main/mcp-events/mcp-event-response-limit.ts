// Bounds what one answer from a server can make this process hold. The client reads a whole JSON body,
// and a stream's message until its blank line, before it looks at either.
import { McpEventError } from './mcp-event-failure'

/** A page of a hundred events at their own limit fits. */
export const MCP_EVENT_MESSAGE_BYTES = 8 * 1024 * 1024

const INVALID_PARAMS_CODE = -32_602
const TOO_LARGE = 'The answer from the server was too large to read.'
/** Not one with a second type after a comma, which the client does not take for a stream. */
const EVENT_STREAM = /^\s*text\/event-stream\s*(?:;[^,]*)?$/i
const LF = 10
const CR = 13

/** What was asked, which decides how the client reads the answer. */
export type McpEventAsked = {
  /** A JSON-RPC request, or a GET. The client reads the stream that answers these message by message;
   *  it reads every other answer whole, whatever type it has. */
  takesStream: boolean
  /** The id of an events request. */
  eventsRequestId: string | number | null
}

/** The same answer, held to the limit: a stream by message, any other in all.
 *
 *  An events request that worked but whose answer is over it is told its cursor is not valid. Asking
 *  again from there would bring the same message; from now it does not, and a subscription it happens
 *  to twice stops. An answer with another status keeps that, since it is what the client goes by, and
 *  loses only its text. */
export async function boundedResponse(
  response: Response,
  { takesStream, eventsRequestId }: McpEventAsked,
  limit = MCP_EVENT_MESSAGE_BYTES
): Promise<Response> {
  const { body, headers, status, statusText } = response
  if (!body) {
    return response
  }
  if (takesStream && status === 200 && EVENT_STREAM.test(headers.get('content-type') ?? '')) {
    const bounded = body.pipeThrough(boundedMessages(eventsRequestId, limit))
    return new Response(bounded, { headers, status, statusText })
  }
  const bytes = await readAtMost(body, limit)
  if (bytes) {
    return new Response(bytes, { headers, status, statusText })
  }
  if (status !== 200) {
    const noted = new Headers(headers)
    noted.set('content-type', 'text/plain')
    return new Response(TOO_LARGE, { headers: noted, status, statusText })
  }
  if (eventsRequestId === null) {
    throw tooLarge()
  }
  return Response.json(refusalOf(eventsRequestId))
}

function tooLarge(): McpEventError {
  return new McpEventError({ kind: 'transient', message: TOO_LARGE })
}

function refusalOf(id: string | number): Record<string, unknown> {
  return {
    jsonrpc: '2.0',
    id,
    error: {
      code: INVALID_PARAMS_CODE,
      message: TOO_LARGE,
      data: { reason: 'cursor_invalid' }
    }
  }
}

async function readAtMost(
  body: ReadableStream<Uint8Array>,
  limit: number
): Promise<Uint8Array<ArrayBuffer> | null> {
  const chunks: Uint8Array[] = []
  let size = 0
  // Leaving the loop early cancels the rest of the body.
  for await (const chunk of body) {
    size += chunk.byteLength
    if (size > limit) {
      return null
    }
    chunks.push(chunk)
  }
  return new Uint8Array(Buffer.concat(chunks))
}

/** Counts bytes from one blank line to the next, whichever line ending the server uses. */
function boundedMessages(
  eventsRequestId: string | number | null,
  limit: number
): TransformStream<Uint8Array, Uint8Array> {
  let message = 0
  let line = 0
  let afterCr = false
  const fits = (chunk: Uint8Array): boolean => {
    for (const byte of chunk) {
      const endsPair = byte === LF && afterCr
      afterCr = byte === CR
      if (endsPair) {
        continue
      }
      message += 1
      if (byte !== LF && byte !== CR) {
        line += 1
      } else {
        message = line === 0 ? 0 : message
        line = 0
      }
      if (message > limit) {
        return false
      }
    }
    return true
  }
  return new TransformStream({
    transform: (chunk, controller) => {
      if (fits(chunk)) {
        controller.enqueue(chunk)
      } else if (eventsRequestId === null) {
        controller.error(tooLarge())
      } else {
        // The blank line ends what was passed on of the message; it is not JSON, so it is dropped.
        const refusal = JSON.stringify(refusalOf(eventsRequestId))
        controller.enqueue(new TextEncoder().encode(`\n\ndata: ${refusal}\n\n`))
        controller.terminate()
      }
    }
  })
}
