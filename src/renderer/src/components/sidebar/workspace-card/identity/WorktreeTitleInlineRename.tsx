import { WeightStableLabel } from '@/components/ui/weight-stable-label'
import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { SidebarRowName } from '../../SidebarRowName'

const WorktreeTitleInlineRenameEditor = lazy(() =>
  import('./WorktreeTitleInlineRenameEditor').then((module) => ({
    default: module.WorktreeTitleInlineRenameEditor
  }))
)

export type WorktreeTitleRenameCommit = { kind: 'cancel' } | { kind: 'save'; displayName: string }

export function getWorktreeTitleRenameCommit(
  currentDisplayName: string,
  nextDisplayName: string
): WorktreeTitleRenameCommit {
  const trimmed = nextDisplayName.trim()
  if (!trimmed || trimmed === currentDisplayName) {
    return { kind: 'cancel' }
  }
  return { kind: 'save', displayName: trimmed }
}

type WorktreeTitleInlineRenameProps = {
  displayName: string
  /** The name the editor opens with, when the title shows more than the name. */
  renameFrom?: string
  disabled?: boolean
  showUnreadEmphasis?: boolean
  dimReadTitle?: boolean
  editingPresentation?: 'text' | 'field'
  className?: string
  editingClassName?: string
  inputClassName?: string
  /** Shows a title too long for its row on hover; off where something else in the row does. */
  titleTooltip?: boolean
  /** The title while it is not being edited. */
  titleRef?: React.Ref<HTMLSpanElement>
  wrapTitle?: boolean
  onEditingChange?: (editing: boolean) => void
  onRename: (displayName: string) => Promise<void> | void
  // Parents request editing once and clear the trigger through onBeginEditingConsumed.
  beginEditing?: boolean
  onBeginEditingConsumed?: () => void
  /** Overrides the non-editing title span tabIndex (null omits it inside an already-focusable row). */
  titleTabIndex?: number | null
  /** For a title followed by marks: keeps the room this weight takes, so they stay put as it changes. */
  boldestWeight?: 600 | 700
}

export function WorktreeTitleInlineRename({
  displayName,
  renameFrom = displayName,
  disabled = false,
  showUnreadEmphasis = false,
  dimReadTitle = false,
  editingPresentation = 'text',
  className,
  editingClassName,
  inputClassName,
  titleTooltip = true,
  titleRef,
  wrapTitle = false,
  onEditingChange,
  onRename,
  beginEditing = false,
  onBeginEditingConsumed,
  titleTabIndex,
  boldestWeight
}: WorktreeTitleInlineRenameProps): React.JSX.Element {
  const t = useTranslate()
  const editingRef = useRef(false)
  const [editing, setEditing] = useState(false)

  const setEditingMode = useCallback(
    (nextEditing: boolean) => {
      if (editingRef.current === nextEditing) {
        return
      }
      editingRef.current = nextEditing
      setEditing(nextEditing)
      // Notify synchronously so parents disable drag before the next editing commit.
      onEditingChange?.(nextEditing)
    },
    [onEditingChange]
  )

  const openRenameEditor = useCallback(() => {
    setEditingMode(true)
  }, [setEditingMode])

  const closeRenameEditor = useCallback(() => {
    setEditingMode(false)
  }, [setEditingMode])

  // Always consume shortcut requests, including disabled/already-editing states, so parent triggers cannot linger.
  useEffect(() => {
    if (!beginEditing) {
      return
    }
    onBeginEditingConsumed?.()
    if (disabled || editing) {
      return
    }
    openRenameEditor()
  }, [beginEditing, disabled, editing, onBeginEditingConsumed, openRenameEditor])

  const startRename = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      if (disabled) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      openRenameEditor()
    },
    [disabled, openRenameEditor]
  )

  if (editing) {
    const editingFallback = (
      <span
        className={cn(
          'relative grid min-w-0 truncate leading-tight text-foreground',
          showUnreadEmphasis ? 'font-semibold' : 'font-normal',
          className,
          editingClassName
        )}
        data-worktree-title-inline-rename="editing"
      >
        <span className="col-start-1 row-start-1 min-w-0 truncate whitespace-pre">
          {renameFrom}
        </span>
      </span>
    )

    return (
      <Suspense fallback={editingFallback}>
        <WorktreeTitleInlineRenameEditor
          displayName={renameFrom}
          showUnreadEmphasis={showUnreadEmphasis}
          editingPresentation={editingPresentation}
          className={className}
          editingClassName={editingClassName}
          inputClassName={inputClassName}
          onRename={onRename}
          onClose={closeRenameEditor}
        />
      </Suspense>
    )
  }

  const titleEmphasisClassName = showUnreadEmphasis
    ? 'font-semibold text-foreground'
    : dimReadTitle
      ? 'font-normal text-foreground/80'
      : 'font-normal text-foreground'

  const titleClassName = cn('leading-tight', titleEmphasisClassName, className)
  const titleProps = {
    'data-worktree-title-inline-rename': '',
    onDoubleClick: startRename,
    tabIndex: disabled || titleTabIndex === null ? undefined : (titleTabIndex ?? 0)
  }
  const title = (
    <>
      {/* Why: visible text alone misses the unread state for assistive tech. */}
      {showUnreadEmphasis && (
        <span className="sr-only">
          {t('auto.components.sidebar.WorktreeTitleInlineRename.2f42ae024f', 'Unread:')}
        </span>
      )}
      {displayName}
    </>
  )

  if (wrapTitle) {
    return (
      <span
        {...titleProps}
        ref={titleRef}
        className={cn(
          'block min-w-0 break-words whitespace-normal focus-visible:ring-1 focus-visible:ring-worktree-sidebar-ring focus-visible:outline-none',
          titleClassName
        )}
      >
        {title}
      </span>
    )
  }

  const name = (
    <SidebarRowName
      {...titleProps}
      ref={titleRef}
      className={titleClassName}
      withTooltip={titleTooltip}
      tooltipContent={displayName}
    >
      {title}
    </SidebarRowName>
  )
  return boldestWeight ? (
    <span className={cn('flex min-w-0 leading-tight', className)}>
      <WeightStableLabel
        weight={boldestWeight}
        text={displayName}
        className="min-w-0 whitespace-nowrap"
      >
        {name}
      </WeightStableLabel>
    </span>
  ) : (
    name
  )
}
