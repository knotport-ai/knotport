import { defineFixture } from '../../../component-fixtures/component-fixture'
import { useAppStore } from '@/store'
import { ConfirmationDialogProvider } from '../../dismiss/confirmation/confirmation-dialog'
import { workItemDetailsCache } from '../load-item-details/work-item-details-cache'
import GitHubItemDialog from './github-item-dialog'
import { TaskBoardDetail } from '../../task-page/board/TaskBoardDetail'
import { githubTaskBoardItem } from '../../task-page/board/task-board-items'
import type { GitHubWorkItem } from '../../../../../shared/github/work-items/work-item-types'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../shared/worktree/types'
import { fixturePrDetails } from './github-item-dialog-fixture-pr'

// Synthetic data only: invented repo, author, workspace and links.
const REPO_ID = 'fixture-repo'
const ISSUE: GitHubWorkItem = {
  id: 'fixture-issue-4412',
  type: 'issue',
  number: 4412,
  title:
    'Pinned terminal layouts reset after two paired machines reconnect to one host within the retry window',
  state: 'open',
  url: 'https://github.com/sample-org/sample-repo/issues/4412',
  labels: ['bug'],
  updatedAt: '2026-01-05T09:00:00Z',
  author: 'sample-author',
  // Why: an empty avatar URL falls back to github.com/<login>.png, which can fetch a real account's picture.
  authorAvatarUrl: 'data:,',
  repoId: REPO_ID
}
const PR: GitHubWorkItem = {
  ...ISSUE,
  id: 'fixture-pr-4420',
  type: 'pr',
  number: 4420,
  title: 'Keep pinned terminal layouts when paired machines reconnect inside the retry window',
  url: 'https://github.com/sample-org/sample-repo/pull/4420',
  branchName: 'sample-author/keep-pinned-layouts'
}
const REPOS: Repo[] = [
  {
    id: REPO_ID,
    path: '/fixture/sample-repo',
    displayName: 'sample-repo',
    badgeColor: '#64748b',
    addedAt: 0
  }
]
const WORKSPACE: Worktree = {
  id: 'fixture-workspace',
  repoId: REPO_ID,
  path: '/fixture/sample-repo/pinned-layouts',
  displayName: 'pinned-layouts',
  branch: 'sample-author/pinned-layouts',
  head: 'abc123',
  isBare: false,
  isMainWorktree: false,
  comment: '',
  linkedIssue: ISSUE.number,
  linkedPR: null,
  linkedLinearIssue: null,
  isArchived: false,
  isUnread: false,
  isPinned: false,
  sortOrder: 0,
  lastActivityAt: 0
}

// Why: every GitHub read stays pending, so nothing reaches a network; with `answerPr` only the PR's details
// answer, from synthetic data.
function holdGitHubReads(attached: boolean, answerPr = false): () => void {
  return () => {
    workItemDetailsCache.clear()
    const gh = window.api.gh
    const held = Object.fromEntries(
      Object.entries(gh).map(([name, value]) => [
        name,
        typeof value === 'function' && !/^on[A-Z]/.test(name) ? () => new Promise(() => {}) : value
      ])
    )
    if (answerPr) {
      held.workItemDetails = async () => fixturePrDetails(PR)
    }
    Reflect.set(window.api, 'gh', held)
    useAppStore.setState({
      repos: REPOS,
      worktreesByRepo: { [REPO_ID]: attached ? [WORKSPACE] : [] }
    })
  }
}

const noop = () => {}
const NO_REPOS: Repo[] = []

// Why the visible one: the wide header's split button carries the same label but is hidden in a narrow pane.
function openWorkspaceMenu(frame: HTMLElement): void {
  const triggers = frame.querySelectorAll<HTMLElement>(
    '[aria-label="More issue workspace actions"]'
  )
  ;[...triggers]
    .find((trigger) => trigger.offsetParent !== null)
    ?.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' })
    )
}

function BoardPane({
  workItem,
  hostBar = false,
  readOnly = false
}: {
  workItem: GitHubWorkItem
  /** The board card carries the attached workspace, so its bar shows above the details. */
  hostBar?: boolean
  /** No repo path or runtime source: the item can't be edited, so no Status control. */
  readOnly?: boolean
}): React.JSX.Element {
  const item = githubTaskBoardItem(workItem, REPOS)
  const card = hostBar
    ? {
        item,
        column: 'in-progress' as const,
        workspace: WORKSPACE,
        agent: 'idle' as const,
        viewerReviewRequested: false,
        linkedPr: null
      }
    : null
  return (
    <ConfirmationDialogProvider>
      <div className="compact-type-scale flex h-[560px] justify-end bg-background text-foreground">
        <TaskBoardDetail
          item={item}
          card={card}
          onOpenWorkspace={noop}
          repos={readOnly ? NO_REPOS : REPOS}
          linearSourceContext={null}
          onUseGitHub={noop}
          onUseLinear={noop}
          onOpenLinearIssue={noop}
          onClose={noop}
        />
      </div>
    </ConfirmationDialogProvider>
  )
}

