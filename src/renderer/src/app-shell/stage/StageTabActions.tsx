import { useEffect } from 'react'
import { X } from 'lucide-react'
import { Columns2, PictureInPicture } from '@/components/icons/motion-line-icons'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { hasVisibleOverlay } from '@/lib/overlay-interaction/visible-overlay'
import type { WindowStage } from './stage-context'

export function canDismissPeek(event: KeyboardEvent): boolean {
  return (
    event.key === 'Escape' &&
    !event.defaultPrevented &&
    !event.repeat &&
    !event.isComposing &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !document.fullscreenElement &&
    !hasVisibleOverlay()
  )
}

/** Dismissing a sheet must never close a group of live pages, PTYs or unsaved files. */
export function dismissPeek(stage: WindowStage): void {
  const id = stage.worktreeId
  if (!id || !stage.groupId) {
    return
  }
  const state = useAppStore.getState()
  const tree = state.layoutByWorktree[id]
  if (
    tree?.type !== 'split' ||
    tree.second.type !== 'leaf' ||
    tree.second.groupId !== stage.groupId
  ) {
    return
  }
  let first = tree.first
  while (first.type === 'split') {
    first = first.first
  }
  state.focusGroup(id, first.groupId)
  stage.prefer('parked')
}

export function StageIcon({
  label,
  children,
  onClick
}: {
  label: string
  children: React.ReactNode
  onClick: () => void
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button size="icon-toolbar" variant="muted-field-icon" aria-label={label} onClick={onClick}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  )
}

export function StageTabActions({
  stage,
  groupId,
  active
}: {
  stage: WindowStage
  groupId: string
  active: Tab | null | undefined
}): React.JSX.Element | null {
  const t = useTranslate()
  const owns = stage.groupId === groupId
  const browser = active?.contentType === 'browser'
  const peek = owns && stage.mode === 'peek'
  const peekLabel = t('browserStage.peek', 'Floating preview')
  useEffect(() => {
    if (!peek || browser) {
      return
    }
    const escape = (event: KeyboardEvent): void => {
      if (canDismissPeek(event)) {
        event.preventDefault()
        dismissPeek(stage)
      }
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [peek, browser, stage])
  if (!stage.groupId || !stage.worktreeId) {
    return null
  }
  if (!owns && stage.mode === 'parked') {
    const resume = (): void => {
      if (stage.worktreeId && stage.groupId) {
        stage.prefer('peek')
        useAppStore.getState().focusGroup(stage.worktreeId, stage.groupId)
      }
    }
    return (
      <StageIcon label={peekLabel} onClick={resume}>
        <PictureInPicture className="size-4" />
      </StageIcon>
    )
  }
  if (!owns || stage.mode === 'parked') {
    return null
  }
  if (!peek) {
    return (
      <StageIcon label={peekLabel} onClick={() => stage.prefer('peek')}>
        <PictureInPicture className="size-4" />
      </StageIcon>
    )
  }
  return (
    <div className="ml-1 flex shrink-0 items-center gap-1" data-peek-actions="">
      {stage.fits ? (
        <StageIcon
          label={t('browserStage.dock', 'Dock side by side')}
          onClick={() => stage.prefer('dock')}
        >
          <Columns2 className="size-4" />
        </StageIcon>
      ) : null}
      {browser ? (
        <div className="flex items-center empty:hidden" ref={stage.setExternalHost} />
      ) : null}
      <StageIcon label={t('browserStage.close', 'Close (Esc)')} onClick={() => dismissPeek(stage)}>
        <X className="size-4" />
      </StageIcon>
    </div>
  )
}
