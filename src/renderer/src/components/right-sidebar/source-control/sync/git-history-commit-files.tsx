import { createElement } from 'react'
import type React from 'react'
import { STATUS_COLORS } from '../../../../lib/source-control/paths/git-path-decoration'
import { STATUS_LABELS } from '../../../../../../shared/git/status/git-status-labels'
import {
  toPermanentSourceControlRowOpenEvent,
  toSourceControlRowOpenEvent,
  type SourceControlRowOpenEvent
} from '../listing/split-open'
import { FileTypeIcon } from '@/components/icons/FileTypeIcon'
import { basename, dirname } from '@/lib/path'
import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/Skeleton'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { formatGitHistoryTimestamp } from './git-history-format'
import type { GitBranchChangeEntry } from '../../../../../../shared/git/diff/git-diff-compare-types'
import type { GitFileStatus } from '../../../../../../shared/git/status/git-status-types'
import { SmartTruncate } from '@/components/ui/smart-truncate'

export type GitHistoryCommitFilesState =
  | { status: 'loading' }
  | { status: 'error'; error: string }
  | { status: 'ready'; entries: GitBranchChangeEntry[] }

function CommitFileRow({
  entry,
  onOpen
}: {
  entry: GitBranchChangeEntry
  onOpen: (entry: GitBranchChangeEntry, event: SourceControlRowOpenEvent) => void
}): React.JSX.Element {
  const status = entry.status as GitFileStatus
  const fileName = basename(entry.path)
  const parentDir = dirname(entry.path)
  const dirPath = parentDir === '.' ? '' : parentDir

  return (
    <button
      type="button"
      className="group flex w-full min-w-0 cursor-pointer items-center gap-1 py-1 pl-9 pr-3 text-left text-xs transition-colors hover:bg-accent/40"
      data-testid="git-history-commit-file"
      onClick={(event) => onOpen(entry, toSourceControlRowOpenEvent(event))}
      onDoubleClick={(event) => onOpen(entry, toPermanentSourceControlRowOpenEvent(event))}
    >
      {createElement(FileTypeIcon, {
        filePath: entry.path,
        className: 'size-3.5 shrink-0',
        style: { color: STATUS_COLORS[status] }
      })}
      <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
        <SmartTruncate
          mode="path"
          text={fileName}
          tooltipContent={entry.path}
          className="text-foreground"
        />
        {dirPath && (
          <SmartTruncate
            mode="path"
            text={dirPath}
            tooltipContent={entry.path}
            className="flex-1 text-2xs text-muted-foreground"
          />
        )}
      </span>
      <span className="shrink-0 font-mono text-2xs text-[color:var(--git-decoration-added)]">
        {entry.added !== undefined ? `+${entry.added}` : ''}
      </span>
      <span className="shrink-0 font-mono text-2xs text-[color:var(--git-decoration-deleted)]">
        {entry.removed !== undefined ? `−${entry.removed}` : ''}
      </span>
      <span
        className="w-4 shrink-0 text-center text-[10px] font-bold"
        style={{ color: STATUS_COLORS[status] }}
      >
        {STATUS_LABELS[status]}
      </span>
    </button>
  )
}

function CommitFilesBody({
  state,
  onOpenFile,
  onRetry
}: {
  state: GitHistoryCommitFilesState
  onOpenFile: (entry: GitBranchChangeEntry, event: SourceControlRowOpenEvent) => void
  onRetry?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  if (state.status === 'loading') {
    return (
      <div
        role="status"
        aria-label={t('emptyState.rightSidebar.loadingFiles', 'Loading files')}
        className="py-1.5 pl-9 pr-3"
      >
        <Skeleton className="h-4 w-36 rounded" />
      </div>
    )
  }

  if (state.status === 'error') {
    const failure = describeLoadFailure(
      state.error,
      t('emptyState.rightSidebar.filesNoun', 'files'),
      t,
      { title: t('emptyState.rightSidebar.filesLoadFailed', 'Couldn’t load files') }
    )
    return (
      <EmptyState
        size="row"
        kind={failure.kind}
        title={failure.title}
        description={failure.description}
        details={failure.details}
        primaryAction={onRetry ? { retry: true, onClick: onRetry } : undefined}
        className="py-1 pl-9 pr-3 text-[11px]"
      />
    )
  }

  if (state.entries.length === 0) {
    return (
      <div className="py-1 pl-9 pr-3 text-[11px] text-muted-foreground">
        {t(
          'auto.components.right.sidebar.GitHistoryCommitFiles.b2c3d4e5f6',
          'No file changes in this commit'
        )}
      </div>
    )
  }

  return (
    <>
      {state.entries.map((entry) => (
        <CommitFileRow key={entry.path} entry={entry} onOpen={onOpenFile} />
      ))}
    </>
  )
}

export function GitHistoryCommitFiles({
  state,
  author,
  timestamp,
  onOpenFile,
  onRetry
}: {
  state: GitHistoryCommitFilesState
  author?: string
  timestamp?: number
  onOpenFile: (entry: GitBranchChangeEntry, event: SourceControlRowOpenEvent) => void
  onRetry?: () => void
}): React.JSX.Element {
  const intlLocale = useIntlLocale()
  const meta = [author, formatGitHistoryTimestamp(timestamp, intlLocale)]
    .filter(Boolean)
    .join(' · ')
  return (
    <div className="border-l border-border/60 bg-muted/20">
      {meta && <div className="py-1 pl-9 pr-3 text-[11px] text-muted-foreground">{meta}</div>}
      <CommitFilesBody state={state} onOpenFile={onOpenFile} onRetry={onRetry} />
    </div>
  )
}