function ListPage({ workItem }: { workItem: GitHubWorkItem }): React.JSX.Element {
  return (
    <ConfirmationDialogProvider>
      <div className="compact-type-scale flex h-[520px] flex-col bg-background text-foreground">
        <GitHubItemDialog
          workItem={workItem}
          repoPath="/fixture/sample-repo"
          repoId={REPO_ID}
          backLabel="GitHub list"
          onUse={noop}
          onClose={noop}
        />
      </div>
    </ConfirmationDialogProvider>
  )
}

// Why: the fixture frame pads 16 px a side, so each width is the pane width plus 32: the board's 480 px detail
// aside (TASK_BOARD_DETAIL_WIDTH_CLASS), the List detail at the window's 600 px minimum (560) and a common
// full window (1100).
const BOARD_FRAME = 480 + 32
const LIST_NARROW_FRAME = 560 + 32
const LIST_WIDE_FRAME = 1100 + 32
export const boardIssue = defineFixture({
  width: BOARD_FRAME,
  setup: holdGitHubReads(true),
  render: () => <BoardPane workItem={ISSUE} />
})
export const boardIssueHostBar = defineFixture({
  width: BOARD_FRAME,
  setup: holdGitHubReads(true),
  render: () => <BoardPane workItem={ISSUE} hostBar />
})
export const boardIssueHostBarMenu = defineFixture({
  width: BOARD_FRAME,
  setup: holdGitHubReads(true),
  render: () => <BoardPane workItem={ISSUE} hostBar />,
  interact: openWorkspaceMenu
})
export const boardIssueReadOnly = defineFixture({
  width: BOARD_FRAME,
  setup: holdGitHubReads(false),
  render: () => <BoardPane workItem={ISSUE} readOnly />
})
export const boardIssueUnattached = defineFixture({
  width: BOARD_FRAME,
  setup: holdGitHubReads(false),
  render: () => <BoardPane workItem={ISSUE} />
})
export const boardPr = defineFixture({
  width: BOARD_FRAME,
  setup: holdGitHubReads(false),
  render: () => <BoardPane workItem={PR} />
})
export const listIssueNarrow = defineFixture({
  width: LIST_NARROW_FRAME,
  setup: holdGitHubReads(true),
  render: () => <ListPage workItem={ISSUE} />
})
export const listIssueWide = defineFixture({
  width: LIST_WIDE_FRAME,
  setup: holdGitHubReads(true),
  render: () => <ListPage workItem={ISSUE} />
})
// GitHub Projects opens a PR in this dialog at full page width.
export const pagePrWide = defineFixture({
  width: LIST_WIDE_FRAME,
  setup: holdGitHubReads(false),
  render: () => <ListPage workItem={PR} />
})
// A PR with a long synthetic conversation, in the board's pane and at page width; `Scrolled` scrolls the
// Conversation halfway so a screenshot shows what the tabs and the PR controls do while it scrolls.
async function scrollConversation(frame: HTMLElement, at: number): Promise<void> {
  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve))
  for (let tries = 0; tries < 60; tries += 1) {
    const scroller = frame
      .querySelector('[role="tabpanel"]')
      ?.closest<HTMLElement>('.overflow-y-auto')
    if (scroller && scroller.scrollHeight > scroller.clientHeight + 200) {
      scroller.scrollTop = (scroller.scrollHeight - scroller.clientHeight) * at
      await nextFrame()
      return
    }
    await nextFrame()
  }
}
export const boardPrConversation = defineFixture({
  width: BOARD_FRAME,
  setup: holdGitHubReads(false, true),
  render: () => <BoardPane workItem={PR} />
})
export const boardPrConversationScrolled = defineFixture({
  width: BOARD_FRAME,
  setup: holdGitHubReads(false, true),
  render: () => <BoardPane workItem={PR} />,
  interact: (frame) => scrollConversation(frame, 0.5)
})
export const boardPrConversationEnd = defineFixture({
  width: BOARD_FRAME,
  setup: holdGitHubReads(false, true),
  render: () => <BoardPane workItem={PR} />,
  interact: (frame) => scrollConversation(frame, 1)
})
export const pagePrConversationWide = defineFixture({
  width: LIST_WIDE_FRAME,
  setup: holdGitHubReads(false, true),
  render: () => <ListPage workItem={PR} />
})
// The narrow pane with the Checks tab selected: the tab strip and its panel without the Conversation's controls.
export const boardPrChecksTab = defineFixture({
  width: BOARD_FRAME,
  setup: holdGitHubReads(false, true),
  render: () => <BoardPane workItem={PR} />,
  interact: async (frame) => {
    const tab = [...frame.querySelectorAll<HTMLElement>('[role="tab"]')].find((node) =>
      node.textContent?.includes('Checks')
    )
    tab?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    await new Promise((resolve) => requestAnimationFrame(resolve))
  }
})
