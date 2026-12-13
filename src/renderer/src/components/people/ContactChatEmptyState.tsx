import { Users } from 'lucide-react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import {
  NATIVE_CHAT_EMPTY_AVATAR_CLASS_NAME,
  NativeChatCenteredState
} from '../native-chat/host-access/NativeChatEmptyState'
import type { ContactView } from './people-view-model'
import { PersonAvatar } from './PersonAvatar'

export function ContactChatEmptyState({
  person,
  loadingInitial = false
}: {
  person: ContactView
  loadingInitial?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const description = person.description?.trim()
  const connectedAt = person.connectedAt
  const formattedSince =
    typeof connectedAt === 'number' && Number.isFinite(connectedAt) && connectedAt > 0
      ? new Intl.DateTimeFormat(locale, {
          month: 'short',
          day: 'numeric',
          year: 'numeric'
        }).format(new Date(connectedAt))
      : null
  const friendshipLabel = formattedSince
    ? t('people.chat.friendsSince', 'Friends since {{date}}', { date: formattedSince })
    : t('people.chat.connectedOnKnotport', 'Connected on Knotport')
  const showHandle = Boolean(person.handle && person.handle !== person.name)

  return (
    <NativeChatCenteredState
      label={t('components.native-chat.transcriptLabel', 'Conversation')}
      dockAnchored
      icon={
        <PersonAvatar
          face={person.face}
          name={person.name}
          className={NATIVE_CHAT_EMPTY_AVATAR_CLASS_NAME}
        />
      }
    >
      <div className="flex max-w-sm flex-col items-center gap-1" data-contact-chat-empty-state="">
        <h2 className="break-words text-sm font-semibold text-chat-foreground-strong">
          {person.name}
        </h2>
        {showHandle ? (
          <p className="font-mono text-xs text-chat-foreground-faint">{person.handle}</p>
        ) : null}
      </div>
      {loadingInitial ? (
        <p className="text-xs text-chat-foreground-faint">
          {t('people.chat.loading', 'Loading messages…')}
        </p>
      ) : (
        <>
          <p
            data-contact-chat-friendship=""
            className="inline-flex items-center gap-1.5 text-xs text-chat-foreground-faint"
          >
            <Users className="size-3.5 shrink-0" aria-hidden />
            <span>{friendshipLabel}</span>
          </p>
          {description ? (
            <p
              data-contact-chat-bio=""
              className="max-w-sm whitespace-pre-wrap break-words rounded-lg border border-border/60 bg-muted/30 px-3.5 py-2 text-xs leading-5 text-chat-foreground"
            >
              {description}
            </p>
          ) : null}
        </>
      )}
    </NativeChatCenteredState>
  )
}
