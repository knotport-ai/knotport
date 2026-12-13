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
import { issueSessionCapabilityToken, revokeSessionToken } from './session-capability-token'
import { markSessionTainted } from './taint-policy'

const owner = { principalKind: 'worker', botId: 'fixture', actsFor: 'owner' } as const
const credential = 'synthetic-owner-credential'

function grants(sessionId: string, writable = true) {
  const principal = { ...owner, sessionId }
  const parent = issueSessionCapabilityToken(principal)
  const token = issueSessionCapabilityToken({
    ...principal,
    github: { repository: 'fixture/repo', parentTokenId: parent.payload.tokenId, writable }
  })
  return { parent, token: token.token }
}

describe('GitHub operation broker', () => {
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
      .mockReturnValue(Promise.resolve(credential))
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
      loadCredential: async () => credential,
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
      loadCredential: async () => credential,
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
      loadCredential: async () => credential,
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
      loadCredential: async () => credential,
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
