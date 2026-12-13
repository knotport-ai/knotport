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
import { applyAgentSessionRecordCommand } from './agent-session-record-command'
import { loadAgentSessionStoreRows, writeAgentSessionStoreRows } from './agent-session-record-rows'
import {
  seedTestAgentSessionRecordStore,
  withTestAgentSessionDatabase
} from './agent-session-record-store-persistence.test-fixture'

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
          writeAgentSessionStoreRows(db, writes)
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
    const update = (select: boolean) =>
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
          writeAgentSessionStoreRows(db, changes)
          db.exec('COMMIT')
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
      })
    const load = () =>
      withTestAgentSessionDatabase(dir, (db) =>
        loadAgentSessionStoreRows(db).records.get(initial.sessionId)!
      )
    await update(false)
    expect(await load()).toMatchObject({
      conversationName: 'New work',
      options: { model: 'fixture-a' }
    })
    const migrated = await load()
    expect(migrated.options).not.toHaveProperty('effort')
    expect(agentSessionConversationView(migrated)).not.toHaveProperty('codexEffortRecovery')
    await update(true)
    expect(await load()).toMatchObject({
      conversationName: 'New work',
      options: { model: 'fixture-a', effort: 'low' },
      codexEffortChoices: { model: 'fixture-a', effort: 'low' }
    })
    const privateArchive = await withTestAgentSessionDatabase(dir, (db) =>
      db
        .prepare('SELECT value FROM agent_session_store_meta WHERE key=?')
        .get(`journal.codex_effort_recovery.${initial.sessionId}`)
    )
    expect(JSON.parse(String(privateArchive?.value))).toEqual([
      { model: 'fixture-a', effort: 'persistent', remembered: { 'fixture-b': 'medium' } }
    ])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
