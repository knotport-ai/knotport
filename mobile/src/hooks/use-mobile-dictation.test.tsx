import { createElement } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  DictationCapture,
  DictationCaptureChunk,
  DictationCaptureOpen
} from '../platform/audio-capture/dictation-capture-contract'
import type { OnDeviceSpeech } from '../platform/speech/on-device-speech-contract'
import type {
  BridgeSpeechFailure,
  DictationEnginePreference
} from '../mobile-web-shell/bridge/native-capabilities/bridge-speech-verbs'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import type { RpcResponse } from '../transport/rpc/rpc-wire-types'
import type { ConnectionState } from '../transport/connection/connection-state'
import type { UseMobileDictationResult } from './mobile-dictation-session-state'
import { useMobileDictation } from './use-mobile-dictation'

// The phone's microphone and recognizer are the seams; everything between them and the mic button is real.
const seams = vi.hoisted(() => {
  const state: { capture: DictationCapture | null; speech: OnDeviceSpeech | null } = {
    capture: null,
    speech: null
  }
  return state
})

vi.mock('react-native', () => ({
  AppState: { addEventListener: () => ({ remove: () => {} }) }
}))
vi.mock('expo-localization', () => ({
  getLocales: () => [{ languageCode: 'en', languageTag: 'en-US' }]
}))
vi.mock('../platform/audio-capture/dictation-capture', () => ({
  useDictationCapture: () => seams.capture
}))
vi.mock('../platform/speech/on-device-speech', () => ({
  useOnDeviceSpeech: () => seams.speech
}))

type FakeCapture = {
  capture: DictationCapture
  calls: { open: number; begin: number; end: number }
  hear: (bytes: number) => void
}

function fakeCapture(opens: DictationCaptureOpen[] = []): FakeCapture {
  const calls = { open: 0, begin: 0, end: 0 }
  const chunkHandlers = new Set<(chunk: DictationCaptureChunk) => void>()
  const capture: DictationCapture = {
    open: async () => {
      calls.open += 1
      return opens.shift() ?? { ok: true }
    },
    begin: () => {
      calls.begin += 1
      return true
    },
    end: async () => {
      calls.end += 1
    },
    release: () => {},
    onChunk: (handler) => {
      chunkHandlers.add(handler)
      return { remove: () => chunkHandlers.delete(handler) }
    },
    onInterruption: () => ({ remove: () => {} })
  }
  const hear = (bytes: number) => {
    for (const handler of chunkHandlers) {
      handler({ data: new Uint8Array(bytes), droppedBytes: 0 })
    }
  }
  return { capture, calls, hear }
}

type FakeSpeech = {
  speech: OnDeviceSpeech
  calls: { start: number; cancel: number }
  // The live session dies with this reason on its next read.
  fail: (failure: BridgeSpeechFailure) => void
}

function fakeSpeech(preference: DictationEnginePreference): FakeSpeech {
  const calls = { start: 0, cancel: 0 }
  let failure: BridgeSpeechFailure | null = null
  const speech: OnDeviceSpeech = {
    status: async () => ({ status: 'ready', locale: 'en-US', preference }),
    start: async () => {
      calls.start += 1
      failure = null
      return { started: true, locale: 'en-US', reason: null }
    },
    read: async () => ({ revision: 1, committed: 'hello', tentative: '', failure }),
    finish: async () => ({ text: failure === null ? 'hello' : null, failure }),
    cancel: () => {
      calls.cancel += 1
    }
  }
  return {
    speech,
    calls,
    fail: (next) => {
      failure = next
    }
  }
}

// A computer that hears a replay and answers with its own text.
function fakeComputer(): {
  client: RpcClient
  methods: string[]
  setState: (s: ConnectionState) => void
} {
  const methods: string[] = []
  let state: ConnectionState = 'connected'
  const reply = (id: string, result: unknown): RpcResponse => ({ id, ok: true, result })
  const client: RpcClient = {
    sendRequest: async (method) => {
      methods.push(method)
      const id = `r${methods.length}`
      if (method === 'speech.dictation.finish') {
        return reply(id, { text: 'hello from the computer' })
      }
      return reply(id, {})
    },
    subscribe: () => () => {},
    updateTerminalSubscriptionViewport: () => {},
    getState: () => state,
    getReconnectAttempt: () => 0,
    getLastConnectedAt: () => null,
    onStateChange: () => () => {},
    notifyForeground: () => {},
    close: () => {}
  }
  return {
    client,
    methods,
    setState: (next) => {
      state = next
    }
  }
}

type Mounted = {
  current: () => UseMobileDictationResult
  transcripts: string[]
  errors: { message: string; kept: boolean }[]
}

let tree: ReactTestRenderer | null = null

