import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import type { Automation } from '../../shared/automations/automation-definition'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import { agentSessionConversationView } from '../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { testKnotportSessionId } from '../../shared/agent-session/identity/knotport-session-address-test-fixture'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import {
  botChatInputsKey,
  buildBotChatBase,
  readBotChatInputs,
  type BotChatInputs
} from './bot-chat-tree-base'
import { makeTestBot } from './bot.test-fixture'

function makeRun(
  id: string,
  session: Partial<Pick<AutomationRun, 'chatSessionId' | 'terminalPaneKey'>> = {}
): AutomationRun {
  return {
    id,
    automationId: 'auto-1',
    title: 'Run',
    scheduledFor: 1_000,
    status: 'skipped_precheck',
    trigger: 'scheduled',
    workspaceId: null,
    sessionKind: 'chat',
    chatSessionId: null,
    terminalSessionId: null,
    terminalPaneKey: null,
    terminalPtyId: null,
    outputSnapshot: null,
    precheckResult: null,
    usage: null,
    error: null,
    startedAt: 1_000,
    dispatchedAt: null,
    createdAt: 1_000,
    ...session
  }
}

it('keys a bot chat base on the runs that have a chat or a pane, and on no other run', () => {
  const bot = makeTestBot({ id: 'bot-1' })
  const keyOf = (runs: AutomationRun[]): string => {
    const inputs: BotChatInputs = {
      bot,
      workspaceId: folderWorkspaceKey(bot.folderWorkspaceId),
      links: [],
      automationById: new Map(),
      runs
    }
    return botChatInputsKey(inputs)
  }
  const skipped = [makeRun('run-skip-1'), makeRun('run-skip-2')]

  expect(keyOf(skipped)).toBe(keyOf([]))
  expect(keyOf([...skipped, makeRun('run-chat-1', { chatSessionId: 'session-1' })])).not.toBe(
    keyOf([])
  )
  expect(keyOf([...skipped, makeRun('run-pane-1', { terminalPaneKey: 'tab-1:leaf-1' })])).not.toBe(
    keyOf([])
  )
  // A skipped run that later gets a chat must rebuild the base.
  expect(keyOf([makeRun('run-skip-1', { chatSessionId: 'session-1' })])).not.toBe(keyOf(skipped))
})

it('classifies existing persisted automation run sessions as origin automation even after run pruning or deletion', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bot-chat-tree-base-'))
  const db = new OrchestrationDb(join(dir, 'orch.db'))
  try {
    const bot = makeTestBot({ id: 'bot-1', folderWorkspaceId: 'folder-1' })
    const workspaceId = folderWorkspaceKey(bot.folderWorkspaceId)
    const linkedId = testKnotportSessionId('linked-run')
    const journalId = testKnotportSessionId('pruned-journal-run')
    const legacyBgId = testKnotportSessionId('legacy-bg-run')
    const regularId = testKnotportSessionId('regular-side-chat')
    const makeRec = (sessionId: string, conversationName: string) =>
      agentSessionConversationView({
        ...agentSessionRecordFixture(agentSessionLeaseFixture({ sessionId })),
        location: {
          executionHostId: 'local',
          wslDistro: null,
          workspaceId,
          workspaceKind: 'folder'
        },
        conversationName,
        conversationNameSource: 'user' as const
      })
    const records = [
      makeRec(linkedId, 'Keep local Knotport main synced with GitHub run 84'),
      makeRec(journalId, 'Keep local Knotport main synced with GitHub run 71'),
      makeRec(legacyBgId, 'Deleted Sync Automation run 12'),
      makeRec(regularId, 'Codex Chat')
    ]
    const automation: Automation = {
      id: 'auto-bot-1',
      name: 'Keep local Knotport main synced with GitHub',
      prompt: 'Sync main',
      precheck: null,
      agentId: 'codex',
      bot: { botId: bot.id, runsIn: 'new', resultsTo: 'chat' },
      projectId: '',
      executionTargetType: 'local',
      executionTargetId: 'local',
      schedulerOwner: 'local_host_service',
      workspaceMode: 'new_per_run',
      workspaceId: null,
      baseBranch: null,
      reuseSession: false,
      timezone: 'UTC',
      rrule: 'FREQ=HOURLY;INTERVAL=1',
      dtstart: 1_000,
      enabled: true,
      nextRunAt: 2_000,
      missedRunPolicy: 'run_once_within_grace',
      missedRunGraceMinutes: 60,
      createdAt: 1_000,
      updatedAt: 1_000
    }
    const inputs = readBotChatInputs(
      {
        externalConversations: () => [],
        automations: () => [automation],
        automationRuns: () =>
          new Map([[automation.id, [makeRun('run-84', { chatSessionId: linkedId })]]])
      },
      bot
    )
    const built = buildBotChatBase(
      { db, backgroundRuns: { botOfLook: () => null, botOfTidyUp: () => null } },
      {
        getRecord: (id) => records.find((entry) => entry.sessionId === id) ?? null,
        listRecords: () => records,
        isSessionInBackground: (id) => id === legacyBgId,
        automationRunOrigin: (id) =>
          id === journalId
            ? {
                label: 'Keep local Knotport main synced with GitHub',
                title: 'Keep local Knotport main synced with GitHub'
              }
            : undefined
      },
      inputs,
      records
    )
    expect(built.chats.get(linkedId)?.origin).toBe('automation')
    expect(built.chats.get(journalId)?.origin).toBe('automation')
    expect(built.chats.get(legacyBgId)?.origin).toBe('automation')
    expect(built.chats.get(regularId)?.origin).toBe('side')
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
