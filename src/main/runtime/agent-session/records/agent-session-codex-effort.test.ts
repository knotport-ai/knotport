import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { agentSessionConversationView } from '../../../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '../../../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { agentSessionStoreRowChanges } from '../../../native-chat/agent-session-journal/journal-writer-store-row-changes'
import { writeAgentSessionStoreRowsWithEffortRecovery } from './agent-session-effort-recovery-storage'
import {
  applyAgentSessionRecordCommand,
  type AgentSessionRecordCommand
} from './agent-session-record-command'
import { loadAgentSessionStoreRows } from './agent-session-record-rows'
import {
  readPersistedTestAgentSessionStore,
  seedTestAgentSessionRecordStore,
  withTestAgentSessionDatabase
} from './agent-session-record-store-persistence.test-fixture'
import {
  closeTestAgentSessionDatabase,
  openTestAgentSessionDatabase
} from './agent-session-record-store-test-harness'

it('reloads a model switch without replaying the other model’s effort', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codex-effort-'))
  try {
    const initial: AgentSessionRecord = {
      ...agentSessionRecordFixture(
        agentSessionLeaseFixture({
          claimStatus: 'released',
          ownerProcess: null,
          provenHandleLinkId: null
        })
      ),
      provider: 'codex',
      providerHandleChain: [],
      accountHome: { variable: 'CODEX_HOME', path: join(dir, 'fake-a') },
      options: { model: 'fixture-a', effort: 'persistent', interactionMode: 'default' }
    }
    const save = async (record: AgentSessionRecord): Promise<void> =>
      withTestAgentSessionDatabase(dir, (db) => {
        const before = loadAgentSessionStoreRows(db)
        const records = new Map(before.records).set(record.sessionId, record)
        const writes = agentSessionStoreRowChanges(before, { ...before, records })
        if (!writes) {
          throw new Error('expected a changed session record')
        }
        db.exec('BEGIN IMMEDIATE')
        try {
          writeAgentSessionStoreRowsWithEffortRecovery(db, writes)
          db.exec('COMMIT')
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
      })
    const reload = async (): Promise<AgentSessionRecord> =>
      withTestAgentSessionDatabase(dir, (db) => {
        const record = loadAgentSessionStoreRows(db).records.get(initial.sessionId)
        if (!record) {
          throw new Error('expected a saved session record')
        }
        return record
      })
    const pick = (record: AgentSessionRecord, key: string, value: string) =>
      applyAgentSessionRecordCommand(record, {
        kind: 'pick-option',
        args: {
          sessionId: record.sessionId,
          fence: record.lease.runtimeFence,
          key,
          value,
          models: undefined,
          now: record.updatedAt + 1
        }
      }).record

    await save(pick(initial, 'effort', 'persistent'))
    await save(pick(await reload(), 'model', 'fixture-b'))
    const switched = await reload()
    expect(switched.options).toEqual({ model: 'fixture-b', interactionMode: 'default' })
    await save(pick(switched, 'model', 'fixture-a'))
    expect((await reload()).options).toEqual(initial.options)

    // A downlevel writer can revise account fields and leave the receipt unchanged.
    await withTestAgentSessionDatabase(dir, (db) => {
      const row = db
        .prepare('SELECT record_json FROM agent_session_records WHERE session_id = ?')
        .get(initial.sessionId)
      expect(typeof row?.record_json).toBe('string')
      const record = JSON.parse(String(row?.record_json))
      record.accountHome = { variable: 'CODEX_HOME', path: join(dir, 'fake-b') }
      db.prepare('UPDATE agent_session_records SET record_json = ? WHERE session_id = ?').run(
        JSON.stringify(record),
        initial.sessionId
      )
    })
    const moved = await reload()
    expect(moved.options).toEqual({ model: 'fixture-a', interactionMode: 'default' })
    expect(moved.codexEffortChoices).toBeUndefined()

    const changedAccount = applyAgentSessionRecordCommand(switched, {
      kind: 'commit-provider-switch',
      commit: {
        provider: 'codex',
        accountHome: { variable: 'CODEX_HOME', path: join(dir, 'fake-b') },
        options: { model: 'fixture-b' },
        now: switched.updatedAt + 1
      }
    }).record
    await save(changedAccount)
    expect(pick(await reload(), 'model', 'fixture-a').options).toEqual({ model: 'fixture-a' })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('keeps unattributed legacy effort inert across writes and allows explicit replacement', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codex-effort-recovery-'))
  try {
    const initial = {
      ...agentSessionRecordFixture(
        agentSessionLeaseFixture({
          claimStatus: 'released',
          ownerProcess: null,
          provenHandleLinkId: null
        })
      ),
      provider: 'codex',
      providerHandleChain: [],
      accountHome: { variable: 'CODEX_HOME' as const, path: join(dir, 'fake-a') },
      options: { model: 'fixture-a', effort: 'persistent' },
      codexModelEfforts: { 'fixture-b': 'medium' }
    }
    await seedTestAgentSessionRecordStore(dir, { records: [initial] })
    const update = (select: boolean, finalize: 'COMMIT' | 'ROLLBACK' = 'COMMIT') =>
      withTestAgentSessionDatabase(dir, (db) => {
        const before = loadAgentSessionStoreRows(db)
        const record = before.records.get(initial.sessionId)!
        const updated = applyAgentSessionRecordCommand(
          record,
          select
            ? {
                kind: 'pick-option',
                args: {
                  sessionId: record.sessionId,
                  fence: record.lease.runtimeFence,
                  key: 'effort',
                  value: 'low',
                  models: undefined,
                  now: record.updatedAt + 1
                }
              }
            : { kind: 'name', name: 'New work', now: record.updatedAt + 1 }
        ).record
        const records = new Map(before.records).set(record.sessionId, updated)
        const changes = agentSessionStoreRowChanges(before, { ...before, records })
        if (!changes) {
          throw new Error('expected saved record')
        }
        db.exec('BEGIN IMMEDIATE')
        try {
          writeAgentSessionStoreRowsWithEffortRecovery(db, changes)
          db.exec(finalize)
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
      })
    const load = () =>
      withTestAgentSessionDatabase(dir, (db) =>
        loadAgentSessionStoreRows(db).records.get(initial.sessionId)!
      )
    const readArchive = () =>
      withTestAgentSessionDatabase(dir, (db) =>
        db
          .prepare('SELECT value FROM agent_session_store_meta WHERE key=?')
          .get(`journal.codex_effort_recovery.${initial.sessionId}`)
      )
    await update(false, 'ROLLBACK')
    expect(await readArchive()).toBeUndefined()
    expect(
      (await readPersistedTestAgentSessionStore(dir)).records[initial.sessionId].options
    ).toEqual(initial.options)
    await update(false)
    expect(await load()).toMatchObject({
      conversationName: 'New work',
      options: { model: 'fixture-a' }
    })
    const migrated = await load()
    expect(migrated.options).not.toHaveProperty('effort')
    expect(agentSessionConversationView(migrated)).not.toHaveProperty('codexEffortRecovery')
    const { records } = await readPersistedTestAgentSessionStore(dir)
    expect(records[initial.sessionId]).not.toHaveProperty('codexEffortRecovery')
    await update(true)
    expect(await load()).toMatchObject({
      conversationName: 'New work',
      options: { model: 'fixture-a', effort: 'low' },
      codexEffortChoices: { model: 'fixture-a', effort: 'low' }
    })
    const privateArchive = await readArchive()
    expect(JSON.parse(String(privateArchive?.value))).toEqual([
      { model: 'fixture-a', effort: 'persistent', remembered: { 'fixture-b': 'medium' } }
    ])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('drains recovery and an account switch before closing and refuses effort from the old fence', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codex-effort-close-'))
  try {
    const previousAccount = { variable: 'CODEX_HOME' as const, path: join(dir, 'fake-a') }
    const nextAccount = { variable: 'CODEX_HOME' as const, path: join(dir, 'fake-b') }
    const initial = {
      ...agentSessionRecordFixture(
        agentSessionLeaseFixture({
          claimStatus: 'released',
          ownerProcess: null,
          provenHandleLinkId: null
        })
      ),
      provider: 'codex',
      providerHandleChain: [],
      accountHome: previousAccount,
      options: { model: 'fixture-a', effort: 'persistent' },
      codexModelEfforts: { 'fixture-b': 'medium' }
    }
    const { sessionId, updatedAt } = initial
    await seedTestAgentSessionRecordStore(dir, { records: [initial] })
    const journal = await openTestAgentSessionDatabase(dir)
    await journal.installRecords()
    const write = (command: AgentSessionRecordCommand) =>
      journal.effects([
        { kind: 'store', mutation: { input: { kind: 'record', sessionId, command } } }
      ])

    // Post all three writes before closing, without waiting for a writer acknowledgement.
    const recovery = write({ kind: 'name', name: 'Recovered chat', now: updatedAt + 1 })
    const switched = write({
      kind: 'commit-provider-switch',
      commit: {
        provider: 'codex',
        accountHome: nextAccount,
        options: { model: 'fixture-a' },
        now: updatedAt + 2
      }
    })
    const stalePick = write({
      kind: 'pick-option',
      args: {
        sessionId,
        fence: initial.lease.runtimeFence,
        key: 'effort',
        value: 'persistent',
        models: undefined,
        now: updatedAt + 3
      }
    })
    const rejected = expect(stalePick).rejects.toMatchObject({
      refusal: { code: 'agent_session_ownership_unknown', details: { reason: 'leaseMoved' } }
    })
    const closed = journal.close()
    await Promise.all([recovery, switched, rejected, closed])
    expect(() => write({ kind: 'name', name: 'After close', now: updatedAt + 4 })).toThrow(
      'the chat journal database is closed'
    )

    const { records } = await readPersistedTestAgentSessionStore(dir)
    const saved = records[sessionId]
    expect(saved).toMatchObject({
      conversationName: 'Recovered chat',
      accountHome: nextAccount,
      lease: { runtimeFence: initial.lease.runtimeFence + 1 }
    })
    expect(saved.options).toEqual({ model: 'fixture-a' })
    expect(saved).not.toHaveProperty('codexEffortRecovery')
    const archive = await withTestAgentSessionDatabase(dir, (db) =>
      db
        .prepare('SELECT value FROM agent_session_store_meta WHERE key=?')
        .get(`journal.codex_effort_recovery.${sessionId}`)
    )
    expect(JSON.parse(String(archive?.value))).toEqual([
      { model: 'fixture-a', effort: 'persistent', remembered: { 'fixture-b': 'medium' } }
    ])
  } finally {
    await closeTestAgentSessionDatabase(dir)
    await rm(dir, { recursive: true, force: true })
  }
})
