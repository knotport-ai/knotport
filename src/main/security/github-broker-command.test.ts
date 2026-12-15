import { describe, expect, it, vi } from 'vitest'
import { runGithubBrokerCommand } from './github-broker-command'
import { executeApprovedGithubBrokerMerge } from './github-broker-merge'
import {
  rememberGithubMergeIdentity,
  reuseGithubMergeIdentity
} from './github-broker-approved-identity'
import * as credentials from './github-broker-credentials'
import {
  GITHUB_BROKER_MERGE_ACTION,
  GITHUB_BROKER_WARMUP_COMMAND
} from '../../shared/security/github-broker-contract'
import type { WriteApprovalRequest } from '../../shared/context-adapters/types'
import {
  issueSessionCapabilityToken,
  revokeSessionToken,
  type GitHubCapabilityRepository
} from './session-capability-token'
import { markSessionTainted } from './taint-policy'
import { botHomeGithubGrantIsCurrent } from './github-broker-scope'
import type { Repo } from '../../shared/repository/repo-types'
import type { Project } from '../../shared/project/project-types'

const owner = { principalKind: 'worker', botId: 'fixture', actsFor: 'owner' } as const
const credential = 'synthetic-owner-credential'
const credentialLease = {
  value: credential,
  isCurrent: async () => true,
  invalidate: () => {}
}

function grants(sessionId: string, writable = true) {
  const principal = { ...owner, sessionId }
  const parent = issueSessionCapabilityToken(principal)
  const token = issueSessionCapabilityToken({
    ...principal,
    github: { repository: 'fixture/repo', parentTokenId: parent.payload.tokenId, writable }
  })
  return { parent, token: token.token }
}

const floatingRepository = { repository: 'fixture/repo', account: 'fixture-owner' }
const fixtureHead = 'a'.repeat(40)

function floatingGrant(
  sessionId: string,
  repositories: GitHubCapabilityRepository[],
  actsFor: 'owner' | 'non_owner' = 'owner'
) {
  const identity = { principalKind: 'worker' as const, sessionId, botId: sessionId, actsFor }
  const parent = issueSessionCapabilityToken(identity)
  const capability = issueSessionCapabilityToken({
    ...identity,
    github: { repositories, parentTokenId: parent.payload.tokenId, writable: false }
  })
  return { parent, token: capability.token }
}

