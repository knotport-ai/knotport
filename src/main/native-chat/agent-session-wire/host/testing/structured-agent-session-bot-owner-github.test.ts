import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import type { RpcContext } from '../../../../runtime/rpc/core'
import { sendStructuredAgentSessionForClient } from '../../../../runtime/rpc/methods/structured-sessions/conversation/structured-agent-session-send-compatibility'
import {
  botOwnerGithubLaunch,
  type BotOwnerGithubTurn
} from '../../../../security/github-bot-owner-turn'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { createQueuedMessageTestRig } from './structured-agent-session-queued-message-rig.test-fixture'
import { eventually } from './structured-agent-session-queued-message-rig-provider.test-fixture'
import {
  HOST_TEST_LOCATION,
  HOST_TEST_SESSION,
  hostTestSendParams
} from './structured-agent-session-host-test-data.test-fixture'
import { setStructuredAgentSessionHost } from '../structured-agent-session-registry'

it.runIf(process.platform === 'darwin')(
  'binds a committed desktop owner Send to a replacement provider after teammate and scheduled work',
  async () => {
    const sessionId = HOST_TEST_SESSION
    const repoId = 'fixture-github'
    const projectId = 'fixture-project'
    const bot = {
      id: 'fixture-bot',
      folderWorkspaceId: 'fixture-home',
      projectId,
      hostId: 'local',
      paused: false,
      projectGitHubIssueRepo: {
        projectId,
        repoId,
        repository: 'fixture/repo',
        grantId: randomUUID()
      }
    }
    const runtime = {
      bots: { list: () => [bot] },
      requireStore: () => ({
        getProjects: () => [{ id: projectId, sourceRepoIds: [repoId] }],
        getRepoForHost: () => ({
          id: repoId,
          gitRemoteIdentity: { canonicalKey: 'github.com/fixture/repo' }
        })
      })
    }
    const acquisitions: (BotOwnerGithubTurn | undefined)[] = []
    const rig = await createQueuedMessageTestRig({
      restartable: true,
      location: {
        ...HOST_TEST_LOCATION,
        workspaceId: folderWorkspaceKey(bot.folderWorkspaceId),
        workspaceKind: 'folder'
      },
      hostDeps: { mintSpawnToken: randomUUID },
      wrapAdapter: (scripted) => ({
        ...scripted,
        acquire: async (input) => {
          const turn = botOwnerGithubLaunch(input.identity.sessionId, input.spawnToken)
          acquisitions.push(turn)
          if (turn) {
            expect(turn.issueToken(randomUUID())).toBe(true)
            expect(turn.claimConnection()).toBe(true)
          }
          return scripted.acquire(input)
        }
      })
    })
    setStructuredAgentSessionHost(rig.host)
    try {
      await rig.store.replaceSessionOptions({
        sessionId,
        fence: rig.store.getConversation(sessionId)!.currentFence,
        permissionMode: 'full-access',
        now: 1_800_000_000_000
      })
      const send = (text: string, directOwner: boolean) => {
        const params = hostTestSendParams(text)
        const caller = directOwner
          ? { kind: 'desktop' }
          : { kind: 'paired-device', deviceId: 'fixture-teammate' }
        // oxlint-disable-next-line typescript/consistent-type-assertions -- The fixture supplies the runtime's reads used by Send.
        const context = { runtime, caller } as unknown as RpcContext
        return {
          id: params.envelope.clientOperationId,
          result: sendStructuredAgentSessionForClient(params, context)
        }
      }
      const teammate = send('Teammate request', false)
      await expect(teammate.result).resolves.toMatchObject({ ok: true })
      await eventually(async () =>
        expect((await rig.submission(teammate.id))?.handedOverAt).toBeDefined()
      )
      await rig.settleRejected(teammate.id, 'Fixture finished the teammate send')

      const scheduled = rig.send('Scheduled request', undefined, { internal: true })
      await expect(scheduled.result).resolves.toMatchObject({ ok: true })
      await eventually(async () =>
        expect((await rig.submission(scheduled.id))?.handedOverAt).toBeDefined()
      )
      await rig.settleRejected(scheduled.id, 'Fixture finished the scheduled send')
      expect(acquisitions.every((turn) => turn === undefined)).toBe(true)

      const direct = send('Direct owner request', true)
      await expect(direct.result).resolves.toMatchObject({ ok: true })
      await eventually(() => expect(acquisitions.at(-1)?.messageId).toBe(direct.id))
      await eventually(async () =>
        expect((await rig.submission(direct.id))?.handedOverAt).toBeDefined()
      )
      const lease = acquisitions.at(-1)
      expect(lease?.botId).toBe(bot.id)
      expect(lease?.scope.repository).toBe(bot.projectGitHubIssueRepo.repository)
      expect(await rig.submission(teammate.id)).toBeDefined()
      expect(await rig.submission(scheduled.id)).toBeDefined()
      await rig.stop()
      expect(lease?.signal.aborted).toBe(true)
    } finally {
      acquisitions.at(-1)?.forget()
      setStructuredAgentSessionHost(null)
      await rig.dispose()
    }
  }
)
