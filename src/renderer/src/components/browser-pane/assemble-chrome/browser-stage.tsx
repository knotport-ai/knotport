import { createContext, useContext, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { ExternalLink } from 'lucide-react'
import type { BrowserWorkspace } from '../../../../../shared/browser/workspaces/browser-workspace-types'
import { useWindowStage } from '@/app-shell/stage/stage-context'
import { canDismissPeek, dismissPeek, StageIcon } from '@/app-shell/stage/StageTabActions'
import { useTranslate } from '@/i18n/use-translate'
import { hasVisibleOverlay } from '@/lib/overlay-interaction/visible-overlay'
import { guestOwnsEscape } from '../host-guest/input/use-guest-escape'

type Presentation = {
  peek: boolean
  pageId: string
  externalHost?: HTMLDivElement | null
}
export const BrowserStageContext = createContext<Presentation | null>(null)

export function useBrowserStage(
  worktreeId: string,
  groupId: string | undefined,
  tab: BrowserWorkspace,
  active: boolean
): Presentation | null {
  const stage = useWindowStage(worktreeId)
  const peek = active && stage?.mode === 'peek' && stage.groupId === groupId
  const pageId = tab.activePageId ?? tab.id
  useEffect(() => {
    if (!peek || !stage) {
      return
    }
    const keydown = (event: KeyboardEvent): void => {
      if (!canDismissPeek(event) || guestOwnsEscape(pageId)) {
        return
      }
      event.preventDefault()
      dismissPeek(stage)
    }
    const off = window.api.browser.onGuestEscape?.((event) => {
      if (
        event.browserPageId === pageId &&
        !guestOwnsEscape(pageId) &&
        !hasVisibleOverlay() &&
        !document.fullscreenElement
      ) {
        dismissPeek(stage)
      }
    })
    window.addEventListener('keydown', keydown)
    return () => {
      off?.()
      window.removeEventListener('keydown', keydown)
    }
  }, [peek, stage, pageId])
  return peek ? { peek, pageId, externalHost: stage.externalHost } : null
}

/** Keep local, SSH and remote URL ownership with the page that supplies the menu action. */
export function BrowserStageActions({
  onOpenExternal,
  pageId
}: {
  onOpenExternal?: (() => void) | null
  pageId: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const presentation = useContext(BrowserStageContext)
  if (!presentation?.externalHost || presentation.pageId !== pageId || !onOpenExternal) {
    return null
  }
  return createPortal(
    <StageIcon
      label={t('browser.passkey.notice.openInBrowser', 'Open in browser')}
      onClick={onOpenExternal}
    >
      <ExternalLink className="size-4" />
    </StageIcon>,
    presentation.externalHost
  )
}
