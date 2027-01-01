// @vitest-environment happy-dom
// The task folder's "1/2 PRs" counts only once every branch's pull request lookup has answered: nothing
// while one is out, nothing while one was refused before it ever answered. The badge still opens, and
// Refresh pull requests looks the refused one up again.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { MultiRepoRepositoryStatus } from '../../../../../../shared/project/source-control/multi-repo-source-control-types'
import type { HostedReviewInfo } from '../../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import { useAppStore } from '@/store/index'
import { TaskFolderPrStatusBadge } from './TaskFolderPrStatusBadge'

afterEach(cleanup)

const repo = (name: string): MultiRepoRepositoryStatus => ({
  rootPath: `/tmp/task/${name}`,
  relativePath: name,
  displayName: name,
  branch: 'feature/x',
  upstream: null,
  ahead: 0,
  behind: 0,
  changes: []
})
const open: HostedReviewInfo = {
  provider: 'github',
  number: 7,
  title: 'Add search',
  state: 'open',
  url: 'https://example.test/pr/7',
  status: 'success',
  updatedAt: '2026-01-01T00:00:00Z',
  mergeable: 'MERGEABLE'
}

it('counts the pull requests only once every lookup has answered', async () => {
  const lookups = new Map<
    string,
    { resolve: (review: HostedReviewInfo | null) => void; reject: (error: Error) => void }
  >()
  const fetchHostedReviewForBranch = vi.fn(
    (sourcePath: string) =>
      new Promise<HostedReviewInfo | null>((resolve, reject) =>
        lookups.set(sourcePath, { resolve, reject })
      )
  )
  useAppStore.setState({ fetchHostedReviewForBranch })
  render(
    <TaskFolderPrStatusBadge
      repositories={[repo('api'), repo('web')]}
      members={[]}
      onPushAndPr={() => {}}
    />
  )
  expect(screen.queryByText(/PRs/)).toBeNull()
  await act(async () => lookups.get('/tmp/task/api')!.resolve(open))
  expect(screen.queryByText(/PRs/)).toBeNull()
  await act(async () => lookups.get('/tmp/task/web')!.reject(new Error('rate limited')))
  expect(screen.queryByText(/PRs/)).toBeNull()
})

it('shows the count once both lookups answer', async () => {
  useAppStore.setState({
    fetchHostedReviewForBranch: vi.fn(async (sourcePath: string) =>
      sourcePath.endsWith('api') ? open : null
    )
  })
  render(
    <TaskFolderPrStatusBadge
      repositories={[repo('api'), repo('web')]}
      members={[]}
      onPushAndPr={() => {}}
    />
  )
  expect(await screen.findByText('1/2 PRs')).toBeTruthy()
})

it('looks up a refused first lookup again from the badge, and counts once it answers', async () => {
  let refuse = true
  const fetchHostedReviewForBranch = vi.fn(async (sourcePath: string) => {
    if (sourcePath.endsWith('web') && refuse) {
      throw new Error('rate limited')
    }
    return sourcePath.endsWith('api') ? open : null
  })
  useAppStore.setState({ fetchHostedReviewForBranch })
  render(
    <TaskFolderPrStatusBadge
      repositories={[repo('api'), repo('web')]}
      members={[]}
      onPushAndPr={() => {}}
    />
  )
  const badge = await screen.findByRole('button', { name: 'Pull requests across repositories' })
  await act(async () => {})
  expect(fetchHostedReviewForBranch).toHaveBeenCalledTimes(2)
  expect(screen.queryByText(/PRs/)).toBeNull()

  fireEvent.click(badge)
  // The refused branch claims neither a pull request nor its absence.
  expect(screen.getByText('#7')).toBeTruthy()
  expect(screen.queryAllByRole('button', { name: 'Create PR' })).toHaveLength(0)
  expect(screen.queryByText('No PR')).toBeNull()
  refuse = false
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Refresh pull requests' }))
  })
  expect(fetchHostedReviewForBranch).toHaveBeenCalledTimes(4)
  expect(fetchHostedReviewForBranch).toHaveBeenLastCalledWith(
    '/tmp/task/web',
    'feature/x',
    expect.objectContaining({ force: true, userRefresh: true })
  )
  expect(await screen.findByText('1/2 PRs')).toBeTruthy()
})