describe('floating owner pull request reads', () => {
  it('routes explicit repo targets to the existing read broker with the enrolled account', async () => {
    const { token } = floatingGrant('fixture-floating-pr', [floatingRepository])
    const pull = { number: 7, title: 'Fixture pull request', head: { sha: fixtureHead } }
    const checks = [{ name: 'fixture check', status: 'completed', conclusion: 'success' }]
    const loadCredential = vi.fn(async () => credentialLease)
    const pullsPath = 'https://api.github.com/repos/fixture/repo/pulls/7'
    const checksPath = `https://api.github.com/repos/fixture/repo/commits/${fixtureHead}/check-runs`
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      expect(init.method).toBe('GET')
      expect(init.redirect).toBe('error')
      if (url === pullsPath) {
        return Response.json(pull)
      }
      expect(url).toBe(checksPath)
      return Response.json({ check_runs: checks })
    })
    const services = { loadCredential, fetch }
    const view = { command: 'pr view', args: ['7', '-R', 'fixture/repo'], native: true }
    const check = { command: 'pr checks', args: ['7', '--repo', 'fixture/repo'], native: true }
    await expect(runGithubBrokerCommand(token, view, undefined, services)).resolves.toMatchObject({
      data: pull
    })
    await expect(runGithubBrokerCommand(token, check, undefined, services)).resolves.toMatchObject({
      data: checks
    })
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([pullsPath, pullsPath, checksPath])
    expect(loadCredential).toHaveBeenCalledWith(
      expect.objectContaining({ github: { ...floatingRepository, writable: false } })
    )

    fetch.mockImplementationOnce(async () => Response.json({ ...pull, title: credential }))
    await expect(runGithubBrokerCommand(token, view, undefined, services)).rejects.toThrow(
      'protected credential'
    )
  })

  it.each(['pr view', 'pr checks'])(
    'denies unauthorized %s before loading credentials',
    async (command) => {
      const { token } = floatingGrant('fixture-floating-denials', [floatingRepository])
      const { token: ambiguous } = floatingGrant('fixture-floating-ambiguous', [
        floatingRepository,
        { ...floatingRepository, account: 'fixture-other-account' }
      ])
      const { token: nonOwner } = floatingGrant(
        'fixture-floating-non-owner',
        [floatingRepository],
        'non_owner'
      )
      const { parent, token: revoked } = floatingGrant('fixture-floating-revoked', [
        floatingRepository
      ])
      revokeSessionToken(parent.payload.tokenId)
      const services = { loadCredential: vi.fn(), fetch: vi.fn() }
      const explicitArgs = ['7', '-R', 'fixture/repo']
      for (const [capability, args, expected] of [
        [token, ['7'], 'choose a repository'],
        [token, ['https://github.com/fixture/repo/pull/7'], 'choose a repository'],
        [token, ['7', '-R', 'fixture/other'], 'outside the Home Chat scope'],
        [token, [...explicitArgs, '--repo', 'fixture/repo'], 'one GitHub repository'],
        [ambiguous, explicitArgs, 'multiple account bindings'],
        [nonOwner, explicitArgs, 'valid owner workspace capability'],
        [revoked, explicitArgs, 'valid owner workspace capability']
      ] as const) {
        await expect(
          runGithubBrokerCommand(capability, { command, args }, undefined, services)
        ).rejects.toThrow(expected)
      }
      expect(services.loadCredential).not.toHaveBeenCalled()
      expect(services.fetch).not.toHaveBeenCalled()
    }
  )

  it('keeps other PR operations and GitHub credentials out of narrower contexts', async () => {
    const { token } = floatingGrant('fixture-floating-other-ops', [floatingRepository])
    const identity = {
      ...owner,
      principalKind: 'bot' as const,
      sessionId: 'fixture-issues-only'
    }
    const parent = issueSessionCapabilityToken(identity)
    const bot = issueSessionCapabilityToken({
      ...identity,
      github: {
        ...floatingRepository,
        botProjectId: 'fixture-project',
        botGrantId: 'fixture-grant',
        parentTokenId: parent.payload.tokenId,
        writable: true
      }
    })
    const services = { loadCredential: vi.fn(), fetch: vi.fn() }
    for (const command of ['pr list', 'pr comment', 'pr merge', 'api', 'auth token']) {
      await expect(
        runGithubBrokerCommand(token, { command, args: [] }, undefined, services)
      ).rejects.toThrow('from the repository’s Knotport workspace')
    }
    for (const command of ['pr view', 'pr checks', 'auth status', 'auth token']) {
      await expect(
        runGithubBrokerCommand(
          bot.token,
          { command, args: ['7', '-R', 'fixture/repo'] },
          undefined,
          services,
          undefined,
          () => true
        )
      ).rejects.toThrow('Use the repository workspace')
    }
    expect(services.loadCredential).not.toHaveBeenCalled()
    expect(services.fetch).not.toHaveBeenCalled()
  })
})

