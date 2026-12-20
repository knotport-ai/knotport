import { AlertCircle, EyeOff, Paperclip, ServerOff, Smartphone, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import {
  NATIVE_CHAT_DOCK_COLUMN,
  NATIVE_CHAT_DOCK_GUTTER
} from '../../pane/dock/native-chat-dock-column'
import { cn } from '@/lib/class-names'
import { NativeChatCopyButton } from '../../messages/actions/NativeChatCopyButton'
import { NativeChatActionButton } from './NativeChatActionButton'
import { NativeChatSignInRow } from '../../host-access/NativeChatSignInRow'
import { NativeChatDetailsDisclosure } from '../../messages/diagnostics/NativeChatProviderDetails'
import type { NativeChatComposerNotice } from './native-chat-composer-notice'
import { FLOATING_GLASS_SURFACE } from '@/components/ui/floating-glass'

/** Keep the live region mounted so screen readers announce the first notice; show errors first. */
export function NativeChatComposerNotices({
  notices,
  onDismissed,
  className
}: {
  notices: readonly NativeChatComposerNotice[]
  onDismissed?: () => void
  className?: string
}): React.JSX.Element {
  if (notices.length === 0) {
    return <ul aria-live="polite" />
  }
  const ordered = [...notices].sort(
    (a, b) => Number(b.kind === 'error') - Number(a.kind === 'error')
  )
  const inline = ordered.every((notice) => notice.signIn)
  return (
    <ul
      aria-live="polite"
      className={cn(
        'text-xs text-card-foreground',
        !inline && [
          'divide-y divide-black/[0.06] overflow-hidden rounded-2xl dark:divide-white/[0.07]',
          FLOATING_GLASS_SURFACE
        ],
        ordered[0]?.kind === 'error' && !ordered[0].signIn && 'border-destructive/25',
        className
      )}
    >
      {ordered.map((notice) => (
        <NoticeRow key={notice.key} notice={notice} inline={inline} onDismissed={onDismissed} />
      ))}
    </ul>
  )
}

export function NativeChatPromptSlotNotices({
  notices
}: {
  notices: readonly NativeChatComposerNotice[]
}): React.JSX.Element {
  return (
    <div className={cn(notices.length > 0 && [NATIVE_CHAT_DOCK_GUTTER, 'pt-2'])}>
      <NativeChatComposerNotices notices={notices} className={NATIVE_CHAT_DOCK_COLUMN} />
    </div>
  )
}

function NoticeAction({
  status,
  ...action
}: NonNullable<NativeChatComposerNotice['action']>): React.JSX.Element {
  return status ? (
    <span className="flex shrink-0 items-center gap-1.5">
      {status}
      <NativeChatActionButton {...action} />
    </span>
  ) : (
    <NativeChatActionButton {...action} />
  )
}

function NoticeRow({
  notice,
  inline,
  onDismissed
}: {
  notice: NativeChatComposerNotice
  inline: boolean
  onDismissed?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  if (notice.signIn) {
    return (
      <li data-notice-kind={notice.kind} className={cn(!inline && 'px-2.5 py-1.5')}>
        <NativeChatSignInRow view={notice.signIn} sentence={notice.text} surface="composer">
          {notice.action ? <NoticeAction {...notice.action} /> : null}
          {notice.onDismiss ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={t('components.native-chat.notices.dismiss', 'Dismiss')}
              onClick={() => {
                notice.onDismiss?.()
                onDismissed?.()
              }}
            >
              <X />
            </Button>
          ) : null}
        </NativeChatSignInRow>
        {notice.signInDetails ? (
          <div className="pt-1">
            <NativeChatDetailsDisclosure
              summary={t('components.native-chat.notices.details', 'Details')}
            >
              {notice.signInDetails}
            </NativeChatDetailsDisclosure>
          </div>
        ) : null}
      </li>
    )
  }
  const isError = notice.kind === 'error'
  const isHostWarning = notice.kind === 'host' && notice.tone === 'warning'
  const Icon =
    notice.kind === 'host'
      ? ServerOff
      : notice.kind === 'device'
        ? Smartphone
        : notice.kind === 'hidden-characters'
          ? EyeOff
          : isError
            ? AlertCircle
            : Paperclip
  const dismissLabel = t('components.native-chat.notices.dismiss', 'Dismiss')
  return (
    <li data-notice-kind={notice.kind} className={cn(isError && 'bg-destructive/5')}>
      <div className="flex items-start gap-2 px-2.5 py-1.5">
        <Icon
          aria-hidden
          className={cn(
            'mt-0.5 size-3.5 shrink-0',
            'text-muted-foreground',
            isError && 'text-destructive',
            isHostWarning && 'text-destructive'
          )}
        />
        <p
          className={cn(
            'min-w-0 flex-1 select-text py-px leading-5 [overflow-wrap:anywhere]',
            'text-muted-foreground',
            isError && 'text-foreground',
            isHostWarning && 'text-destructive'
          )}
        >
          {notice.content ?? notice.text}
        </p>
        {notice.action ? <NoticeAction {...notice.action} /> : null}
        {notice.onDismiss ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={dismissLabel}
            title={dismissLabel}
            onClick={() => {
              notice.onDismiss?.()
              // A dismissed row takes its focused × with it. Return focus to the editor.
              onDismissed?.()
            }}
          >
            <X />
          </Button>
        ) : null}
      </div>
      {notice.errorText ? (
        <div className="relative mb-2 ml-8 mr-2.5 rounded-md border border-border bg-muted">
          <pre className="scrollbar-sleek max-h-28 select-text overflow-auto whitespace-pre-wrap break-words py-1.5 pl-2 pr-8 font-mono text-2xs text-foreground">
            {notice.errorText}
          </pre>
          <NativeChatCopyButton
            text={notice.errorText}
            label={t('components.native-chat.notices.copyError', 'Copy error')}
            className="absolute right-0.5 top-0.5"
          />
        </div>
      ) : null}
    </li>
  )
}
