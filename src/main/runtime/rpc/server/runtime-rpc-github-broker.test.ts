import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  GITHUB_BROKER_METHOD,
  GITHUB_BROKER_WARMUP_COMMAND
} from '../../../../shared/security/github-broker-contract'
import {
  issueSessionCapabilityToken,
  type IssueSessionCapabilityTokenInput
} from '../../../security/session-capability-token'
import { bindGithubWorkerGrant } from '../../../security/github-worker-grant'
import { handleGithubBrokerRpc } from './runtime-rpc-github-broker'

const { loadCredential, requestUpstream } = vi.hoisted(() => ({
  loadCredential: vi.fn(async () => {
    throw new Error('Unexpected credential lookup')
  }),
  requestUpstream: vi.fn(() => {
    throw new Error('Unexpected GitHub request')
  })
}))
vi.mock('../../../security/github-broker-credentials', async (original) => ({
  ...(await original<object>()),
  githubBrokerCredential: loadCredential
}))
vi.mock('../../../security/github-broker-http2', async (original) => ({
  ...(await original<object>()),
  requestGithubBrokerApi: requestUpstream
}))

const botScope = { botProjectId: 'fixture-project', botGrantId: 'fixture-grant' }
const runtime = {
  getRuntimeId: () => 'fixture-runtime',
  bots: {
    list: () => [
      {
        id: 'fixture-bot',
        paused: false,
        projectId: botScope.botProjectId,
        projectGitHubIssueRepo: {
          projectId: botScope.botProjectId,
          repoId: 'fixture-repo',
          repository: 'fixture/repo',
          grantId: botScope.botGrantId
        }
      }
    ]
  },
  requireStore: () => ({
    getProjects: () => [{ id: botScope.botProjectId, sourceRepoIds: ['fixture-repo'] }],
    getRepoForHost: () => ({
      id: 'fixture-repo',
      gitRemoteIdentity: { canonicalKey: 'github.com/fixture/repo' }
    })
  })
}

function signedBrokerToken(principal: IssueSessionCapabilityTokenInput, scope = {}) {
  const parent = issueSessionCapabilityToken(principal)
  return issueSessionCapabilityToken({
    ...principal,
    github: {
      repository: 'fixture/repo',
      parentTokenId: parent.payload.tokenId,
      writable: true,
      ...scope
    }
  }).token
}

function run(agentCapabilityToken: string, params: { command: string; args: string[] }) {
  return handleGithubBrokerRpc(
    {
      id: 'fixture-request',
      authToken: '',
      method: GITHUB_BROKER_METHOD,
      agentCapabilityToken,
      params
    },
    runtime
  )
}

describe('GitHub issue access at the host broker', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('rejects reads and repeated writes from a bot with a previously selected owner scope', async () => {
    const token = signedBrokerToken(
      { principalKind: 'bot', botId: 'fixture-bot', sessionId: 'reused-home', actsFor: 'owner' },
      botScope
    )
    const create = {
      command: 'issue create',
      args: ['--title', 'Fixture issue', '--body', 'Fixture']
    }
    const replies = await Promise.all(
      [{ command: 'issue list', args: [] }, create, create].map((params) => run(token, params))
    )
    expect(loadCredential).not.toHaveBeenCalled()
    for (const reply of replies) {
      expect(reply).toMatchObject({
        ok: false,
        error: {
          code: 'github_broker_refused',
          message:
            'GitHub issue access for this bot changed. Check its Project settings and start a new chat.'
        }
      })
    }
    expect(requestUpstream).not.toHaveBeenCalled()
  })

  it.each([
    { principalKind: 'bot', actsFor: 'non_owner' },
    { principalKind: 'automation', actsFor: 'owner' }
  ] as const)('rejects a $principalKind capability acting for $actsFor', async (principal) => {
    const token = signedBrokerToken({
      ...principal,
      botId: 'fixture-bot',
      sessionId: 'fixture-background'
    })
    await expect(run(token, { command: 'issue list', args: [] })).resolves.toMatchObject({
      ok: false,
      error: { code: 'github_broker_refused' }
    })
    expect(loadCredential).not.toHaveBeenCalled()
    expect(requestUpstream).not.toHaveBeenCalled()
  })

  it('keeps the owner workspace capability available', async () => {
    const token = signedBrokerToken({
      principalKind: 'worker',
      botId: 'fixture-workspace',
      sessionId: 'fixture-workspace',
      actsFor: 'owner'
    })
    await expect(
      run(token, { command: GITHUB_BROKER_WARMUP_COMMAND, args: [] })
    ).resolves.toMatchObject({
      ok: true
    })
    expect(loadCredential).not.toHaveBeenCalled()
    expect(requestUpstream).not.toHaveBeenCalled()
  })

  it('rechecks an orchestration worker grant at the RPC reply boundary', async () => {
    const workerDispatchId = 'ctx_worker_reply_boundary'
    const worker = {
      principalKind: 'worker' as const,
      sessionId: workerDispatchId,
      botId: workerDispatchId,
      actsFor: 'owner' as const
    }
    const parent = issueSessionCapabilityToken(worker).payload
    const scope = { repository: 'fixture/repo', workerDispatchId }
    const github = issueSessionCapabilityToken({
      ...worker,
      github: { ...scope, parentTokenId: parent.tokenId, writable: true }
    })
    const isCurrent = vi
      .fn(() => true)
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(false)
    expect(
      bindGithubWorkerGrant(
        { dispatchId: workerDispatchId, repository: { ...scope, repoId: 'fixture' }, isCurrent },
        scope,
        parent,
        github.payload.tokenId
      )
    ).toBe(true)
    await expect(
      run(github.token, { command: GITHUB_BROKER_WARMUP_COMMAND, args: [] })
    ).resolves.toMatchObject({
      ok: false,
      error: {
        code: 'github_broker_refused',
        message: expect.stringContaining('before the command replied')
      }
    })
    expect(loadCredential).not.toHaveBeenCalled()
    expect(requestUpstream).not.toHaveBeenCalled()
  })
})
