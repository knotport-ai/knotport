import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { WorkerStartParams } from '../../../../../shared/rpc-contract/orchestration/orchestration-worker-start-params'
import { OrchestrationDb } from '../../db/orchestration-db'
import '../../db/contract-constants'
import '../../db/dispatch-row-writer'
import {
  botOwnerGithubDelegation,
  recordBotOwnerGithubSend,
  reserveBotOwnerGithubTurn
} from '../../../../security/github-bot-owner-turn'
import {
  injectSandboxAgentCapabilities,
  workerRepositoryScope
} from '../../../../security/github-broker-scope'
import {
  githubBrokerGrant,
  githubGitTransportPrincipal
} from '../../../../security/github-broker-auth'
import { runGithubBrokerCommand } from '../../../../security/github-broker-command'
import {
  issueSessionCapabilityToken,
  verifySessionCapabilityToken
} from '../../../../security/session-capability-token'
import { GITHUB_BROKER_TOKEN_ENV } from '../../../../../shared/security/github-broker-contract'
import { AGENT_CAPABILITY_TOKEN_ENV } from '../../../../../shared/security/agent-capability-env'
import type { GithubWorkerAuthority } from '../../../../security/github-worker-grant'
import {
  githubWorkerAuthority,
  githubWorkerInitiator,
  retainGithubWorkerDelegation,
  scopeGithubWorkerStart,
  type GithubWorkerInitiator
} from './worker-github-authority'

const repo: Repo = {
  id: 'fixture-repo',
  path: '/fixture/repo',
  displayName: 'Fixture',
  badgeColor: '',
  addedAt: 0,
  gitRemoteIdentity: {
    canonicalKey: 'github.com/fixture/repo',
    remoteName: 'origin',
    remoteUrl: 'https://github.com/fixture/repo'
  }
}

