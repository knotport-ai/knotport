// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { runWorkspacePortScanForTarget } from '@/lib/workspace-ports/workspace-port-scan-client'
import { TaskFolderUnifiedSourceControl } from './TaskFolderUnifiedSourceControl'
import { TaskFolderRepoCard } from './TaskFolderRepoCard'

const ANCHOR_ROOT = '/tmp/task-folder/anchor'
const MEMBER_ROOT = '/tmp/task-folder/member-b'

describe('TaskFolderUnifiedSourceControl and TaskFolderRepoCard failures', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('shows redacted git hook and push errors under action+repo titles and tracks All-view vs anchor mount', async () => {
    const toastErrorSpy = vi.spyOn(toast, 'error').mockImplementation(() => '')
    const onAnchorMountedChange = vi.fn()
    const prevApi = Reflect.get(window, 'api')
    Reflect.set(window, 'api', {
      projects: {
        getMultiRepoStatus: vi.fn(async () => ({
          repositories: [
            {
              rootPath: ANCHOR_ROOT,
              displayName: 'anchor',
              branch: 'feature/x',
              changes: [
                {
                  path: 'src/app.ts',
                  staged: false,
                  unstaged: true,
                  untracked: false,
                  indexStatus: ' ',
                  worktreeStatus: 'M'
                }
              ]
            },
            {
              rootPath: MEMBER_ROOT,
              displayName: 'member-b',
              branch: 'feature/x',
              changes: [
                {
                  path: 'src/lib.ts',
                  staged: false,
                  unstaged: true,
                  untracked: false,
                  indexStatus: ' ',
                  worktreeStatus: 'M'
                }
              ]
            }
          ]
        })),
        commitCompanionMember: vi.fn(async ({ memberRootPath }: { memberRootPath: string }) => {
          if (memberRootPath === ANCHOR_ROOT) {
            throw new Error(
              "Error invoking remote method 'projects:commitCompanionMember': Error: husky - pre-commit hook exited with code 1 (token=sk-reviewfake0123456789abcdefXYZ)"
            )
          }
          throw new Error('nothing to commit, working tree clean')
        }),
        pushCompanionMember: vi.fn(async () => {
          throw new Error(
            '! [rejected] feature/x -> feature/x (non-fast-forward) token=sk-reviewfake0123456789abcdefXYZ'
          )
        }),
        getCompanionFileDiff: vi.fn(async () => ({ diff: '' }))
      }
    })

    try {
      render(
        <TooltipProvider>
          <TaskFolderUnifiedSourceControl
            worktreeId="wt-1"
            taskFolderRoot="/tmp/task-folder"
            members={[
              {
                memberId: 'm1',
                repoId: 'r1',
                displayName: 'anchor',
                kind: 'git',
                sourcePath: ANCHOR_ROOT,
                checkoutPath: ANCHOR_ROOT,
                relativePath: 'anchor',
                branch: 'feature/x'
              },
              {
                memberId: 'm2',
                repoId: 'r2',
                displayName: 'member-b',
                kind: 'git',
                sourcePath: MEMBER_ROOT,
                checkoutPath: MEMBER_ROOT,
                relativePath: 'member-b',
                branch: 'feature/x'
              }
            ]}
            anchorCheckoutPath={ANCHOR_ROOT}
            onAnchorMountedChange={onAnchorMountedChange}
            anchorContent={<div data-testid="anchor-compare-content">Anchor view</div>}
          />
        </TooltipProvider>
      )

      await waitFor(() => {
        expect(screen.getByText('app.ts')).toBeTruthy()
      })
      // In default All view, anchorContent is not mounted so header status must stay visible.
      expect(onAnchorMountedChange).toHaveBeenLastCalledWith(false)

      // Batch commit: lists each repo with its own redacted git error.
      const msgInput = screen.getByPlaceholderText(/Commit message for/i)
      fireEvent.change(msgInput, { target: { value: 'feat: test' } })
      fireEvent.click(screen.getByRole('button', { name: /Stage all & commit/i }))
      await waitFor(() => {
        expect(toastErrorSpy).toHaveBeenCalledWith(
          'Couldn’t commit some repositories',
          expect.objectContaining({
            description: expect.stringContaining('anchor: husky - pre-commit hook exited')
          })
        )
      })
      const batchCall = toastErrorSpy.mock.calls[0]!
      const batchOpts = batchCall[1]
      const batchDesc =
        typeof batchOpts === 'object' && batchOpts !== null && 'description' in batchOpts
          ? String(batchOpts.description)
          : ''
      expect(batchDesc).toContain('member-b: nothing to commit')
      expect(batchDesc).not.toContain('Error invoking remote method')
      expect(batchDesc).not.toContain('sk-reviewfake0123456789abcdefXYZ')

      // Single push: action + repo title with redacted non-fast-forward message.
      toastErrorSpy.mockClear()
      const pushButtons = screen.getAllByRole('button', { name: 'Push & PR' })
      fireEvent.click(pushButtons[0]!)
      await waitFor(() => {
        expect(toastErrorSpy).toHaveBeenCalledWith(
          'Couldn’t push anchor',
          expect.objectContaining({
            description: expect.stringContaining('non-fast-forward')
          })
        )
      })
      const pushOpts = toastErrorSpy.mock.calls[0]![1]
      const pushDesc =
        typeof pushOpts === 'object' && pushOpts !== null && 'description' in pushOpts
          ? String(pushOpts.description)
          : ''
      expect(pushDesc).not.toContain('sk-reviewfake0123456789abcdefXYZ')

      // Selecting anchor repo mounts anchorContent and informs panel-ready.
      fireEvent.click(screen.getByRole('button', { name: /^anchor\s*1$/i }))
      await waitFor(() => {
        expect(screen.getByTestId('anchor-compare-content')).toBeTruthy()
        expect(onAnchorMountedChange).toHaveBeenLastCalledWith(true)
      })
    } finally {
      Reflect.set(window, 'api', prevApi)
    }
  })

  it('renders a row EmptyState with redacted Details and working Try again when companion diff fails', async () => {
    let failOnce = true
    const getCompanionFileDiff = vi.fn(async () => {
      if (failOnce) {
        failOnce = false
        throw new Error('fatal: bad revision HEAD token=sk-reviewfake0123456789abcdefXYZ')
      }
      return { diff: '+const recovered = true' }
    })
    const prevApi = Reflect.get(window, 'api')
    Reflect.set(window, 'api', {
      projects: { getCompanionFileDiff }
    })

    try {
      render(
        <TooltipProvider>
          <TaskFolderRepoCard
            worktreeId="wt-1"
            repo={{
              rootPath: MEMBER_ROOT,
              relativePath: 'member-b',
              displayName: 'member-b',
              branch: 'feature/x',
              upstream: null,
              ahead: 0,
              behind: 0,
              changes: [
                {
                  path: 'src/lib.ts',
                  staged: false,
                  unstaged: true,
                  untracked: false,
                  indexStatus: ' ',
                  worktreeStatus: 'M'
                }
              ]
            }}
            showIncludeToggle={false}
            included
            onToggleInclude={() => undefined}
            defaultExpanded
            isPushing={false}
            onPushAndPr={() => undefined}
          />
        </TooltipProvider>
      )

      fireEvent.click(screen.getByRole('button', { name: /lib\.ts/i }))
      expect(await screen.findByText('Couldn’t load this diff')).toBeTruthy()
      expect(screen.queryByText(/fatal: bad revision|sk-reviewfake/)).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Details' }))
      expect(screen.getByText(/fatal: bad revision/)).toBeTruthy()
      expect(screen.queryByText(/sk-reviewfake0123456789abcdefXYZ/)).toBeNull()

      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      expect(await screen.findByText('+const recovered = true')).toBeTruthy()
      expect(getCompanionFileDiff).toHaveBeenCalledTimes(2)
    } finally {
      Reflect.set(window, 'api', prevApi)
    }
  })

  it('drops an unknown unsupportedCode from a newer server instead of throwing invalid response', async () => {
    const prevApi = Reflect.get(window, 'api')
    Reflect.set(window, 'api', {
      workspacePorts: {
        scan: vi.fn(async () => ({
          platform: 'linux',
          scannedAt: 12345,
          ports: [],
          unavailableReason: 'Future unsupported host kind.',
          unsupportedCode: 'future-host-v9'
        }))
      }
    })
    try {
      const scan = await runWorkspacePortScanForTarget({ kind: 'local' })
      expect(scan.unavailableReason).toBe('Future unsupported host kind.')
      expect(scan.unsupportedCode).toBeUndefined()
    } finally {
      Reflect.set(window, 'api', prevApi)
    }
  })
})
