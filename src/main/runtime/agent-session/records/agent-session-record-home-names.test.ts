import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '../../../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import { AgentSessionRecordStore } from './agent-session-record-store'
import { openTestAgentSessionDatabase } from './agent-session-record-store-test-harness'
import type { TeammateHomeBots } from './agent-session-record-home-names'
import { agentSessionRecordShownName } from './agent-session-record-shown-name'
import { loadAgentSessionStoreRecordRow } from './agent-session-record-rows'
import type { AgentSessionStoreState } from './agent-session-store-state'
import { agentSessionConversationView } from '../../../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import { encodeAgentSessionRecord } from '../../../../shared/agent-session/lifecycle/records/agent-session-record-stored-form'

const ROOT = 'home-root'
const NEXT = 'home-next'

function record(sessionId: string, fields: Partial<AgentSessionRecord> = {}): AgentSessionRecord {
  return { ...agentSessionRecordFixture(agentSessionLeaseFixture({ sessionId })), ...fields }
}

// Alice's Home, continued by a /clear into NEXT, as a store loads it from disk.
async function openStore(teammateHomeBots: TeammateHomeBots): Promise<AgentSessionRecordStore> {
  const root = record(ROOT, {
    conversationCommand: {
      command: 'clear',
      state: 'completed',
      replacementSessionId: NEXT,
      operationId: 'clear-operation',
      callerKey: 'caller',
      phase: 'committed'
    }
  })
  return AgentSessionRecordStore.open({
    journalDatabase: await openTestAgentSessionDatabase(mkdtempSync(join(tmpdir(), 'home-names-'))),
    records: {
      records: new Map([
        [ROOT, root],
        [NEXT, record(NEXT)]
      ]),
      operations: new Map(),
      retiredClaimKeys: [],
      unreadableRecords: new Map(),
      sessionTabs: null,
      clearPredecessors: new Map()
    },
    hostId: 'local',
    legacySessionTabIds: [],
    teammateHomeBots
  })
}

describe('a teammate’s Home titled at the record store’s reads', () => {
  it('titles the chat a /clear continued the Home into, and a fork of it, by the share row', async () => {
    const store = await openStore(() => [
      {
        chatSessionId: 'owner-home',
        shares: [
          {
            kind: 'account',
            shareId: 'share-alice',
            accountId: 'acct-alice',
            name: 'Alice',
            email: 'alice@example.com',
            addedAt: 1,
            homeSessionId: ROOT
          }
        ]
      }
    ])
    expect(store.getRecord(NEXT)?.conversationName).toBe('Alice’s Home')
    expect(store.getConversation(NEXT)?.conversationName).toBe('Alice’s Home')
    // Automatic naming never sticks a title on it.
    expect(await store.compareAndSetConversationName(NEXT, 'Fix the build', null)).toBeNull()
    // A fork reads its source as the writable record; its title still comes through the store.
    const selected = store.selectWritableRecord(NEXT)
    expect(selected.kind).toBe('writable')
    const writable = selected.kind === 'writable' ? selected.record : null
    expect(writable?.conversationName).toBeUndefined()
    expect(agentSessionRecordShownName(store, writable!)).toBe('Alice’s Home')
  })

  it('sanitizes legacy <frozen_turn_identity> conversationName and lastTurn prompt at store load and conversation view boundaries', () => {
    const dirty =
      '<frozen_turn_identity> conversation_id: 68d7cc4a-4000-417f-a80c-196787023c6a conversation_kind: direct'
    const dirtyRecord = record('bot-group-member-dirty', {
      conversationName: dirty,
      conversationNameSource: 'user',
      lastTurn: { state: 'settled', at: 1000, outcome: 'success', prompt: dirty }
    })

    const view = agentSessionConversationView(dirtyRecord)
    expect(view.conversationName).toBeUndefined()
    expect(view.lastTurn?.prompt).toBe('')

    const state: AgentSessionStoreState = {
      records: new Map(),
      operations: new Map(),
      retiredClaimKeys: [],
      unreadableRecords: new Map(),
      sessionTabs: null
    }
    loadAgentSessionStoreRecordRow(
      state,
      dirtyRecord.sessionId,
      JSON.stringify(encodeAgentSessionRecord(dirtyRecord)),
      false
    )
    const loaded = state.records.get(dirtyRecord.sessionId)
    expect(loaded).toBeDefined()
    expect(loaded?.conversationName).toBeUndefined()
    expect(loaded?.lastTurn?.prompt).toBe('')
  })
})
