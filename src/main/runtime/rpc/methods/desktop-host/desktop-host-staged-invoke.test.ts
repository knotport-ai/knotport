import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { eraseRpcMethods } from '../../core'
import { getCompiledSchema } from '../../../../schema-validation/zod-schema-compilation'
import {
  REMOTE_RUNTIME_MAX_INBOUND_FRAME_BYTES,
  REMOTE_RUNTIME_MAX_SEALING_OVERHEAD_BYTES,
  REMOTE_RUNTIME_REQUEST_ENVELOPE_RESERVE_BYTES
} from '../../../../../shared/remote-runtime/remote-runtime-memory-limits'
import {
  invokeDesktopHostChannel,
  jsonUtf8Bytes,
  type DesktopHostCall
} from '../../../../../shared/desktop-host/desktop-host-staged-args'
import {
  DesktopIpcHost,
  installDesktopIpcHost
} from '../../../../knotportd/desktop-host/desktop-ipc-host'
import { DESKTOP_HOST_METHODS } from './desktop-host-methods'

const methods = new Map(
  eraseRpcMethods(DESKTOP_HOST_METHODS).map((method) => [method.name, method])
)

/** The sealed frame a request becomes: base64 of the request JSON plus nonce, MAC and header. */
function sealedFrameBytes(params: unknown): number {
  const requestJsonBytes =
    jsonUtf8Bytes(params) +
    REMOTE_RUNTIME_REQUEST_ENVELOPE_RESERVE_BYTES +
    REMOTE_RUNTIME_MAX_SEALING_OVERHEAD_BYTES
  return Math.ceil(requestJsonBytes / 3) * 4
}

/** Dispatches like the RPC server: validates params, then runs the handler for one connection. */
function windowCall(connectionId: string, frames: number[]): DesktopHostCall {
  return async <T>(name: string, params: unknown) => {
    frames.push(sealedFrameBytes(params))
    const method = methods.get(name)!
    const parsed = getCompiledSchema(method.params!).safeParse(params)
    if (!parsed.success) {
      throw new Error(`invalid params for ${name}`)
    }
    return (await method.handler(parsed.data, { connectionId } as never, undefined as never)) as T
  }
}

// A WAV of 16 kHz mono 16-bit speech, as the composer records it, base64-encoded.
function recordedClip(seconds: number): string {
  const wav = Buffer.alloc(44 + seconds * 16_000 * 2)
  for (let index = 44; index < wav.length; index += 1) {
    wav[index] = (index * 31) & 0xff
  }
  return wav.toString('base64')
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

// voice:transcribeAudio carries the whole clip; one inbound frame holds at most 1 MiB once sealed.
describe('desktop host staged invoke', () => {
  afterEach(() => installDesktopIpcHost(null))

  it.each([
    { seconds: 60, base64Length: 2_560_060 },
    { seconds: 300, base64Length: 12_800_060 }
  ])('delivers a $seconds-second clip with every request inside one frame', async (clip) => {
    const host = new DesktopIpcHost()
    let received: { audioBase64: string; mimeType: string } | null = null
    host.handle('voice:transcribeAudio', (_event, input: typeof received) => {
      received = input
      return { text: 'transcribed' }
    })
    installDesktopIpcHost(host)
    const audioBase64 = recordedClip(clip.seconds)
    expect(audioBase64).toHaveLength(clip.base64Length)
    const frames: number[] = []

    const result = await invokeDesktopHostChannel(
      windowCall('window', frames),
      'voice:transcribeAudio',
      [{ audioBase64, mimeType: 'audio/wav' }]
    )

    expect(result).toEqual({ text: 'transcribed' })
    expect(received!.mimeType).toBe('audio/wav')
    expect(sha256(received!.audioBase64)).toBe(sha256(audioBase64))
    expect(frames.length).toBeGreaterThan(2)
    expect(Math.max(...frames)).toBeLessThanOrEqual(REMOTE_RUNTIME_MAX_INBOUND_FRAME_BYTES)
  })

  it('keeps small calls inline and staged arguments to the connection that sent them', async () => {
    const host = new DesktopIpcHost()
    host.handle('echo:args', (_event, ...args: unknown[]) => args)
    installDesktopIpcHost(host)
    const frames: number[] = []
    await expect(
      invokeDesktopHostChannel(windowCall('window', frames), 'echo:args', ['small'])
    ).resolves.toEqual(['small'])
    expect(frames).toHaveLength(1)

    const call = windowCall('window', [])
    const staged = JSON.stringify(['staged'])
    const { uploadId } = await call<{ uploadId: string }>('desktopHost.stageArgs.start', {
      length: staged.length
    })
    await call('desktopHost.stageArgs.append', { uploadId, offset: 0, chunk: staged })
    await expect(
      windowCall('other-window', [])('desktopHost.invoke', {
        channel: 'echo:args',
        stagedArgsId: uploadId
      })
    ).rejects.toThrow('desktop_host_staged_args_not_found')
  })

  it('refuses arguments beyond what a handler accepts before sending any chunk', async () => {
    const frames: number[] = []
    await expect(
      invokeDesktopHostChannel(windowCall('window', frames), 'voice:transcribeAudio', [
        { audioBase64: 'A'.repeat(25 * 1024 * 1024) }
      ])
    ).rejects.toThrow('desktop_host_staged_args_too_large')
    expect(frames).toHaveLength(0)
  })
})
