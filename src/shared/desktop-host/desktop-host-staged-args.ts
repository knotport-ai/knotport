// A desktop-host call whose arguments exceed one inbound frame (a recorded voice message) is
// staged in ordered chunks first, then invoked by reference. Each request stays one sealed frame.
import {
  REMOTE_RUNTIME_MAX_INBOUND_REQUEST_JSON_BYTES,
  REMOTE_RUNTIME_REQUEST_ENVELOPE_RESERVE_BYTES
} from '../remote-runtime/remote-runtime-memory-limits'

/** The largest params JSON one desktopHost request may carry once sealed. */
export const DESKTOP_HOST_MAX_REQUEST_PARAMS_BYTES =
  REMOTE_RUNTIME_MAX_INBOUND_REQUEST_JSON_BYTES - REMOTE_RUNTIME_REQUEST_ENVELOPE_RESERVE_BYTES

/** Bounded by what a handler accepts: transcription caps audio at 22 MiB of base64. */
export const DESKTOP_HOST_MAX_STAGED_ARGS_CHARS = 24 * 1024 * 1024

// Room for `{"uploadId":"<uuid>","offset":<n>,"chunk":` around a chunk's JSON string.
const APPEND_PARAMS_OVERHEAD_BYTES = 128
const MAX_CHUNK_JSON_BYTES = DESKTOP_HOST_MAX_REQUEST_PARAMS_BYTES - APPEND_PARAMS_OVERHEAD_BYTES

const utf8 = new TextEncoder()

export function jsonUtf8Bytes(value: unknown): number {
  return utf8.encode(JSON.stringify(value)).byteLength
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff
}

/**
 * Splits serialized arguments into chunks whose JSON-escaped form fits one request. Base64 audio
 * escapes to itself, so chunks are near the frame budget; escaping-heavy text gets smaller ones.
 */
export function splitDesktopHostStagedArgs(serialized: string): string[] {
  const chunks: string[] = []
  let offset = 0
  let size = MAX_CHUNK_JSON_BYTES
  while (offset < serialized.length) {
    let end = Math.min(serialized.length, offset + size)
    // Keep surrogate pairs whole where possible; an escaped lone half would still round-trip.
    if (
      end < serialized.length &&
      end - offset > 1 &&
      isHighSurrogate(serialized.charCodeAt(end - 1))
    ) {
      end -= 1
    }
    const chunk = serialized.slice(offset, end)
    if (jsonUtf8Bytes(chunk) > MAX_CHUNK_JSON_BYTES && end - offset > 1) {
      size = Math.max(1, Math.floor((end - offset) / 2))
      continue
    }
    chunks.push(chunk)
    offset = end
    size = MAX_CHUNK_JSON_BYTES
  }
  return chunks
}

export type DesktopHostCall = <T>(method: string, params: unknown, timeoutMs?: number) => Promise<T>

/**
 * Invokes a desktop-host channel, staging its arguments first when they would not fit one
 * request. A failed staging is aborted so its slot frees at once.
 */
export async function invokeDesktopHostChannel<T>(
  call: DesktopHostCall,
  channel: string,
  args: unknown[],
  timeoutMs?: number
): Promise<T> {
  const serialized = JSON.stringify(args)
  // `{"channel":…,"args":…}` around the serialized arguments.
  const inlineBytes = utf8.encode(serialized).byteLength + jsonUtf8Bytes(channel) + 32
  if (inlineBytes <= DESKTOP_HOST_MAX_REQUEST_PARAMS_BYTES) {
    return call<T>('desktopHost.invoke', { channel, args }, timeoutMs)
  }
  if (serialized.length > DESKTOP_HOST_MAX_STAGED_ARGS_CHARS) {
    throw new Error('desktop_host_staged_args_too_large')
  }
  const { uploadId } = await call<{ uploadId: string }>('desktopHost.stageArgs.start', {
    length: serialized.length
  })
  try {
    let offset = 0
    for (const chunk of splitDesktopHostStagedArgs(serialized)) {
      await call('desktopHost.stageArgs.append', { uploadId, offset, chunk })
      offset += chunk.length
    }
  } catch (error) {
    void call('desktopHost.stageArgs.abort', { uploadId }).catch(() => undefined)
    throw error
  }
  return call<T>('desktopHost.invoke', { channel, stagedArgsId: uploadId }, timeoutMs)
}
