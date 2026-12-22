import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { WORK_SIGNAL_TTL_MS } from '../../shared/collab/work-signal'
import { WorkSignalStore, type WorkSignalInput } from './work-signal-store'

const input = (paneKey: string, intent = 'Tighten checks'): WorkSignalInput => ({
  projectId: 'p1',
  paneKey,
  sessionId: null,
  address: null,
  worktreeId: 'r1::/w',
  taskId: null,
  label: paneKey,
  intent,
  touching: [],
  assumes: [],
  state: 'editing'
})

describe('WorkSignalStore', () => {
  it('expires a signal two hours after it was last set', () => {
    let now = 1_000
    const store = new WorkSignalStore({ now: () => now })
    store.set(input('a'))
    now += WORK_SIGNAL_TTL_MS - 1
    const renewed = store.set(input('a', 'Still at it'))
    now += WORK_SIGNAL_TTL_MS - 1
    expect(store.list('p1')).toEqual([renewed])
    now += 1
    expect(store.list('p1')).toEqual([])
  })

  it('holds one signal per pane and keeps its id when the pane sets it again', () => {
    const store = new WorkSignalStore()
    const first = store.set(input('a'))
    const second = store.set(input('a', 'Next step'))
    store.set(input('b'))
    expect(second.id).toBe(first.id)
    expect(store.list('p1').map((signal) => signal.intent)).toEqual(['Next step', 'Tighten checks'])
  })

  it('moves a pane that starts work in another Project', () => {
    const onChanged = vi.fn()
    const store = new WorkSignalStore({ onChanged })
    store.set(input('a'))
    store.set({ ...input('a'), projectId: 'p2' })
    expect(store.list('p1')).toEqual([])
    expect(onChanged.mock.calls.flat()).toEqual(['p1', 'p1', 'p2'])
  })

  it('clears only the pane asked for', () => {
    const store = new WorkSignalStore()
    store.set(input('a'))
    store.set(input('b'))
    store.clearPane('a')
    expect(store.list('p1').map((signal) => signal.paneKey)).toEqual(['b'])
    expect(store.clear('p1', 'a')).toBe(false)
    expect(store.clear('p1', 'b')).toBe(true)
  })

  it('writes nothing to disk', () => {
    const dir = mkdtempSync(join(tmpdir(), 'collab-signals-'))
    const previous = process.cwd()
    try {
      process.chdir(dir)
      new WorkSignalStore().set(input('a'))
      expect(readdirSync(dir)).toEqual([])
    } finally {
      process.chdir(previous)
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
