// Perf contract for Item 149: Tasks -> GitHub -> PRs (All projects, is:pr is:open)
// Guards against regressions in cross-repo GraphQL batching, cross-worktree deduplication,
// inline repository merge-metadata hydration, count coalescing, and slow-repo batch isolation.
import { basename } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as GitExecFileModule from '../../../git/command-runner/git-exec-file'
import type * as GithubApiRepositoryModule from '../../repositories/github-api-repository'
import type * as GithubApiRepositoryRemoteProbeModule from '../../repositories/github-api-repository-remote-probe'

const mockCapture = vi.hoisted(() => vi.fn())
const mockGitExec = vi.hoisted(() => vi.fn())

vi.mock('../../../git/command-runner/process-capture/exec-file-capture', () => ({
  execFileCaptureToTermination: mockCapture
}))
vi.mock('../../../git/command-runner/host-routing/wsl-command-resolution', () => ({
  resolveCommand: (binary: string, args: string[], cwd?: string, distro?: string) => ({
    binary,
    args,
    cwd,
    wsl: distro ? { distro } : null,
    wslMode: null
  }),
  defaultWslCliDistroAsync: async () => null
}))
vi.mock('../../../git/command-runner/git-exec-file', async (importOriginal) => ({
  ...(await importOriginal<typeof GitExecFileModule>()),
  gitExecFileAsync: mockGitExec
}))

function canonicalSlugForPath(repoPath: string): { owner: string; repo: string; host: string } {
  const canonical = basename(repoPath).replace(/-wt\d+$/, '')
  return { owner: 'acme', repo: canonical, host: 'github.com' }
}

vi.mock('../../repositories/github-api-repository', async (importOriginal) => {
  const actual = await importOriginal<typeof GithubApiRepositoryModule>()
  return {
    ...actual,
    resolveIssueGitHubApiRepositorySource: async (repoPath: string) => ({
      source: canonicalSlugForPath(repoPath),
      fellBack: false
    })
  }
})
vi.mock('../../repositories/github-api-repository-remote-probe', async (importOriginal) => {
  const actual = await importOriginal<typeof GithubApiRepositoryRemoteProbeModule>()
  return {
    ...actual,
    getOriginGitHubApiRepository: async (repoPath: string) => canonicalSlugForPath(repoPath),
    getGitHubApiRepositoryForRemote: async () => null
  }
})

import { _resetRateLimitCache } from '../../api/rate-limit'
import { countWorkItems } from './count-work-items'
import { listWorkItems } from './list-work-items'

function parseGraphqlSearchFields(query: string) {
  return [
    ...query.matchAll(
      /(r\d+): search\(type: (ISSUE|ISSUE_ADVANCED), query: ("(?:[^"\\]|\\.)*"), first: (\d+)(?:, after: ("(?:[^"\\]|\\.)*"))?\)/g
    )
  ]
}

function buildPrBatchResponse(query: string): { stdout: string; stderr: string } {
  const fields = parseGraphqlSearchFields(query)
  const data: Record<string, unknown> = { rateLimit: { cost: 1 } }
  for (let i = 0; i < fields.length; i += 1) {
    const field = fields[i]
    const search = JSON.parse(field[3]) as string
    const slug = /repo:([^\s]+)/.exec(search)?.[1] ?? 'acme/unknown'
    const selection = query.slice(field.index, fields[i + 1]?.index ?? query.length)
    const nodes = selection.includes(' nodes {')
      ? Array.from({ length: 2 }, (_, idx) => ({
          __typename: 'PullRequest',
          number: 200 + idx,
          title: `${slug} PR #${200 + idx}`,
          state: 'OPEN',
          url: `https://github.com/${slug}/pull/${200 + idx}`,
          createdAt: '2026-12-09T10:00:00Z',
          updatedAt: '2026-12-10T06:00:00Z',
          isDraft: false,
          headRefName: `feature-${idx}`,
          baseRefName: 'main',
          headRefOid: `head-sha-${idx}`,
          headRepositoryOwner: { login: 'acme' },
          author: {
            __typename: 'User',
            login: 'octocat',
            avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
            name: 'Octocat'
          },
          labels: { nodes: [{ name: 'perf' }], pageInfo: { hasNextPage: false } },
          reviewRequests: { nodes: [], pageInfo: { hasNextPage: false } },
          repository: {
            viewerDefaultMergeMethod: 'SQUASH',
            mergeCommitAllowed: true,
            rebaseMergeAllowed: true,
            squashMergeAllowed: true,
            autoMergeAllowed: true
          }
        }))
      : undefined
    data[field[1]] = {
      issueCount: 2,
      pageInfo: { hasNextPage: false, endCursor: 'cursor-end' },
      ...(nodes ? { nodes } : {})
    }
  }
  return { stdout: JSON.stringify({ data }), stderr: '' }
}

