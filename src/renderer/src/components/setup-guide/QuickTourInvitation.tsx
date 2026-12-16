import { Compass, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'

export function QuickTourInvitation(): React.JSX.Element | null {
  const profile = useAppStore((s) => s.activeKnotportProfileId)
  const open = useAppStore((s) => s.activeModal === 'setup-guide' && s.modalData.guide === 'chat')
  const storageKey = `quick-tips.invitation.dismissed.${profile}`
  return open ? null : <Invitation key={storageKey} storageKey={storageKey} />
}

function Invitation({ storageKey }: { storageKey: string }): React.JSX.Element | null {
  const t = useTranslate()
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(storageKey) === '1'
    } catch {
      return false
    }
  })
  if (dismissed) {
    return null
  }
  function focusComposer(button: HTMLButtonElement): void {
    button
      .closest('[data-native-chat-root]')
      ?.querySelector<HTMLElement>('[data-native-chat-prompt-editor]')
      ?.focus({ preventScroll: true })
  }
  return (
    <div className="flex items-center gap-1 text-xs">
      <button
        type="button"
        className="flex h-6 items-center gap-1.5 rounded-sm px-1 font-medium text-theme-accent hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => {
          focusComposer(event.currentTarget)
          useAppStore
            .getState()
            .openModal('setup-guide', { guide: 'chat', telemetrySource: 'chat_start' })
        }}
      >
        <Compass aria-hidden className="size-3.5" />
        {t('quickTips.chat.invitation', 'Take a quick tour')}
      </button>
      <button
        type="button"
        aria-label={t('quickTips.chat.dismissInvitation', 'Dismiss tour invitation')}
        className="grid size-6 place-items-center rounded-md text-chat-foreground-faint hover:bg-muted hover:text-chat-foreground-strong focus-visible:ring-2 focus-visible:ring-ring"
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => {
          focusComposer(event.currentTarget)
          setDismissed(true)
          try {
            localStorage.setItem(storageKey, '1')
          } catch {
            // Keep the invitation hidden for this visit when storage is unavailable.
          }
        }}
      >
        <X aria-hidden className="size-3" />
      </button>
    </div>
  )
}
