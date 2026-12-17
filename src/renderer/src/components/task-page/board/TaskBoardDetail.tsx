import React, { useMemo } from 'react'
import GitLabItemDialog from '@/components/gitlab-item-dialog/GitLabItemDialog'
import type { GitLabWorkItem } from '../../../../../shared/gitlab/gitlab-types'
import type { GitHubWorkItem } from '../../../../../shared/github/work-items/work-item-types'
import type { LinearIssue } from '../../../../../shared/linear/issue-types'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { TaskSourceContext } from '../../../../../shared/work-items/task-source-context'
import GitHubItemDialog from '@/components/github-item-dialog/open-dialog/github-item-dialog'
import LinearIssueWorkspace from '@/components/task-page/linear/issue-workspace/LinearIssueWorkspace'
import { getWorkItemRepo } from '@/lib/work-items/work-item-repo-row'
import { useTranslate } from '@/i18n/use-translate'
import { getTaskPageRepoSourceContext } from '../../../lib/work-items/task-repo-source-context'
import type { TaskBoardItem } from './task-board-items'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotItem } from '../../../../../shared/bots/bot-items'
import { BotItemPane } from '@/components/bots/items/BotItemPane'
import type { BotItemWalkState } from '@/components/bots/items/use-bot-item-walk'
import { useBotHostOffline } from '@/lib/bot-host-views'
import type { TaskBoardCard } from './use-task-board-columns'
import { FolderOpen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { StatusBadge } from '@/components/ui/status-badge'
import { AgentWorkingSpinner } from '@/components/agent/status/AgentWorkingSpinner'
import { AgentQuestionIcon } from '@/components/agent/status/AgentQuestionIcon'
import { getWorktreeAttachmentLabel } from '@/lib/workspace/display/worktree-attachment-label'

/** The linked workspace and what its agent is doing, with a way into it; inline answers live in the workspace. */
function TaskBoardWorkspaceBar({
  card,
  flush,
  onOpenWorkspace
}: {
  card: TaskBoardCard
  /** Above flush details: a band on the pane's edges with one hairline, not an inset card. */
  flush: boolean
  onOpenWorkspace: (card: TaskBoardCard) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!card.workspace) {
    return null
  }
  const waiting = card.agent === 'waiting'
  return (
    <div
      className={`flex h-10 shrink-0 items-center gap-2 text-settings-detail ${
        flush ? 'border-b border-border/60 px-4' : 'mb-2 rounded-[10px] px-2.5'
      } ${waiting ? 'bg-agent-question/8' : flush ? '' : 'bg-foreground/[0.04]'}`}
    >
      {waiting ? (
        <AgentQuestionIcon className="size-3.5 shrink-0" />
      ) : card.agent === 'working' ? (
        <AgentWorkingSpinner quiet />
      ) : (
        <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      )}
      {waiting ? (
        <span className="shrink-0 font-medium text-agent-question-text">
          {t('sidebar.cardSlot.needsYouLabel', 'Waiting on you')}
        </span>
      ) : card.agent === 'working' ? (
        <span className="shrink-0 text-muted-foreground">
          {t('sidebar.cardSlot.working', 'Working')}
        </span>
      ) : card.agent === 'failed' ? (
        <StatusBadge tone="error">
          {t('sidebar.cardSlot.failedLabel', 'Last turn failed')}
        </StatusBadge>
      ) : null}
      <span className="min-w-0 truncate text-muted-foreground">
        {getWorktreeAttachmentLabel(card.workspace)}
      </span>
      <span className="flex-1" />
      <Button
        type="button"
        size="xs"
        variant={waiting ? 'default' : 'outline'}
        onClick={() => onOpenWorkspace(card)}
      >
        {t('taskBoard.menu.openWorkspace', 'Open workspace')}
      </Button>
    </div>
  )
}

/** A bot item in the board's panel: the item view the bot's Items tab opens, with its answer controls. */
function KnotportItemDetail({
  bot,
  showBack,
  item,
  onClose
}: {
  bot: Bot
  showBack: boolean
  item: BotItem
  onClose: () => void
}): React.JSX.Element {
  const offline = useBotHostOffline(bot.hostId)
  // One item, no walk: Back and a gone item both close the panel.
  const walk = useMemo<BotItemWalkState>(
    () => ({
      uid: item.uid,
      place: null,
      pending: false,
      failed: false,
      canStep: () => false,
      open: () => {},
      step: () => {},
      retry: () => {},
      markGone: () => onClose(),
      close: () => {
        onClose()
        return null
      }
    }),
    [item.uid, onClose]
  )
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <BotItemPane
        bot={bot}
        uid={item.uid}
        listed={item}
        walk={walk}
        offline={offline}
        onBack={onClose}
        showBack={showBack}
        named
      />
    </div>
  )
}