describe('repository worker GitHub provenance', () => {
  let db: OrchestrationDb
  let runId: string
  let currentRepo: Repo | undefined
  let runtime: Parameters<typeof scopeGithubWorkerStart>[0]

  beforeEach(() => {
    db = new OrchestrationDb(':memory:')
    runId = db.createRun({
      objective: 'Fixture',
      coordinatorHandle: 'term_fixture',
      coordinatorPaneKey: null
    }).id
    currentRepo = repo
    runtime = {
      requireStore: () => ({ getRepoForHost: () => currentRepo }),
      showRepo: async () => repo
    }
  })
  afterEach(() => db.close())

  async function start(initiator?: GithubWorkerInitiator) {
    const scope = await scopeGithubWorkerStart(runtime, db, initiator, { repoId: repo.id })
    const { dispatch } = db.createStartingWorkerDispatch({
      creator: { kind: 'system', starter: 'owner' },
      maxDepth: 5,
      taskSpec: 'fixture worker',
      taskRunId: runId,
      startOptions: scope ? { githubWorkerScope: scope } : {}
    })
    if (scope) {
      retainGithubWorkerDelegation(db, dispatch.id, initiator)
    }
    return dispatch
  }

  function capability(dispatchId: string, authority?: GithubWorkerAuthority) {
    const env: Record<string, string> = {}
    const result = injectSandboxAgentCapabilities(
      env,
      '/fixture/broker.sock',
      {
        sessionId: dispatchId,
        githubWorkerAuthority: authority,
        githubBrokerScope: workerRepositoryScope(repo, { githubWorkerAuthority: authority })
      },
      { enabled: true, writable: true }
    )
    expect(result).toBe(Boolean(authority))
    return env
  }

  it.each(['automation', 'bot'] as const)(
    'refuses missing owner proof on a %s start even with owner flags in the wire input',
    async (principalKind) => {
      const parent = issueSessionCapabilityToken({
        principalKind,
        sessionId: 'owner-looking-but-unattended',
        botId: 'fixture-bot',
        actsFor: 'owner'
      }).payload
      const wire = WorkerStartParams.parse({
        from: 'term-fixture',
        spec: 'read repository',
        githubInitiator: { source: 'desktop' },
        githubWorkerScope: { source: 'desktop' }
      })
      expect(wire).toEqual({ from: 'term-fixture', spec: 'read repository' })
      const initiator = githubWorkerInitiator({
        caller: {
          kind: 'agent-session',
          principalKind,
          sessionId: parent.sessionId,
          botId: parent.botId,
          actsFor: 'owner',
          tainted: false
        },
        callerScope: { kind: 'owner' },
        agentPrincipal: parent,
        agentBrokerChannel: true
      })
      const dispatch = await start(initiator)
      const authority = githubWorkerAuthority(runtime, db, dispatch, repo.id)
      expect(authority).toBeUndefined()
      expect(capability(dispatch.id)[GITHUB_BROKER_TOKEN_ENV]).toBeUndefined()

      const legacyParent = issueSessionCapabilityToken({
        principalKind: 'worker',
        sessionId: dispatch.id,
        botId: dispatch.id,
        actsFor: 'owner'
      }).payload
      const legacyToken = issueSessionCapabilityToken({
        ...legacyParent,
        github: { repository: 'fixture/repo', writable: true, parentTokenId: legacyParent.tokenId }
      }).token
      const services = {
        loadCredential: vi.fn(),
        fetch: vi.fn()
      }
      for (const command of ['issue list', 'issue create']) {
        await expect(
          runGithubBrokerCommand(legacyToken, { command, args: [] }, undefined, services)
        ).rejects.toThrow('requires a valid owner workspace capability')
      }
      expect(services.loadCredential).not.toHaveBeenCalled()
      expect(services.fetch).not.toHaveBeenCalled()
      expect(githubGitTransportPrincipal(legacyToken)).toBeNull()
      expect(
        await scopeGithubWorkerStart(
          runtime,
          db,
          { source: 'desktop' },
          {
            repoId: repo.id,
            retryOf: dispatch.id
          }
        )
      ).toBeUndefined()
    }
  )

  it('keeps a desktop owner dispatch scoped and refuses its retained token after revocation', async () => {
    const desktop = githubWorkerInitiator({
      caller: { kind: 'desktop' },
      callerScope: { kind: 'owner' }
    })
    const dispatch = await start(desktop)
    const authority = githubWorkerAuthority(runtime, db, dispatch, repo.id)
    expect(authority).toBeDefined()
    const token = capability(dispatch.id, authority)[GITHUB_BROKER_TOKEN_ENV]
    expect(githubBrokerGrant(token)?.github).toMatchObject({
      repository: 'fixture/repo',
      workerDispatchId: dispatch.id
    })
    expect(githubGitTransportPrincipal(token)).toBeTruthy()
    expect(
      await scopeGithubWorkerStart(runtime, db, desktop, { repoId: repo.id, retryOf: dispatch.id })
    ).toBeDefined()
    currentRepo = {
      ...repo,
      gitRemoteIdentity: { ...repo.gitRemoteIdentity!, canonicalKey: 'github.com/fixture/other' }
    }
    expect(githubBrokerGrant(token)).toBeNull()
    currentRepo = repo
    expect(githubBrokerGrant(token)).toBeNull()
    expect(githubWorkerAuthority(runtime, db, dispatch, repo.id)).toBeUndefined()
    expect(
      await scopeGithubWorkerStart(runtime, db, desktop, {
        repoId: repo.id,
        retryOf: dispatch.id
      })
    ).toBeUndefined()
    const next = await start(desktop)
    const fresh = capability(next.id, githubWorkerAuthority(runtime, db, next, repo.id))[
      GITHUB_BROKER_TOKEN_ENV
    ]
    expect(githubBrokerGrant(fresh)).toBeTruthy()
    db.completeDispatch(next.id)
    expect(githubBrokerGrant(fresh)).toBeNull()
  })

  it('ties delegation and nested delegation to the actual direct owner turn', async () => {
    const parent = issueSessionCapabilityToken({
      principalKind: 'bot',
      sessionId: 'direct-fixture',
      botId: 'fixture-bot',
      actsFor: 'owner'
    }).payload
    const scope = {
      repository: 'fixture/repo',
      botProjectId: 'fixture-project',
      botGrantId: 'fixture-grant'
    }
    recordBotOwnerGithubSend(parent.sessionId, 'direct', {
      scope,
      botId: parent.botId,
      currentScope: () => scope
    })
    const turn = reserveBotOwnerGithubTurn(parent.sessionId, 'direct', 'fixture-spawn', 1, true)!
    try {
      expect(turn.issueToken('fixture-github', parent.tokenId)).toBe(true)
      expect(turn.claimConnection()).toBe(true)
      expect(botOwnerGithubDelegation(parent)).toBeUndefined()
      expect(turn.beginInput('direct', 'fixture-thread')).toBe(true)
      turn.observe('turn/started', 'fixture-thread', 'fixture-turn')
      turn.acknowledgeInput('fixture-turn')
      const fakeBotCaller = {
        kind: 'agent-session' as const,
        principalKind: 'bot' as const,
        sessionId: parent.sessionId,
        botId: parent.botId,
        actsFor: 'owner' as const,
        tainted: false
      }
      const initiating = githubWorkerInitiator({
        caller: fakeBotCaller,
        agentBrokerChannel: true,
        agentPrincipal: parent
      })
      const dispatched = await start(initiating)
      const env = capability(dispatched.id, githubWorkerAuthority(runtime, db, dispatched, repo.id))
      const worker = githubBrokerGrant(env[GITHUB_BROKER_TOKEN_ENV])
      expect(worker).toBeTruthy()
      const workerParent = verifySessionCapabilityToken(env[AGENT_CAPABILITY_TOKEN_ENV])
      if (!workerParent.ok) {
        throw new Error('Missing fixture worker parent')
      }
      const nestedOrigin = githubWorkerInitiator({
        caller: {
          ...fakeBotCaller,
          principalKind: 'worker',
          sessionId: dispatched.id,
          botId: dispatched.id
        },
        agentBrokerChannel: true,
        agentPrincipal: workerParent.payload
      })
      const nested = await start(nestedOrigin)
      const childToken = capability(nested.id, githubWorkerAuthority(runtime, db, nested, repo.id))[
        GITHUB_BROKER_TOKEN_ENV
      ]
      expect(githubBrokerGrant(childToken)).toBeTruthy()

      const standalone = await start(
        githubWorkerInitiator({ caller: { kind: 'desktop' }, callerScope: { kind: 'owner' } })
      )
      const standaloneToken = capability(
        standalone.id,
        githubWorkerAuthority(runtime, db, standalone, repo.id)
      )[GITHUB_BROKER_TOKEN_ENV]
      turn.observe('turn/completed', 'fixture-thread', 'fixture-turn')
      expect(githubBrokerGrant(env[GITHUB_BROKER_TOKEN_ENV])).toBeNull()
      expect(githubBrokerGrant(childToken)).toBeNull()
      expect(
        githubWorkerInitiator({
          caller: fakeBotCaller,
          agentBrokerChannel: true,
          agentPrincipal: parent
        })
      ).toBeUndefined()

      const fetch = vi.fn(async () => Response.json([{ number: 17, title: 'Open fixture issue' }]))
      const loadCredential = vi.fn(async () => ({
        value: 'synthetic-fixture-credential',
        isCurrent: async () => true,
        invalidate: () => {}
      }))
      const result = await runGithubBrokerCommand(
        standaloneToken,
        { command: 'issue list', args: [] },
        undefined,
        { fetch, loadCredential }
      )
      expect(result.data).toMatchObject([{ number: 17, title: 'Open fixture issue' }])
      expect(fetch).toHaveBeenCalledTimes(1)
      db.completeDispatch(standalone.id)
      await expect(
        runGithubBrokerCommand(standaloneToken, { command: 'issue list', args: [] }, undefined, {
          fetch,
          loadCredential
        })
      ).rejects.toThrow('requires a valid owner workspace capability')
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(
        await scopeGithubWorkerStart(
          runtime,
          db,
          { source: 'desktop' },
          {
            repoId: repo.id,
            retryOf: dispatched.id
          }
        )
      ).toBeUndefined()
    } finally {
      turn.forget()
    }
  })
})
