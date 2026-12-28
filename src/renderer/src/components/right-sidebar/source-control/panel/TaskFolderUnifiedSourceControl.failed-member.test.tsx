// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { TaskFolderUnifiedSourceControl } from './TaskFolderUnifiedSourceControl'

const ANCHOR_ROOT = '/tmp/task-folder/anchor'
const MEMBER_ROOT = '/tmp/task-folder/member-b'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

// A member whose status couldn't be read says so in its card. Refresh repositories reads the whole
// list again, and the card offers no second, identical way.
it('offers one way to read a failed member repository again', async () => {
  const getMultiRepoStatus = vi.fn(async () => ({
    repositories: [
      {
        rootPath: MEMBER_ROOT,
        displayName: 'member-b',
        branch: 'feature/x',
        changes: [],
        error: 'fatal: not a git repository'
      }
    ]
  }))
  vi.stubGlobal('api', { projects: { getMultiRepoStatus } })
  try {
    render(
      <TooltipProvider>
        <TaskFolderUnifiedSourceControl
          worktreeId="wt-member"
          taskFolderRoot="/tmp/task-folder"
          members={[]}
          anchorCheckoutPath={ANCHOR_ROOT}
          anchorContent={<div>Anchor view</div>}
        />
      </TooltipProvider>
    )
    // The card's own header, not the filter bar's button of the same name, opens it.
    const include = await screen.findByRole('checkbox', { name: 'Include member-b in batch' })
    const header = within(include.closest('section')!).getByRole('button', { name: /^member-b/ })
    fireEvent.click(header)
    expect(await screen.findByText('Couldn’t read member-b')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    expect(getMultiRepoStatus).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Refresh repositories' }))
    expect(getMultiRepoStatus).toHaveBeenCalledTimes(2)
    expect(getMultiRepoStatus.mock.calls[1]).toEqual(getMultiRepoStatus.mock.calls[0])
  } finally {
    vi.unstubAllGlobals()
  }
})
