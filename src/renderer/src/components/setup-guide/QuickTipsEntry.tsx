import { useEffect } from 'react'
import { CircleHelp } from 'lucide-react'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'

const seenKey = 'quick-tips.chat.v1'

function rememberIntro(): void {
  try {
    localStorage.setItem(seenKey, 'seen')
  } catch {
    // The manual tour also works when storage is unavailable.
  }
}

export function QuickTipsEntry(): React.JSX.Element | null {
  const t = useTranslate()
  const ready = useAppStore((s) => s.persistedUIReady && s.workspaceSessionReady)
  const hidden = useAppStore((s) => s.setupGuideSidebarDismissed)
  const open = useAppStore((s) => s.activeModal === 'setup-guide')
  useEffect(() => {
    if (!ready || hidden) {
      return
    }
    try {
      if (localStorage.getItem(seenKey)) {
        return
      }
    } catch {
      return
    }
    // Wait for the real chat composer. Never steal focus after the user has started working.
    const stop = (): void => {
      observer.disconnect()
      window.clearTimeout(timeout)
      window.removeEventListener('focus', show)
      window.removeEventListener('pointerdown', cancel, true)
      window.removeEventListener('keydown', cancel, true)
    }
    const cancel = (): void => {
      stop()
      rememberIntro()
    }
    const show = (): void => {
      if (!document.querySelector('[data-native-chat-composer-scope]')?.getClientRects().length) {
        return
      }
      if (!document.hasFocus()) {
        return
      }
      cancel()
      const state = useAppStore.getState()
      if (state.activeModal === 'none' && state.activeView === 'terminal') {
        state.openModal('setup-guide', { guide: 'chat', telemetrySource: 'chat_start' })
      }
    }
    const observer = new MutationObserver(show)
    const timeout = window.setTimeout(stop, 15000)
    window.addEventListener('focus', show)
    window.addEventListener('pointerdown', cancel, true)
    window.addEventListener('keydown', cancel, true)
    observer.observe(document.body, { childList: true, subtree: true })
    show()
    return stop
  }, [hidden, ready])
  if (!ready || hidden) {
    return null
  }
  return (
    <div className="flex w-full items-center rounded-md text-[13px] font-medium tracking-tight text-worktree-sidebar-foreground/60 hover:bg-worktree-sidebar-foreground/8">
      <button
        type="button"
        data-contextual-tour-target="setup-guide-entry"
        className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left"
        aria-expanded={open}
        onClick={() => {
          rememberIntro()
          const state = useAppStore.getState()
          if (open) {
            state.closeModal()
          } else {
            state.openModal('setup-guide', { guide: 'chat', telemetrySource: 'sidebar' })
          }
        }}
      >
        <CircleHelp className="size-4" aria-hidden />
        {t('quickTips.sidebarEntry.label', 'Quick tips')}
      </button>
      <button
        type="button"
        className="mr-1 rounded px-1.5 py-1 text-xs hover:text-foreground"
        onClick={() => useAppStore.getState().setSetupGuideSidebarDismissed(true)}
      >
        {t('auto.components.sidebar.WorktreeVisibilitySourceList.hide', 'Hide')}
      </button>
    </div>
  )
}
