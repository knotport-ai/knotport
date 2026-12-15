import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { WorkerStartParams } from '../../../../../shared/rpc-contract/orchestration/orchestration-worker-start-params'
import { OrchestrationDb } from '../../db/orchestration-db'
import '../../db/contract-constants'
import '../../db/dispatch-row-writer'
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

  it('revokes desktop worker GitHub capability immediately when the dispatch completes', async () => {
    const standalone = await start(
      githubWorkerInitiator({ caller: { kind: 'desktop' }, callerScope: { kind: 'owner' } })
    )
    const standaloneEnv = capability(
      standalone.id,
      githubWorkerAuthority(runtime, db, standalone, repo.id)
    )
    const standaloneToken = standaloneEnv[GITHUB_BROKER_TOKEN_ENV]
    const workerParent = verifySessionCapabilityToken(standaloneEnv[AGENT_CAPABILITY_TOKEN_ENV])
    expect(workerParent.ok).toBe(true)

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
  })
})