export const TASK_BOARD_DETAIL_WIDTH_CLASS = 'w-[480px]'

export function TaskBoardDetail({
  item,
  card,
  onOpenWorkspace,
  floating = false,
  onUseGitLab,
  repos,
  linearSourceContext,
  onUseGitHub,
  onUseLinear,
  onOpenLinearIssue,
  onClose
}: {
  item: TaskBoardItem
  /** The selected task's card while it is on the board; its workspace bar shows above the details. */
  card: TaskBoardCard | null
  onOpenWorkspace: (card: TaskBoardCard) => void
  floating?: boolean
  onUseGitLab?: (item: GitLabWorkItem) => void
  repos: readonly Repo[]
  linearSourceContext: TaskSourceContext | null
  onUseGitHub: (item: GitHubWorkItem) => void
  onUseLinear: (issue: LinearIssue) => void
  onOpenLinearIssue: (issue: LinearIssue) => void
  onClose: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const backLabel = floating ? null : t('taskBoard.detail.back', 'Board')
  const { source } = item
  let content: React.ReactNode = null
  if (source.provider === 'github') {
    const repo = getWorkItemRepo(repos, source.item) ?? null
    content = (
      <GitHubItemDialog
        key={item.key}
        workItem={source.item}
        repoPath={repo?.path ?? null}
        repoId={source.item.repoId}
        sourceContext={getTaskPageRepoSourceContext(repo ?? undefined, 'github')}
        backLabel={backLabel}
        // The workspace bar above already names and opens the card's workspace.
        hostShowsWorkspace={Boolean(card?.workspace)}
        embedded
        onUse={onUseGitHub}
        onClose={onClose}
      />
    )
  } else if (source.provider === 'gitlab') {
    const repo = getWorkItemRepo(repos, source.item)
    content = (
      <GitLabItemDialog
        embedded
        item={source.item}
        repoPath={repo?.path ?? null}
        repoId={source.item.repoId}
        sourceContext={getTaskPageRepoSourceContext(repo, 'gitlab', source.item.projectRef)}
        onCreateWorkspace={onUseGitLab}
        onClose={onClose}
      />
    )
  } else if (source.provider === 'knotport' && source.kind === 'item') {
    content = (
      <KnotportItemDetail
        showBack={!floating}
        key={item.key}
        bot={source.bot}
        item={source.item}
        onClose={onClose}
      />
    )
  } else if (source.provider === 'linear') {
    content = (
      <LinearIssueWorkspace
        issue={source.item}
        variant="page"
        backLabel={backLabel}
        onUse={onUseLinear}
        onOpenIssue={onOpenLinearIssue}
        onClose={onClose}
        sourceContext={linearSourceContext}
      />
    )
  }
  if (!content && floating && card) {
    content = (
      <div className="space-y-3 p-4 text-settings-detail">
        <h3 className="font-semibold">
          {item.ref} {item.title}
        </h3>
        <p>{item.providerStateName ?? item.providerStateType ?? item.state}</p>
        <Button
          size="xs"
          variant="outline"
          disabled={
            source.provider === 'knotport' && source.kind === 'worker' && !source.worker.worktreeId
          }
          onClick={() => onOpenWorkspace(card)}
        >
          {t('taskBoard.menu.openWorkspace', 'Open workspace')}
        </Button>
      </div>
    )
  }
  if (!content) {
    return null
  }
  const flush = source.provider === 'github'
  const body = (
    <>
      {card ? (
        <TaskBoardWorkspaceBar card={card} flush={flush} onOpenWorkspace={onOpenWorkspace} />
      ) : null}
      <div className="flex min-h-0 flex-1 flex-col">{content}</div>
    </>
  )
  if (floating) {
    return body
  }
  return (
    <aside
      aria-label={t('taskBoard.detail.label', 'Task details')}
      // GitHub details fill the pane flush, so its divider is their only edge; other details keep the gutter.
      className={`flex min-h-0 shrink-0 flex-col border-l border-border ${flush ? '' : 'p-2'} ${TASK_BOARD_DETAIL_WIDTH_CLASS}`}
    >
      {body}
    </aside>
  )
}
