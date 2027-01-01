// @vitest-environment happy-dom
// A folder's nested repositories through later reads: a refused refresh keeps them and says so once, an
// answer takes the notice away, and an older read that lands after a newer one changes nothing.
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { FolderWorkspaceNestedReposSection } from './FolderWorkspaceNestedReposSection'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const repo = (name: string) => ({
  rootPath: `/tmp/folder/${name}`,
  displayName: name,
  branch: 'main',
  changes: []
})
const NOTICE = 'Couldn’t refresh repositories. Showing the last read.'

function reads() {
  const pending: { resolve: (value: unknown) => void; reject: (error: Error) => void }[] = []
  const getMultiRepoStatus = vi.fn(
    () => new Promise((resolve, reject) => pending.push({ resolve, reject }))
  )
  vi.stubGlobal('api', { projects: { getMultiRepoStatus } })
  return { pending, getMultiRepoStatus }
}

it('keeps its repositories through a refused refresh, says so once, and drops the notice on an answer', async () => {
  const { pending } = reads()
  const folder = makeFolderWorkspace({ id: 'nested', folderPath: '/tmp/folder' })
  const view = render(
    <FolderWorkspaceNestedReposSection folderWorkspace={folder} refreshTick={0} />
  )
  await act(async () => pending[0]!.resolve({ repositories: [repo('api')] }))
  expect(screen.getByText('Workspace repositories (1)')).toBeTruthy()

  view.rerender(<FolderWorkspaceNestedReposSection folderWorkspace={folder} refreshTick={1} />)
  await act(async () => pending[1]!.reject(new Error('git is busy')))
  expect(screen.getAllByText(NOTICE)).toHaveLength(1)
  expect(screen.getByText('Workspace repositories (1)')).toBeTruthy()

  view.rerender(<FolderWorkspaceNestedReposSection folderWorkspace={folder} refreshTick={2} />)
  await act(async () => pending[2]!.resolve({ repositories: [repo('api')] }))
  expect(screen.queryByText(NOTICE)).toBeNull()
})

it('lets an older read that lands after a newer one change nothing', async () => {
  const { pending } = reads()
  const folder = makeFolderWorkspace({ id: 'nested-order', folderPath: '/tmp/folder' })
  const view = render(
    <FolderWorkspaceNestedReposSection folderWorkspace={folder} refreshTick={0} />
  )
  view.rerender(<FolderWorkspaceNestedReposSection folderWorkspace={folder} refreshTick={1} />)
  await act(async () => pending[1]!.resolve({ repositories: [repo('api'), repo('web')] }))
  await act(async () => pending[0]!.reject(new Error('git is busy')))
  expect(screen.getByText('Workspace repositories (2)')).toBeTruthy()
  expect(screen.queryByText(NOTICE)).toBeNull()
})
