// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { BotGroup } from '../../../../shared/bots/bot-group-record-schema'
import type { BotGroupTranscript } from '../../../../shared/bots/bot-group-transcript'
import { useBotGroupTranscript } from './use-bot-group-transcript'

type Held = { resolve: (page: BotGroupTranscript) => void; reject: (error: unknown) => void }
const reads = vi.hoisted((): Held[] => [])
const changed = vi.hoisted((): { listener: null | ((host: string, scope: undefined) => void) } => ({
  listener: null
}))

vi.mock('@/lib/bot-group-rpc', () => ({
  callBotGroupRpc: () =>
    new Promise<BotGroupTranscript>((resolve, reject) => {
      reads.push({ resolve, reject })
    })
}))
vi.mock('@/lib/bots-changed-window-event', () => ({
  onBotsChanged: (listener: (host: string, scope: undefined) => void) => {
    changed.listener = listener
    return () => {
      changed.listener = null
    }
  }
}))

const group: BotGroup = {
  id: 'group',
  name: 'Release crew',
  hostId: 'local',
  revision: 1,
  createdAt: 1,
  folder: 'release-crew',
  folderWorkspaceId: 'workspace',
  speaking: 'when_mentioned',
  members: [{ botId: 'a', sessionId: 'room-a' }]
}
const page: BotGroupTranscript = { group, messages: [], hasEarlier: false }

afterEach(() => {
  cleanup()
  reads.length = 0
})

it('keeps a newer answer when an older read of the room fails after it', async () => {
  const setError = vi.fn()
  const { result } = renderHook(() =>
    useBotGroupTranscript({ hostId: 'local', id: 'group' }, undefined, true, setError)
  )
  expect(reads).toHaveLength(1)
  // The host says the room changed while the first read is out, so the room is read again.
  act(() => changed.listener?.('local', undefined))
  expect(reads).toHaveLength(2)
  await act(async () => reads[1].resolve(page))
  expect(result.current.data).toEqual(page)
  expect(result.current.loadError).toBeNull()
  await act(async () => reads[0].reject(new Error('service busy')))
  expect(result.current.loadError).toBeNull()
  expect(result.current.loading).toBe(false)
  expect(setError).not.toHaveBeenCalledWith(expect.any(String))
})

it('says a failure when the newest read fails, even after an older one answered', async () => {
  const setError = vi.fn()
  const { result } = renderHook(() =>
    useBotGroupTranscript({ hostId: 'local', id: 'group' }, undefined, true, setError)
  )
  act(() => changed.listener?.('local', undefined))
  await act(async () => reads[0].resolve(page))
  expect(result.current.loadError).toBeNull()
  await act(async () => reads[1].reject(new Error('service busy')))
  expect(result.current.loadError).toBeInstanceOf(Error)
  expect(setError).toHaveBeenLastCalledWith(expect.any(String))
})
