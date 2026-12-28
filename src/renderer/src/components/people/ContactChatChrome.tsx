import { CloudOff, Lock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useNow } from '@/lib/window-activity/use-now'
import { NativeChatSettingsButton } from '../native-chat/appearance/NativeChatSettingsButton'
import { contactDisplayName, type ContactView } from './people-view-model'
import { offlinePresenceLine } from './presence-line'
const HEADER_STYLE: React.CSSProperties & Record<'--knotport-pane-title-bg', string> = {
  '--knotport-pane-title-bg': 'var(--chat-canvas)'
}

export function ContactChatHeader({
  person,
  light,
  peerUnavailable,
  privateModeActive = false,
  peerPrivateActive = false,
  onSwitchToPrivate,
  privateModeControl,
  privateCopilotControl,
  now
}: {
  person: ContactView
  light: boolean
  peerUnavailable: boolean
  privateModeActive?: boolean
  peerPrivateActive?: boolean
  onSwitchToPrivate?: () => void
  privateModeControl?: React.ReactNode
  privateCopilotControl?: React.ReactNode
  now?: number
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const liveNow = useNow(60_000, now === undefined && person.presence.kind === 'offline')
  const personName = contactDisplayName(person)
  const offlineStatus = offlinePresenceLine(person.presence, now ?? liveNow, locale, t)
  const showIncomingPrivateBanner = peerPrivateActive && !privateModeActive
  return (
    <div className="relative z-20 shrink-0" data-contact-chat-header-wrapper="">
      {showIncomingPrivateBanner ? (
        <div
          role="status"
          data-private-mode-incoming-banner=""
          className="flex items-center justify-between gap-2 border-b border-status-success-border/60 bg-status-success-background/60 px-4 py-1.5 text-xs text-foreground"
        >
          <div data-pane-side="start" className="flex min-w-0 items-center gap-2">
            <Lock className="size-3.5 shrink-0 text-status-success" aria-hidden />
            <span className="truncate">
              {t('people.privateMode.peerStartedBanner', '{{name}} started Private mode', {
                name: personName
              })}
            </span>
          </div>
          {onSwitchToPrivate ? (
            <Button
              type="button"
              size="xs"
              variant="secondary"
              data-private-mode-switch-button=""
              data-pane-side="end"
              onClick={onSwitchToPrivate}
              className="shrink-0"
            >
              {t('people.privateMode.switchToPrivate', 'Switch to Private')}
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className="relative h-0 w-full">
        <header
          data-contact-chat-header=""
          data-pane-title-surface={light ? 'light' : 'dark'}
          style={HEADER_STYLE}
          className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-end gap-2 px-3 pt-1.5"
        >
          {peerUnavailable && !privateModeActive ? (
            <div
              data-pane-side="start"
              className="pointer-events-auto mr-auto flex min-w-0 items-center rounded-lg bg-chat-canvas/85 px-2 py-0.5 text-2xs text-muted-foreground backdrop-blur-sm"
            >
              <span className="truncate font-medium text-foreground/75">
                {t('people.chat.peerUnavailableShort', 'Unavailable')}
              </span>
            </div>
          ) : offlineStatus && !privateModeActive ? (
            <div
              data-contact-chat-presence="offline"
              data-pane-side="start"
              className="pointer-events-auto mr-auto flex min-w-0 items-center rounded-lg bg-chat-canvas/85 px-2 py-0.5 text-2xs text-muted-foreground backdrop-blur-sm"
            >
              <span className="truncate">{offlineStatus}</span>
            </div>
          ) : null}
          <div
            data-floating-chat-actions=""
            data-pane-side="end"
            className="pointer-events-auto ml-auto flex shrink-0 items-center gap-1 rounded-lg bg-chat-canvas/85 px-1.5 py-0.5 backdrop-blur-sm"
          >
            {privateCopilotControl}
            {privateModeControl}
            <NativeChatSettingsButton variant="ghost-muted" />
          </div>
        </header>
      </div>
    </div>
  )
}

export function ContactChatStatusBanners({
  reachable,
  error
}: {
  reachable: boolean
  error: string | null
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      {!reachable ? (
        <div
          role="status"
          data-contact-chat-offline=""
          data-pane-side="start"
          className="flex items-center gap-2 border-b border-border bg-muted/40 px-4 py-1.5 text-xs text-chat-foreground-faint"
        >
          <CloudOff className="size-3.5 shrink-0" aria-hidden />
          <span>
            {t(
              'people.chat.offlineBanner',
              'Can’t reach Knotport. Messages you send will wait and go out once reconnected.'
            )}
          </span>
        </div>
      ) : null}
      {error ? (
        <div
          role="alert"
          data-contact-chat-error=""
          data-pane-side="start"
          className="border-b border-border bg-muted/30 px-4 py-1.5 text-xs text-destructive"
        >
          {error}
        </div>
      ) : null}
    </>
  )
}
