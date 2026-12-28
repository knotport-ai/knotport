// @vitest-environment happy-dom
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { runWorkspacePortScanForTarget } from '@/lib/workspace-ports/workspace-port-scan-client'
import { TaskFolderUnifiedSourceControl } from './TaskFolderUnifiedSourceControl'
import { TaskFolderRepoCard } from './TaskFolderRepoCard'

const ANCHOR_ROOT = '/tmp/task-folder/anchor'
const MEMBER_ROOT = '/tmp/task-folder/member-b'

function renderToastDescription(toastCall: readonly unknown[]): HTMLElement {
  const opts = toastCall[1]
  const description =
    typeof opts === 'object' && opts !== null && 'description' in opts
      ? (opts.description as React.ReactNode)
      : null
  const { container } = render(<div data-testid="toast-desc">{description}</div>)
  return container
}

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
              [
                "Error invoking remote method 'projects:commitCompanionMember': Error: [STARTED] Preparing lint-staged...",
                '[COMPLETED] Preparing lint-staged...',
                '[STARTED] Running tasks for staged files...',
                '[FAILED] eslint --max-warnings=0 [FAILED]',
                'husky - pre-commit script failed (code 1) token=sk-reviewfake0123456789abcdefXYZ'
              ].join('\n')
            )
          }
          throw new Error(
            [
              "Error invoking remote method 'projects:commitCompanionMember': Error: Command failed: git commit -m 'feat: test'",
              'nothing to commit, working tree clean'
            ].join('\n')
          )
        }),
        pushCompanionMember: vi.fn(async () => {
          throw new Error(
            [
              "Error invoking remote method 'projects:pushCompanionMember': Error: To ../remote.git",
              ' ! [rejected]        main -> main (fetch first)',
              "error: failed to push some refs to '../remote.git'",
              'hint: Updates were rejected because the remote contains work that you do not',
              "hint: … 'git pull' before pushing again."
            ].join('\n')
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

      // Batch commit: renders each repository in its own whitespace-pre-line block with redacted hook failure.
      const msgInput = screen.getByPlaceholderText(/Commit message for/i)
      fireEvent.change(msgInput, { target: { value: 'feat: test' } })
      fireEvent.click(screen.getByRole('button', { name: /Stage all & commit/i }))
      await waitFor(() => {
        expect(toastErrorSpy).toHaveBeenCalledWith(
          'Couldn’t commit some repositories',
          expect.objectContaining({ description: expect.anything() })
        )
      })
      const batchContainer = renderToastDescription(toastErrorSpy.mock.calls[0]!)
      const repoRows = batchContainer.querySelectorAll('.whitespace-pre-line')
      expect(repoRows).toHaveLength(2)
      expect(repoRows[0]!.textContent).toContain('anchor:')
      expect(repoRows[0]!.textContent).toContain('husky - pre-commit script failed (code 1)')
      expect(repoRows[0]!.textContent).not.toContain('Error invoking remote method')
      expect(repoRows[0]!.textContent).not.toContain('sk-reviewfake0123456789abcdefXYZ')
      expect(repoRows[1]!.textContent).toContain('member-b: nothing to commit, working tree clean')
      expect(repoRows[1]!.textContent).not.toContain('Command failed:')

      // Single push: action + repo title with multiline rejected push, error, and pull hint.
      toastErrorSpy.mockClear()
      const pushButtons = screen.getAllByRole('button', { name: 'Push & PR' })
      fireEvent.click(pushButtons[0]!)
      await waitFor(() => {
        expect(toastErrorSpy).toHaveBeenCalledWith(
          'Couldn’t push anchor',
          expect.objectContaining({ description: expect.anything() })
        )
      })
      const pushContainer = renderToastDescription(toastErrorSpy.mock.calls[0]!)
      const pushBlock = pushContainer.querySelector('.whitespace-pre-line')
      expect(pushBlock).toBeTruthy()
      const pushText = pushBlock!.textContent ?? ''
      expect(pushText).toContain('! [rejected]        main -> main (fetch first)')
      expect(pushText).toContain("error: failed to push some refs to '../remote.git'")
      expect(pushText).toContain("hint: … 'git pull' before pushing again.")
      expect(pushText).not.toContain('To ../remote.git')
      expect(pushText).not.toContain('Error invoking remote method')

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

  it('handles a file named constructor without falsely matching Object.prototype in diff state', async () => {
    let shouldFail = false
    const getCompanionFileDiff = vi.fn(async () => {
      if (shouldFail) {
        shouldFail = false
        throw new Error('fatal: bad object')
      }
      return { diff: '+export const ctor = 1' }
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
                  path: 'constructor',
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

      // Opening `constructor` when healthy must show its diff, not a false failed state.
      fireEvent.click(screen.getByRole('button', { name: /constructor/i }))
      expect(await screen.findByText('+export const ctor = 1')).toBeTruthy()
      expect(screen.queryByText('Couldn’t load this diff')).toBeNull()

      // Closing and re-opening with a real failure shows failed state, and Try again clears it.
      shouldFail = true
      fireEvent.click(screen.getByRole('button', { name: /constructor/i }))
      fireEvent.click(screen.getByRole('button', { name: /constructor/i }))
      expect(await screen.findByText('Couldn’t load this diff')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      expect(await screen.findByText('+export const ctor = 1')).toBeTruthy()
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