describe('work-item-list GraphQL batching perf contract', () => {
  beforeEach(() => {
    vi.stubEnv('GH_HOST', 'github.com')
    vi.stubEnv('HOME', '/Users/test-home')
    vi.stubEnv('KNOTPORT_WORK_ITEM_PERF_CONTRACT', String(Math.random()))
    _resetRateLimitCache()
    mockCapture.mockReset()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('batches 15 projects (10 unique repos + 5 duplicate worktrees + counts) into O(1) GraphQL calls with zero N+1 merge-metadata probes', async () => {
    let ghCalls = 0
    let graphqlSearchCalls = 0
    let graphqlSearchAliases = 0
    let separateMergeMetadataCalls = 0
    let rateLimitCalls = 0

    mockCapture.mockImplementation(async (_binary: string, args: string[]) => {
      ghCalls += 1
      if (args.includes('rate_limit')) {
        rateLimitCalls += 1
        return { stdout: '{}', stderr: '' }
      }
      const query = args.find((arg) => arg.startsWith('query='))?.slice(6) ?? ''
      if (query.includes('viewerDefaultMergeMethod') && !query.includes('search(')) {
        separateMergeMetadataCalls += 1
        return { stdout: '{"data":{"repository":{}}}', stderr: '' }
      }
      graphqlSearchCalls += 1
      graphqlSearchAliases += parseGraphqlSearchFields(query).length
      return buildPrBatchResponse(query)
    })

    const projectPaths = [
      '/repos/alpha',
      '/repos/alpha-wt1',
      '/repos/alpha-wt2',
      '/repos/beta',
      '/repos/beta-wt1',
      '/repos/gamma',
      '/repos/gamma-wt1',
      '/repos/delta',
      '/repos/delta-wt1',
      '/repos/epsilon',
      '/repos/zeta',
      '/repos/eta',
      '/repos/theta',
      '/repos/iota',
      '/repos/kappa'
    ]

    const [listResults, countResults] = await Promise.all([
      Promise.all(projectPaths.map((p) => listWorkItems(p, 10, 'is:pr is:open', 1))),
      Promise.all(projectPaths.map((p) => countWorkItems(p, 'is:pr is:open')))
    ])

    // 10 unique repos packed into 2 batches of 5 (not 30+ N+1 calls).
    expect(ghCalls).toBe(2)
    expect(graphqlSearchCalls).toBe(2)
    expect(graphqlSearchAliases).toBe(10)
    expect(separateMergeMetadataCalls).toBe(0)
    expect(rateLimitCalls).toBe(0)

    expect(listResults.reduce((sum, result) => sum + result.items.length, 0)).toBe(30)
    expect(countResults.every((count) => count === 2)).toBe(true)
    const samplePr = listResults[0].items[0]
    expect(samplePr.autoMergeAllowed).toBe(true)
    expect(samplePr.mergeMethodSettings?.defaultMethod).toBe('squash')
  })

  it('isolates a hanging batch so the first fast batch resolves before the slow batch settles', async () => {
    let releaseSlowBatch!: () => void
    const slowGate = new Promise<void>((resolve) => {
      releaseSlowBatch = resolve
    })
    const settledRepos: string[] = []

    mockCapture.mockImplementation(async (_binary: string, args: string[]) => {
      const query = args.find((arg) => arg.startsWith('query='))?.slice(6) ?? ''
      if (query.includes('repo:acme/slow-repo')) {
        await slowGate
      }
      return buildPrBatchResponse(query)
    })

    const paths = [
      '/repos/fast-1',
      '/repos/fast-2',
      '/repos/fast-3',
      '/repos/fast-4',
      '/repos/fast-5',
      '/repos/fast-6',
      '/repos/fast-7',
      '/repos/fast-8',
      '/repos/fast-9',
      '/repos/slow-repo'
    ]

    const pending = paths.map((p) =>
      listWorkItems(p, 10, 'is:pr is:open', 1, undefined, null, true).then((res) => {
        settledRepos.push(basename(p))
        return res
      })
    )

    // Wait for the fast batch of 5 repos to resolve while slowGate is still held.
    await Promise.all(pending.slice(0, 5))
    expect(settledRepos).toEqual(['fast-1', 'fast-2', 'fast-3', 'fast-4', 'fast-5'])

    releaseSlowBatch()
    await Promise.all(pending)
    expect(settledRepos).toHaveLength(10)
  })
})
