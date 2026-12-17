import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { afterEach, beforeEach, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { OWNER_ACTS_FOR, type BotRequestAsker } from '../../../../shared/bots/bot-acts-for'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { setStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { StructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { OrchestrationDb } from '../../orchestration/db/orchestration-db'
import { KnotportRuntimeService } from '../../knotport-runtime'
import type { BotShareCallerScope } from '../callers/rpc-caller-scope'
import { setAgentSessionAttachmentStore } from '../../../native-chat/agent-session-attachments/agent-session-attachment-store-registry'
import type { RpcDispatcher } from '../dispatcher'
import { STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY } from '../../../../shared/agent-session/capabilities/agent-session-runtime-capabilities'
import { makeTestBot } from '../../../bots/bot.test-fixture'
import { createShareTestDispatcher } from './bot-share-test-dispatcher'

const SHARED = { id: 'bot-shared', folderWorkspaceId: 'home-shared' }
const OTHER = { id: 'bot-other', folderWorkspaceId: 'home-other' }
const SCOPE: BotShareCallerScope = {
  kind: 'bot-share',
  botId: SHARED.id,
  accountId: 'acct-alice'
}

const alice: BotRequestAsker = {
  kind: 'person',
  source: 'knotport',
  userId: 'acct-alice',
  workspaceId: null,
  role: 'member'
}

const bob: BotRequestAsker = { ...alice, userId: 'acct-bob' }
const linked = (source: 'slack' | 'github'): BotRequestAsker => ({
  ...alice,
  source,
  userId: 'U-alice',
  viaAccount: 'acct-alice'
})

const chat = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ids = {
  alicesChat: chat(1),
  alicesSlackChat: chat(2),
  alicesGitHubThread: chat(3),
  ownersChat: chat(4),
  mixedChat: chat(5),
  bobsChat: chat(6),
  unrecordedChat: chat(7),
  alicesOtherBotChat: chat(8)
}

const SESSIONS: { id: string; bot: typeof SHARED; actsFor: BotRequestAsker[] | null }[] = [
  { id: ids.alicesChat, bot: SHARED, actsFor: [alice] },
  { id: ids.alicesSlackChat, bot: SHARED, actsFor: [linked('slack')] },
  { id: ids.alicesGitHubThread, bot: SHARED, actsFor: [linked('github')] },
  { id: ids.ownersChat, bot: SHARED, actsFor: [...OWNER_ACTS_FOR] },
  { id: ids.mixedChat, bot: SHARED, actsFor: [alice, bob] },
  { id: ids.bobsChat, bot: SHARED, actsFor: [bob] },
  { id: ids.unrecordedChat, bot: SHARED, actsFor: null },
  { id: ids.alicesOtherBotChat, bot: OTHER, actsFor: [alice] }
]

const envelope = (sessionId: string) => ({
  sessionId,
  clientOperationId: 'op-1',
  expectedRuntimeFence: 1,
  payloadFingerprint: 'a'.repeat(64)
})

let directory: string
let db: OrchestrationDb
let dispatcher: RpcDispatcher
let runtime: KnotportRuntimeService
let homes: { shared: string; other: string }

export function installShareTestHost() {
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'bot-share-admission-'))
    db = new OrchestrationDb(join(directory, 'orchestration.db'))
    runtime = new KnotportRuntimeService()
    vi.spyOn(runtime, 'getOrchestrationDb').mockReturnValue(db)
    // The guard opens the chat host first; this one is already installed below.
    vi.spyOn(runtime, 'ensureStructuredAgentSessionHost').mockRejectedValue(new Error('installed'))
    const linkedBot = (bot: typeof SHARED): Bot =>
      makeTestBot({
        ...bot,
        slack: { appId: 'A-SECRET', teamId: 'T-SECRET', ownerUserId: 'U-OWNER' },
        chatSessionId: ids.ownersChat,
        // Alice's share row: the name a teammate's actions are recorded by.
        ...(bot.id === SHARED.id
          ? {
              shares: [
                {
                  kind: 'account' as const,
                  shareId: 'share-alice',
                  accountId: SCOPE.accountId,
                  name: 'Alice',
                  email: 'alice@example.com',
                  addedAt: 1,
                  acceptedAt: 2
                }
              ]
            }
          : {})
      })
    vi.spyOn(runtime, 'restoreStructuredAgentSessionTabs').mockResolvedValue(undefined)
    vi.spyOn(runtime.bots, 'list').mockReturnValue([linkedBot(SHARED), linkedBot(OTHER)])
    // The shared bot's home, a file outside it, and a symlink in the home that points out.
    homes = { shared: join(directory, 'home-shared'), other: join(directory, 'home-other') }
    mkdirSync(join(homes.shared, 'notes'), { recursive: true })
    writeFileSync(join(homes.shared, 'notes', 'a.md'), 'a')
    mkdirSync(homes.other)
    writeFileSync(join(homes.other, 'secret.md'), 'secret')
    symlinkSync(homes.other, join(homes.shared, 'escape'), 'junction')
    const homeOf = new Map<string, string>([
      [folderWorkspaceKey(SHARED.folderWorkspaceId), homes.shared],
      [folderWorkspaceKey(OTHER.folderWorkspaceId), homes.other]
    ])
    vi.spyOn(runtime, 'resolveRuntimeFileTarget').mockImplementation(async (selector) => {
      const path = homeOf.get(selector.replace(/^id:/, ''))
      if (!path) {
        throw new Error('selector_not_found')
      }
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the guard reads only the folder's path and host.
      return { worktree: { path }, executionHostId: 'local' } as Awaited<
        ReturnType<KnotportRuntimeService['resolveRuntimeFileTarget']>
      >
    })
    // What the owner's roster holds: where each bot is linked and what its SOUL.md says.
    vi.spyOn(runtime.bots, 'roster').mockResolvedValue(
      [SHARED, OTHER].map((bot) => ({
        id: bot.id,
        name: bot.id,
        agent: 'claude',
        paused: false,
        specialty: 'SECRET specialty',
        linked: ['Slack workspace T-SECRET']
      }))
    )
    const workspaceOf = new Map<string, string>()
    for (const { id, bot, actsFor } of SESSIONS) {
      workspaceOf.set(id, folderWorkspaceKey(bot.folderWorkspaceId))
      if (actsFor) {
        db.recordBotConversationActsFor(id, { actsFor })
      }
    }
    setStructuredAgentSessionHost(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the guard reads only records' workspaces and the lineage list.
      {
        deps: {
          store: {
            listConversations: () => [],
            getConversation: (id: string) =>
              workspaceOf.has(id) ? { location: { workspaceId: workspaceOf.get(id) } } : null
          }
        },
        // Every chat on the host, as the owner's own stream carries them.
        subscribeStatus: ({ emit }: { emit: (event: unknown) => void }) => {
          const summary = (sessionId: string) => ({ sessionId, agent: 'claude' })
          emit({
            type: 'snapshot',
            sessions: SESSIONS.map(({ id }) => summary(id)),
            conversationNames: SESSIONS.map(({ id }) => ({ sessionId: id, conversationName: id })),
            namingActiveSessionIds: SESSIONS.map(({ id }) => id)
          })
          for (const { id } of SESSIONS) {
            emit({ type: 'status', session: summary(id) })
          }
          return () => {}
        }
      } as unknown as StructuredAgentSessionHost
    )
    dispatcher = createShareTestDispatcher(runtime, homes)
  })

  afterEach(() => {
    setAgentSessionAttachmentStore(null)
    setStructuredAgentSessionHost(null)
    db.close()
    rmSync(directory, { recursive: true, force: true })
  })
}