describe('GitHub operation broker', () => {
  it('revokes the same open bot home capability when its owner clears, switches, or removes the project repository', async () => {
    const repository = 'fixture/repo'
    const project: Project = {
      id: 'fixture-project',
      displayName: 'Fixture',
      badgeColor: '',
      sourceRepoIds: ['fixture-repo'],
      createdAt: 1,
      updatedAt: 1
    }
    const repo: Repo = {
      id: 'fixture-repo',
      displayName: 'Fixture',
      badgeColor: '',
      addedAt: 1,
      path: '/fixture/repo',
      gitRemoteIdentity: {
        canonicalKey: `github.com/${repository}`,
        remoteName: 'origin',
        remoteUrl: `https://github.com/${repository}`
      }
    }
    const parent = issueSessionCapabilityToken({
      ...owner,
      principalKind: 'bot',
      sessionId: 'open-home'
    })
    const { token } = issueSessionCapabilityToken({
      ...owner,
      principalKind: 'bot',
      sessionId: 'open-home',
      github: {
        repository,
        botProjectId: project.id,
        botGrantId: 'legacy',
        parentTokenId: parent.payload.tokenId,
        writable: true
      }
    })
    const original = {
      id: owner.botId,
      projectId: project.id as string | undefined,
      paused: false,
      projectGitHubIssueRepo: {
        projectId: project.id,
        repoId: repo.id,
        repository,
        grantId: undefined as string | undefined
      }
    }
    let bot:
      | typeof original
      | (Omit<typeof original, 'projectGitHubIssueRepo'> & { projectGitHubIssueRepo?: undefined }) =
      original
    let projects = [project]
    const store = { getProjects: () => projects, getRepoForHost: () => repo }
    const services = {
      loadCredential: vi.fn(async () => credentialLease),
      fetch: vi.fn(async () => Response.json({ number: 1 }))
    }
    const run = (command = 'issue list', args = ['--repo', repository]) =>
      runGithubBrokerCommand(
        token,
        { command, args },
        undefined,
        services,
        undefined,
        (principal) => botHomeGithubGrantIsCurrent(principal, bot, store)
      )
    await expect(run()).resolves.toMatchObject({ data: { number: 1 } })
    await expect(run('api', [`repos/${repository}`])).rejects.toThrow(
      'Use the repository workspace'
    )
    await expect(run('issue list', ['-R', 'fixture/other'])).rejects.toThrow(
      'outside the session repository scope'
    )

    bot = { ...original, projectGitHubIssueRepo: undefined }
    await expect(run()).rejects.toThrow('GitHub issue access for this bot changed')
    bot = {
      ...original,
      projectGitHubIssueRepo: { ...original.projectGitHubIssueRepo, grantId: 'new-grant' }
    }
    await expect(run()).rejects.toThrow('GitHub issue access for this bot changed')
    bot = { ...original, projectId: 'different-project' }
    await expect(run()).rejects.toThrow('GitHub issue access for this bot changed')
    bot = original
    projects = [{ ...project, sourceRepoIds: [] }]
    await expect(run()).rejects.toThrow('GitHub issue access for this bot changed')
    expect(services.loadCredential).toHaveBeenCalledTimes(1)
    expect(services.fetch).toHaveBeenCalledTimes(1)
  })

  it('reuses a merge identity once and drops it when the workspace capability is revoked', async () => {
    const { parent, token } = grants('github-merge-reuse')
    const approval: WriteApprovalRequest = {
      id: 'fixture-reusable-approval',
      botId: 'fixture',
      connectorId: 'github',
      accountId: 'fixture-owner',
      action: GITHUB_BROKER_MERGE_ACTION,
      payload: {},
      summary: 'Merge fixture pull request',
      status: 'approved',
      createdAt: 0
    }
    const cached = vi
      .spyOn(credentials, 'readCachedGithubBrokerCredential')
      .mockResolvedValue(credentialLease)
    try {
      rememberGithubMergeIdentity(approval, token, credential)
      await expect(reuseGithubMergeIdentity(approval, 'fixture/repo')).resolves.toBe(credential)
      await expect(reuseGithubMergeIdentity(approval, 'fixture/repo')).resolves.toBeUndefined()
      rememberGithubMergeIdentity(approval, token, credential)
      revokeSessionToken(parent.payload.tokenId)
      await expect(reuseGithubMergeIdentity(approval, 'fixture/repo')).resolves.toBeUndefined()
    } finally {
      cached.mockRestore()
    }
  })

  it('requires a GitHub capability for the native warmup probe and keeps the probe upstream-free', async () => {
    const { parent, token } = grants('github-warmup')
    const services = {
      loadCredential: async () => {
        throw new Error('The warmup probe tried to read a credential')
      },
      fetch: async () => {
        throw new Error('The warmup probe tried to call GitHub')
      }
    }
    const request = { command: GITHUB_BROKER_WARMUP_COMMAND, args: [] }
    await expect(
      runGithubBrokerCommand(parent.token, request, undefined, services)
    ).rejects.toThrow('valid owner workspace capability')
    await expect(runGithubBrokerCommand(token, request, undefined, services)).resolves.toEqual({
      data: null
    })
  })

  it('requires an approved merge and rejects a credential for a different GitHub account', async () => {
    const approval: WriteApprovalRequest = {
      id: 'fixture-approval',
      botId: 'fixture',
      connectorId: 'github',
      accountId: 'fixture-owner',
      action: GITHUB_BROKER_MERGE_ACTION,
      payload: {
        repo: 'fixture/repo',
        account: 'fixture-owner',
        pullNumber: 1,
        head: 'a'.repeat(40),
        method: 'squash'
      },
      summary: 'Merge fixture pull request',
      status: 'pending',
      createdAt: 0
    }
    const upstream: string[] = []
    const services = {
      load: async () => credential,
      active: async () => credential,
      request: async (url: string) => {
        upstream.push(url)
        return Response.json({ login: 'different-account' })
      }
    }
    await expect(executeApprovedGithubBrokerMerge(approval, services)).rejects.toThrow('Invalid')
    expect(upstream).toEqual([])
    await expect(
      executeApprovedGithubBrokerMerge({ ...approval, status: 'approved' }, services)
    ).rejects.toThrow('has changed')
    expect(upstream).toEqual(['https://api.github.com/user'])
  })

  it('withholds a credential split across raw response chunks', async () => {
    const { token } = grants('github-raw-stream')
    const encoded = new TextEncoder()
    const received: Uint8Array[] = []
    const services = {
      loadCredential: async () => credentialLease,
      fetch: async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(encoded.encode(`safe:${credential.slice(0, 10)}`))
              controller.enqueue(encoded.encode(`${credential.slice(10)}:end`))
              controller.close()
            }
          })
        )
    }
    await expect(
      runGithubBrokerCommand(
        token,
        { command: 'api', args: ['user'], raw: true },
        undefined,
        services,
        async (chunks) => {
          for await (const chunk of chunks) {
            received.push(chunk)
          }
        }
      )
    ).rejects.toThrow('protected credential')
    expect(Buffer.concat(received).toString()).toBe('')
  })

  it('uses the credential only for the pinned upstream and refuses unscoped or revoked callers', async () => {
    const { parent, token } = grants('github-read')
    const seen: string[] = []
    const services = {
      loadCredential: async () => credentialLease,
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        seen.push(String(input))
        expect(new Headers(init?.headers).get('Authorization')).toBe(`Bearer ${credential}`)
        expect(init?.redirect).toBe('error')
        return Response.json({ login: 'fixture-user' })
      }
    }
    const read = { command: 'api', args: ['user'] }
    await expect(runGithubBrokerCommand(token, read, undefined, services)).resolves.toEqual({
      data: { login: 'fixture-user' },
      format: undefined
    })
    expect(seen).toEqual(['https://api.github.com/user'])
    for (const request of [
      { command: 'auth token', args: [] },
      { command: 'auth status', args: ['--show-token'] },
      { command: 'api', args: ['repos/other/repo'] },
      { command: 'api', args: ['repos/fixture/repo/%2e%2e'] }
    ]) {
      await expect(runGithubBrokerCommand(token, request, undefined, services)).rejects.toThrow()
    }
    await expect(runGithubBrokerCommand(parent.token, read, undefined, services)).rejects.toThrow()
    revokeSessionToken(parent.payload.tokenId)
    await expect(runGithubBrokerCommand(token, read, undefined, services)).rejects.toThrow()
    expect(seen).toHaveLength(1)
  })

  it('only proceeds with pull request writes for an untainted writable session', async () => {
    const { token } = grants('github-write')
    const { token: readOnly } = grants('github-read-only', false)
    const writes: [string, unknown][] = []
    const services = {
      loadCredential: async () => credentialLease,
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === 'GET') {
          return Response.json({ default_branch: 'main' })
        }
        writes.push([String(input), JSON.parse(String(init?.body))])
        return Response.json({ html_url: 'https://github.com/fixture/repo/pull/1' })
      }
    }
    const create = { command: 'pr create', args: ['--title=Fixture', '--body='], branch: 'feature' }
    await runGithubBrokerCommand(token, create, undefined, services)
    await runGithubBrokerCommand(
      token,
      { command: 'pr review', args: ['1', '--approve', '--body=Fixture review'] },
      undefined,
      services
    )
    expect(writes).toEqual([
      [
        'https://api.github.com/repos/fixture/repo/pulls',
        { title: 'Fixture', head: 'feature', base: 'main', body: '', draft: false }
      ],
      [
        'https://api.github.com/repos/fixture/repo/pulls/1/reviews',
        { event: 'APPROVE', body: 'Fixture review' }
      ]
    ])
    await expect(runGithubBrokerCommand(readOnly, create, undefined, services)).rejects.toThrow(
      'read-only'
    )
    markSessionTainted('github-write', 'shared_group_message')
    await expect(runGithubBrokerCommand(token, create, undefined, services)).rejects.toThrow()
    expect(writes).toHaveLength(2)
  })

  it('checks GraphQL scope before a read or mutation can escape the enrolled repository', async () => {
    const { token } = grants('github-graphql-write')
    const { token: readOnly } = grants('github-graphql-read', false)
    const seen: string[] = []
    const services = {
      loadCredential: async () => credentialLease,
      fetch: async (_input: RequestInfo | URL, init?: RequestInit) => {
        const { query, variables } = JSON.parse(String(init?.body))
        seen.push(query)
        return Response.json(
          variables?.id
            ? {
                data: {
                  node: {
                    __typename: 'Issue',
                    repository: {
                      nameWithOwner: variables.id === 'fixture-id' ? 'fixture/repo' : 'other/repo'
                    }
                  }
                }
              }
            : { data: {} }
        )
      }
    }
    const call = (capability: string, query: string) =>
      runGithubBrokerCommand(
        capability,
        { command: 'api', args: ['graphql', '-f', `query=${query}`] },
        undefined,
        services
      )
    await call(
      readOnly,
      '{ repository(owner:"fixture", name:"repo") { issues(first:5) { nodes { title } } } }'
    )
    await expect(call(token, '{ repository(owner:"other", name:"repo") { id } }')).rejects.toThrow()
    await expect(
      call(
        token,
        '{ repository(owner:"fixture", name:"repo") { owner { ... on User { pullRequests(first:5) { nodes { title } } } } } }'
      )
    ).rejects.toThrow()
    const addComment = (id: string) =>
      `mutation { addComment(input:{subjectId:"${id}",body:"Fixture"}) { subject { id } } }`
    await expect(call(readOnly, addComment('fixture-id'))).rejects.toThrow('read-only')
    await expect(call(token, addComment('other-id'))).rejects.toThrow('mutation target')
    await expect(
      call(
        token,
        'mutation { mergePullRequest(input:{pullRequestId:"fixture-id"}) { __typename } addComment(input:{subjectId:"fixture-id",body:"Fixture"}) { subject { id } } }'
      )
    ).rejects.toThrow('separate')
    await call(token, addComment('fixture-id'))
    expect(seen).toHaveLength(4)
    expect(seen.filter((query) => query.includes('addComment'))).toEqual([addComment('fixture-id')])
  })
})
