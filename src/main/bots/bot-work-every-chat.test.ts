import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import SyncDatabase from '../sqlite/sync-database'
import { BotWorkRecord, type BotTurnAddress, type BotWorkWorker } from './bot-work-record'
import { prepareBotWorkerStart } from './bot-work-start'
import { botWorkStoreFile } from './bot-work-ops'
import { BotWorkStore } from './bot-work-store'
import { BOT_REPORT_TURN_NOTE } from './bot-work-turn-note'
import { workerBotWork } from './bot-work-worker.test-fixture'

const BOT = { id: 'bot-1', folderWorkspaceId: 'home-1' }
const HOME = { sessionId: 'home-chat', workspaceId: folderWorkspaceKey(BOT.folderWorkspaceId) }
const ROOM = { sessionId: 'bot-group-member-1', workspaceId: HOME.workspaceId }
const THREAD = { source: 'slack', externalId: 'T1:C1:1.0' } as const
const CHAT_NAMES: Record<string, string> = {
  'home-chat': 'Home',
  'bot-group-member-1': 'Release room'
}

function worker(dispatchId: string): BotWorkWorker {
  return {
    dispatchId,
    taskId: `task-${dispatchId}`,
    title: `work ${dispatchId}`,
    agent: 'claude',
    state: 'working',
    stopped: false,
    startFailed: false,
    host: 'local',
    hostName: null,
    worktreeId: null,
    startedAt: 1,
    settledAt: null
  }
}