async function call(method: string, params: unknown) {
  return await dispatcher.dispatch(
    { id: 'r1', authToken: '', method, params },
    { callerScope: SCOPE, pairedDeviceId: 'share-device', clientKind: 'runtime' }
  )
}

async function streamStatus(): Promise<string[]> {
  const Session = z.object({ sessionId: z.string() })
  const StatusEvent = z.discriminatedUnion('type', [
    z.object({
      type: z.literal('snapshot'),
      sessions: z.array(Session),
      conversationNames: z.array(Session),
      namingActiveSessionIds: z.array(z.string())
    }),
    z.object({ type: z.literal('status'), session: Session })
  ])

  const streamed: string[] = []
  await dispatcher.dispatchStreamingObjects(
    { id: 'r1', authToken: '', method: 'agentSession.subscribeStatus', params: undefined },
    (response) => {
      if (response.ok && response.streaming) {
        const event = StatusEvent.parse(response.result)
        streamed.push(
          ...(event.type === 'snapshot'
            ? [
                ...event.sessions.map((session) => `snapshot:${session.sessionId}`),
                ...event.conversationNames.map((note) => `name:${note.sessionId}`),
                ...event.namingActiveSessionIds.map((sessionId) => `naming:${sessionId}`)
              ]
            : [`status:${event.session.sessionId}`])
        )
      }
    },
    {
      callerScope: SCOPE,
      pairedDeviceId: 'share-device',
      clientKind: 'runtime',
      clientCapabilities: [STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY],
      connectionId: 'share-connection'
    }
  )
  return streamed
}

const errorCode = (response: Awaited<ReturnType<typeof call>>) =>
  response.ok ? null : response.error.code

export {
  SHARED,
  OTHER,
  SCOPE,
  alice,
  bob,
  ids,
  chat,
  SESSIONS,
  envelope,
  directory,
  runtime,
  homes,
  call,
  streamStatus,
  errorCode
}