function mount(client: RpcClient | null): Mounted {
  const transcripts: string[] = []
  const errors: { message: string; kept: boolean }[] = []
  let latest: UseMobileDictationResult | null = null
  function Probe() {
    latest = useMobileDictation({
      client,
      enabled: true,
      onTranscript: (text) => transcripts.push(text),
      onError: (error, { kept }) => errors.push({ message: error.message, kept })
    })
    return null
  }
  act(() => {
    tree = create(createElement(Probe))
  })
  return {
    current: () => {
      if (latest === null) {
        throw new Error('The hook has not rendered')
      }
      return latest
    },
    transcripts,
    errors
  }
}

// Lets the recognizer's read poll (every 150 ms) and the promises behind it settle.
async function settle(ms = 400): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

// What the mic button draws: ■ while starting or recording, the spinner while finishing, else the mic.
function micFace(dictation: UseMobileDictationResult): 'stop' | 'spinner' | 'mic' {
  if (dictation.isStarting || dictation.isRecording) {
    return 'stop'
  }
  return dictation.isProcessing ? 'spinner' : 'mic'
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
})

afterEach(() => {
  if (tree) {
    const mounted = tree
    act(() => mounted.unmount())
    tree = null
  }
  seams.capture = null
  seams.speech = null
  vi.useRealTimers()
})

describe('useMobileDictation after a failure', () => {
  it('a refused microphone leaves the mic button, says where to allow it, and the next tap records', async () => {
    const mic = fakeCapture([{ ok: false, reason: 'permission-denied' }])
    const phone = fakeSpeech('phone')
    seams.capture = mic.capture
    seams.speech = phone.speech
    const dictation = mount(null)

    let refusal: unknown = null
    await act(async () => {
      await dictation
        .current()
        .start()
        .catch((err: unknown) => {
          refusal = err
        })
    })
    expect(refusal).toBeInstanceOf(Error)
    expect(String(refusal)).toContain('Allow Microphone for Knotport in Settings')
    expect(dictation.current().status).toBe('idle')
    expect(micFace(dictation.current())).toBe('mic')
    // The recognizer armed for that tap stops listening; the microphone never began.
    expect(phone.calls.cancel).toBeGreaterThan(0)
    expect(mic.calls.begin).toBe(0)

    await act(() => dictation.current().start())
    expect(dictation.current().status).toBe('recording')
    expect(micFace(dictation.current())).toBe('stop')
    expect(mic.calls.begin).toBe(1)
  })

  it('a phone recognizer that dies mid-dictation clears ■, releases the mic and can record again', async () => {
    const mic = fakeCapture()
    const phone = fakeSpeech('phone')
    seams.capture = mic.capture
    seams.speech = phone.speech
    const dictation = mount(null)

    await act(() => dictation.current().start())
    expect(micFace(dictation.current())).toBe('stop')

    phone.fail('permission-denied')
    await settle()

    const failed = dictation.current()
    expect(failed.status).toBe('error')
    expect(micFace(failed)).toBe('mic')
    expect(failed.error).toContain('speech recognition')
    expect(failed.error).toContain('Settings')
    // This phone never sends audio to the computer, so nothing is kept for Retry.
    expect(failed.failure).toBeNull()
    expect(dictation.errors).toEqual([{ message: failed.error, kept: false }])
    expect(mic.calls.end).toBeGreaterThan(0)
    expect(phone.calls.cancel).toBeGreaterThan(0)

    await act(() => dictation.current().start())
    expect(dictation.current().status).toBe('recording')
    expect(dictation.current().error).toBeNull()
    expect(micFace(dictation.current())).toBe('stop')
    expect(phone.calls.start).toBe(2)
  })

  it('Automatic keeps a failed recording while offline, and Retry finishes it on the computer', async () => {
    const mic = fakeCapture()
    const phone = fakeSpeech('automatic')
    const computer = fakeComputer()
    seams.capture = mic.capture
    seams.speech = phone.speech
    const dictation = mount(computer.client)

    await act(() => dictation.current().start())
    expect(micFace(dictation.current())).toBe('stop')
    act(() => mic.hear(3200))

    computer.setState('disconnected')
    phone.fail('failed')
    await settle()

    const kept = dictation.current()
    expect(micFace(kept)).toBe('mic')
    expect(kept.failure).toEqual({ message: kept.error, offline: true })
    expect(dictation.errors.at(-1)?.kept).toBe(true)
    expect(mic.calls.end).toBeGreaterThan(0)
    expect(computer.methods).not.toContain('speech.dictation.start')

    computer.setState('connected')
    await act(() => dictation.current().retry())
    await settle()

    expect(computer.methods).toContain('speech.dictation.start')
    expect(computer.methods).toContain('speech.dictation.chunk')
    expect(computer.methods).toContain('speech.dictation.finish')
    expect(dictation.transcripts).toEqual(['hello from the computer'])
    expect(dictation.current().status).toBe('idle')
    expect(dictation.current().failure).toBeNull()
    expect(micFace(dictation.current())).toBe('mic')
  })
})
