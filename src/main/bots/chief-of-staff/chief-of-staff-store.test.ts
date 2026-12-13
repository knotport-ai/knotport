import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ChiefOfStaffStore } from './chief-of-staff-store'

describe('ChiefOfStaffStore (SQLite)', () => {
  const tempDirs: string[] = []
  const stores: ChiefOfStaffStore[] = []

  const openStore = (dbPath = ':memory:'): ChiefOfStaffStore => {
    const store = new ChiefOfStaffStore(dbPath)
    stores.push(store)
    return store
  }

  afterEach(() => {
    for (const store of stores.splice(0)) {
      store.close()
    }
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('persists watermarks across reopens and prunes seen keys to the configured bound', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cos-store-'))
    tempDirs.push(dir)
    const dbPath = join(dir, 'chief-of-staff.sqlite')

    const first = new ChiefOfStaffStore(dbPath)
    expect(first.getWatermark('cos-1')).toBeNull()

    const wm1 = first.advanceWatermark({
      botId: 'cos-1',
      seenKeys: ['k1', 'k2', 'k3'],
      at: 10_000,
      maxSeenKeys: 4
    })
    expect(wm1.lastSweepAt).toBe(10_000)
    expect(wm1.seenEventKeys).toEqual(['k1', 'k2', 'k3'])

    const wm2 = first.advanceWatermark({
      botId: 'cos-1',
      seenKeys: ['k2', 'k4', 'k5'],
      at: 20_000,
      maxSeenKeys: 4
    })
    expect(wm2.lastSweepAt).toBe(20_000)
    expect(wm2.seenEventKeys).toEqual(['k3', 'k2', 'k4', 'k5'])
    first.close()

    const reopened = openStore(dbPath)
    const loaded = reopened.getWatermark('cos-1')
    expect(loaded).not.toBeNull()
    expect(loaded!.lastSweepAt).toBe(20_000)
    expect(loaded!.seenEventKeys).toEqual(['k3', 'k2', 'k4', 'k5'])
  })

  it('creates, queries, updates, and reconciles tracked delegations', () => {
    const store = openStore()
    const d1 = store.createDelegation({
      cosBotId: 'tomorrow',
      targetBotId: 'devbot',
      targetBotName: 'DevBot',
      targetChatId: 'chat-1',
      targetItemNumber: 42,
      messageId: 'msg-1',
      delegationType: 'handoff',
      subject: 'Fix flaky CI test',
      briefSummary: 'Investigate and fix timeout in auth suite.',
      now: 1_000
    })
    const d2 = store.createDelegation({
      cosBotId: 'tomorrow',
      targetBotId: 'releasebot',
      targetBotName: 'ReleaseBot',
      delegationType: 'question',
      subject: 'Release readiness',
      briefSummary: 'Are release notes ready for v1.5?',
      now: 2_000
    })

    expect(store.listDelegations({ cosBotId: 'tomorrow' }).map((d) => d.id)).toEqual([d2.id, d1.id])
    expect(store.listDelegations({ cosBotId: 'tomorrow', status: 'sent' })).toHaveLength(2)

    const updated = store.reconcileDelegations(
      'tomorrow',
      (del) => {
        if (del.id === d1.id) {
          return { status: 'completed' }
        }
        if (del.id === d2.id) {
          return { status: 'needs_you', targetItemNumber: 88 }
        }
        return null
      },
      5_000
    )

    expect(updated).toHaveLength(2)
    const loaded1 = store.getDelegation(d1.id)!
    expect(loaded1.status).toBe('completed')
    expect(loaded1.settledAt).toBe(5_000)

    const loaded2 = store.getDelegation(d2.id)!
    expect(loaded2.status).toBe('needs_you')
    expect(loaded2.targetItemNumber).toBe(88)
    expect(loaded2.settledAt).toBeNull()

    // Already settled delegations are not touched again by reconciliation.
    const secondPass = store.reconcileDelegations('tomorrow', () => ({ status: 'failed' }), 9_000)
    expect(secondPass.map((d) => d.id)).toEqual([d2.id])
    expect(store.getDelegation(d1.id)!.status).toBe('completed')
    expect(store.getDelegation(d2.id)!.status).toBe('failed')
    expect(store.getDelegation(d2.id)!.settledAt).toBe(9_000)
  })

  it('cleans up bot watermarks and delegations on deleteBotData', () => {
    const store = openStore()
    store.advanceWatermark({ botId: 'tomorrow', seenKeys: ['e1'], at: 1_000 })
    store.createDelegation({
      cosBotId: 'tomorrow',
      targetBotId: 'devbot',
      targetBotName: 'DevBot',
      delegationType: 'handoff',
      subject: 'Cleanup check',
      briefSummary: 'Test cleanup',
      now: 1_000
    })
    store.deleteBotData('tomorrow')
    expect(store.getWatermark('tomorrow')).toBeNull()
    expect(store.listDelegations({ cosBotId: 'tomorrow' })).toEqual([])
  })
})