describe('the work record across a bot chats', () => {
  const dirs: string[] = []
  const opened: { dispose: () => void }[] = []
  afterEach(() => {
    for (const store of opened.splice(0)) {
      store.dispose()
    }
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  function storePath(): string {
    const dir = mkdtempSync(join(tmpdir(), 'bot-work-chat-'))
    dirs.push(dir)
    return botWorkStoreFile(dir)
  }

  function setup(connectorTurn: BotTurnAddress | null = null) {
    const work = workerBotWork(storePath())
    opened.push(work)
    const store = work.store
    const states = new Map<string, BotWorkWorker['state']>()
    const record = new BotWorkRecord({
      store: () => store,
      workers: async (ids) =>
        new Map(ids.map((id) => [id, { ...worker(id), state: states.get(id) ?? 'working' }])),
      workspaces: () => async () => null,
      conversationTitle: (address) =>
        address.source === 'chat' ? (CHAT_NAMES[address.externalId] ?? null) : 'Slack thread',
      turnAddress: async (_sessionId, message) =>
        message.origin === 'connector' ? connectorTurn : null,
      bringsReport: (_sessionId, { from }) => from !== undefined
    })
    const start = async (
      caller: { sessionId: string; workspaceId: string },
      dispatchId: string
    ): Promise<void> => {
      prepareBotWorkerStart(
        { bots: { list: () => [BOT] }, botWork: record, hostOf: () => 'local' },
        caller
      )({ taskId: `task-${dispatchId}`, dispatchId })
      await vi.waitFor(async () =>
        expect((await store.liveRows()).some((row) => row.dispatchId === dispatchId)).toBe(true)
      )
    }
    return { store, record, start, states }
  }

  it('lists a worker started from the Home chat under that chat, with no reply address', async () => {
    const { store, record, start } = setup()
    record.handedOver(HOME.sessionId, {})
    await start(HOME, 'd-home')

    expect((await store.liveRows('bot-1'))[0]).toMatchObject({
      address: { source: 'chat', externalId: HOME.sessionId },
      askedInApp: true
    })
    expect(await record.list('bot-1')).toMatchObject([
      { dispatchId: 'd-home', source: { source: 'app', title: 'Home' } }
    ])
    // The chat's turn still names no conversation: no follow-up note, nothing to reply to.
    expect(await record.turnNote(HOME.sessionId, {})).toBeNull()
  })

  it("names the chat's own running workers on its later turns, never another chat's", async () => {
    const { record, start, states } = setup()
    expect(await record.turnNote(HOME.sessionId, {}, 'bot-1')).toBeNull()
    await start(HOME, 'd-paper')
    await start(HOME, 'd-site')
    await start(ROOM, 'd-room')
    const note = await record.turnNote(HOME.sessionId, {}, 'bot-1')
    expect(note).toContain('- worker "work d-paper" (claude), still working')
    expect(note).toContain('orchestration send --to dispatch:d-paper`')
    expect(note).toContain('orchestration send --to dispatch:d-site`')
    expect(note).not.toContain('d-room')
    // A finished one takes no follow-up from the note.
    states.set('d-paper', 'completed')
    expect(await record.turnNote(HOME.sessionId, {}, 'bot-1')).not.toContain('d-paper')
    states.set('d-site', 'stopped')
    expect(await record.turnNote(HOME.sessionId, {}, 'bot-1')).toBeNull()
  })

  it('asks for the result first in the turn a report opens, beside the workers still running', async () => {
    const { record, start } = setup()
    const mail = { from: { kind: 'agent', senders: [], orchestration: null } } as const
    expect(await record.turnNote(HOME.sessionId, mail, 'bot-1')).toBe(BOT_REPORT_TURN_NOTE)
    await start(HOME, 'd-site')
    const both = (await record.turnNote(HOME.sessionId, mail, 'bot-1')) ?? ''
    expect(both).toContain('dispatch:d-site')
    expect(both.endsWith(`\n${BOT_REPORT_TURN_NOTE}`)).toBe(true)
  })

  it('lists a worker started from a group room member chat', async () => {
    const { record, start } = setup()
    await start(ROOM, 'd-room')
    expect(await record.list('bot-1')).toMatchObject([
      { dispatchId: 'd-room', source: { source: 'app', title: 'Release room' } }
    ])
  })

  it('records a connector turn under its thread exactly as before', async () => {
    const turn = { botId: 'bot-1', address: THREAD }
    const { store, record, start } = setup(turn)
    record.handedOver(HOME.sessionId, { origin: 'connector' })
    await start(HOME, 'd-slack')

    expect(await store.liveRows('bot-1')).toMatchObject([
      { address: THREAD, askedInApp: false, current: true, dispatchId: 'd-slack' }
    ])
    expect(await record.list('bot-1')).toMatchObject([
      { source: { source: 'slack', title: 'Slack thread' } }
    ])
    expect(await record.turnNote(HOME.sessionId, { origin: 'connector' })).toContain(
      'dispatch:d-slack'
    )
  })

  // Builds before chat rows read with the same rowOf, whose source list lacks 'chat': liveRows skips
  // unknown sources, while deleting a bot hard-deletes all rows owned by that bot and preserves other bots' rows.
  it('skips unknown sources on read and hard-deletes only the deleted bot rows on forgetBot', async () => {
    const path = storePath()
    BotWorkStore.open(path).dispose()
    const raw = new SyncDatabase(path)
    raw.exec(`INSERT INTO bot_work (id, bot_id, source, external_id, generation, task_id,
        dispatch_id, host, created_at) VALUES
        ('later-deleted', 'bot-1', 'later-source', 'x', 1, 't1', 'd1', 'local', 1),
        ('later-kept', 'bot-2', 'later-source', 'y', 1, 't2', 'd2', 'local', 1)`)
    raw.close()

    const work = workerBotWork(path)
    try {
      const store = work.store
      const record = new BotWorkRecord({
        store: () => store,
        workers: async (ids) => new Map(ids.map((id) => [id, worker(id)])),
        workspaces: () => async () => null,
        conversationTitle: () => null,
        turnAddress: async () => null
      })
      expect(await store.liveRows()).toEqual([])
      await record.forgetBot('bot-1')
    } finally {
      // Closed before the raw read below.
      work.dispose()
    }

    const check = new SyncDatabase(path)
    expect(check.prepare('SELECT id, closed_at FROM bot_work ORDER BY id').all()).toEqual([
      { id: 'later-kept', closed_at: null }
    ])
    check.close()
  })
})
