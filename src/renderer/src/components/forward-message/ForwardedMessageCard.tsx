import { ForwardRecordCard } from './ForwardRecordCard'
import { useContext, useMemo, useSyncExternalStore } from 'react'
import { BotAvatar, BotAvatarTile } from '@/components/bots/BotAvatar'
import { botFaceSrc } from '@/components/bots/bot-avatar-image'
import {
  groupBotAvatarSrc,
  groupBotFaceSrc,
  isDisplayableAvatarImageUrl,
  personFaceOf
} from '@/components/bots/BotGroupMosaic'
import { NativeChatDeferredCodeBlock } from '@/components/native-chat/markdown/code/NativeChatCodeBlock'
import { NativeChatMarkdown } from '@/components/native-chat/markdown/NativeChatMarkdown'
import { getChatClientStore } from '@/components/people/chat-client-store'
import { PersonAvatar } from '@/components/people/PersonAvatar'
import { appPeopleSource, PeopleSourceContext } from '@/components/people/people-source'
import type { PersonFace } from '@/components/people/people-view-model'
import { useTranslate } from '@/i18n/use-translate'
import { readBots, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import { botInitial } from '../../../../shared/bots/bot-avatar-fallback'
import type { GroupBotMemberView } from '../../../../shared/conversations/chat-view'
import type { ParsedForwardedMessage } from './forwarded-message-model'

/** Unified compact desktop Markdown prose shared by Bot replies and forwarded messages. */
export const COMPACT_CHAT_MARKDOWN_CLASS =
  'text-sm leading-[1.45] text-chat-foreground [&>:first-child]:mt-0 [&>:last-child]:mb-0 [&_p]:my-1.5 [&_ul]:my-1.5 [&_ol]:my-1.5 [&_li]:leading-[1.45] [&_[data-native-chat-code-block]]:my-1.5 [&_:is(h1,h2,h3,h4,h5,h6)]:mt-2.5 [&_:is(h1,h2,h3,h4,h5,h6)]:mb-1'

export type ForwardedAvatarPersonHint = {
  id: string
  name: string
  face: PersonFace
}

export type ForwardedAvatarDirectory = {
  localBots?: readonly Bot[]
  groupBots?: readonly GroupBotMemberView[]
  people?: readonly ForwardedAvatarPersonHint[]
}

const EMPTY_BOTS: readonly Bot[] = []
const EMPTY_GROUP_BOTS: readonly GroupBotMemberView[] = []
const EMPTY_PEOPLE: readonly ForwardedAvatarPersonHint[] = []
const readChatSnapshot = () => getChatClientStore().getSnapshot()
const subscribeChatStore = (listener: () => void) => getChatClientStore().subscribe(listener)

function normalizeLookupName(value: string | null | undefined): string {
  return value?.trim().toLowerCase() ?? ''
}

function useLiveAvatarDirectory(explicit?: ForwardedAvatarDirectory): {
  localBots: readonly Bot[]
  groupBots: readonly GroupBotMemberView[]
  people: readonly ForwardedAvatarPersonHint[]
} {
  const catalogBots = useSyncExternalStore(subscribeToBotChanges, readBots, readBots)
  const chatSnapshot = useSyncExternalStore(subscribeChatStore, readChatSnapshot, readChatSnapshot)
  const peopleContext = useContext(PeopleSourceContext)
  const peopleSource = peopleContext ?? appPeopleSource()
  const peopleSnapshot = useSyncExternalStore(
    peopleSource.subscribe,
    peopleSource.getSnapshot,
    peopleSource.getSnapshot
  )

  return useMemo(() => {
    const localBots = explicit?.localBots?.length
      ? [...explicit.localBots, ...catalogBots]
      : catalogBots.length > 0
        ? catalogBots
        : EMPTY_BOTS

    const groupBots: GroupBotMemberView[] = [...(explicit?.groupBots ?? EMPTY_GROUP_BOTS)]
    const people: ForwardedAvatarPersonHint[] = [...(explicit?.people ?? EMPTY_PEOPLE)]

    if (chatSnapshot.status === 'ready') {
      for (const conv of Object.values(chatSnapshot.conversationsByPeer)) {
        if (conv?.botMembers) {
          groupBots.push(...conv.botMembers)
        }
      }
      for (const group of chatSnapshot.groups ?? []) {
        groupBots.push(...group.botMembers)
        for (const member of group.members) {
          people.push({
            id: member.accountId,
            name: member.displayName || member.accountId,
            face: personFaceOf(member.accountId, member.avatarUrl)
          })
        }
      }
    }

    if (peopleSnapshot.kind === 'ready') {
      for (const contact of peopleSnapshot.contacts) {
        people.push({
          id: contact.id,
          name: contact.name,
          face: contact.face
        })
      }
    }

    return { localBots, groupBots, people }
  }, [
    explicit?.groupBots,
    explicit?.localBots,
    explicit?.people,
    catalogBots,
    chatSnapshot,
    peopleSnapshot
  ])
}

/** Renders the real Bot or Person avatar for a forwarded message source (structured or legacy). */
export function ForwardedSourceAvatar({
  forwarded,
  directory,
  className = 'size-3.5 shrink-0 rounded-[17%] text-3xs'
}: {
  forwarded: Pick<ParsedForwardedMessage, 'senderName' | 'sourceLabel' | 'senderKind' | 'avatar'>
  directory?: ForwardedAvatarDirectory
  className?: string
}): React.JSX.Element | null {
  const { localBots, groupBots, people } = useLiveAvatarDirectory(directory)
  const displayName = forwarded.senderName || forwarded.sourceLabel || ''
  if (!displayName) {
    return null
  }
  const nameKey = normalizeLookupName(forwarded.senderName)
  const sourceKey = normalizeLookupName(forwarded.sourceLabel)
  const avatar = forwarded.avatar

  const findLocalBot = (id?: string | null): Bot | undefined =>
    (id ? localBots.find((bot) => bot.id === id) : undefined) ??
    (nameKey ? localBots.find((bot) => normalizeLookupName(bot.name) === nameKey) : undefined)

  const findGroupBot = (id?: string | null): GroupBotMemberView | undefined =>
    (id ? groupBots.find((bot) => bot.botId === id) : undefined) ??
    (nameKey
      ? groupBots.find((bot) => normalizeLookupName(bot.displayName) === nameKey)
      : undefined)

  const findPerson = (id?: string | null): ForwardedAvatarPersonHint | undefined =>
    (id ? people.find((person) => person.id === id) : undefined) ??
    (nameKey ? people.find((person) => normalizeLookupName(person.name) === nameKey) : undefined)

  if (avatar?.kind === 'bot' || forwarded.senderKind === 'bot') {
    const localBot = findLocalBot(avatar?.id)
    if (localBot) {
      return (
        <span data-forwarded-source-avatar="bot" className="inline-flex shrink-0">
          <BotAvatar bot={localBot} className={className} />
        </span>
      )
    }
    const groupBot = findGroupBot(avatar?.id)
    if (groupBot) {
      return (
        <span data-forwarded-source-avatar="bot" className="inline-flex shrink-0">
          <BotAvatarTile
            src={groupBotAvatarSrc(groupBot)}
            fallbackSrc={groupBotFaceSrc(groupBot)}
            fallback={botInitial(displayName)}
            className={className}
          />
        </span>
      )
    }
    const fallbackFace = botFaceSrc(avatar?.seed || avatar?.id || displayName)
    const primarySrc = isDisplayableAvatarImageUrl(avatar?.url) ? avatar.url : fallbackFace
    return (
      <span data-forwarded-source-avatar="bot" className="inline-flex shrink-0">
        <BotAvatarTile
          src={primarySrc}
          fallbackSrc={primarySrc !== fallbackFace ? fallbackFace : null}
          fallback={botInitial(displayName)}
          className={className}
        />
      </span>
    )
  }

  if (avatar?.kind === 'person' || forwarded.senderKind === 'person') {
    const person = findPerson(avatar?.id)
    if (person) {
      return (
        <span data-forwarded-source-avatar="person" className="inline-flex shrink-0">
          <PersonAvatar face={person.face} name={displayName} className={className} />
        </span>
      )
    }
    const face: PersonFace = isDisplayableAvatarImageUrl(avatar?.url)
      ? { kind: 'picture', src: avatar.url }
      : { kind: 'generated', seed: avatar?.seed || avatar?.id || displayName }
    return (
      <span data-forwarded-source-avatar="person" className="inline-flex shrink-0">
        <PersonAvatar face={face} name={displayName} className={className} />
      </span>
    )
  }

  // Legacy forwarded text without structured metadata: match local/synced bots first, then people.
  const matchedLocalBot = findLocalBot()
  if (matchedLocalBot) {
    return (
      <span data-forwarded-source-avatar="bot" className="inline-flex shrink-0">
        <BotAvatar bot={matchedLocalBot} className={className} />
      </span>
    )
  }
  const matchedGroupBot = findGroupBot()
  if (matchedGroupBot) {
    return (
      <span data-forwarded-source-avatar="bot" className="inline-flex shrink-0">
        <BotAvatarTile
          src={groupBotAvatarSrc(matchedGroupBot)}
          fallbackSrc={groupBotFaceSrc(matchedGroupBot)}
          fallback={botInitial(displayName)}
          className={className}
        />
      </span>
    )
  }
  const matchedPerson = findPerson()
  if (matchedPerson) {
    return (
      <span data-forwarded-source-avatar="person" className="inline-flex shrink-0">
        <PersonAvatar face={matchedPerson.face} name={displayName} className={className} />
      </span>
    )
  }

  // If the context label matches a known person (e.g. a peer's bot replying inside a 1:1 DM), render a Bot face.
  const sourceMatchesPerson =
    Boolean(sourceKey) && people.some((person) => normalizeLookupName(person.name) === sourceKey)
  if (sourceMatchesPerson && forwarded.senderName) {
    return (
      <span data-forwarded-source-avatar="bot" className="inline-flex shrink-0">
        <BotAvatarTile
          src={botFaceSrc(forwarded.senderName)}
          fallback={botInitial(displayName)}
          className={className}
        />
      </span>
    )
  }

  return (
    <span data-forwarded-source-avatar="person" className="inline-flex shrink-0">
      <PersonAvatar
        face={{ kind: 'generated', seed: displayName }}
        name={displayName}
        className={className}
      />
    </span>
  )
}

export function ForwardedMessageCard({
  forwarded,
  variant,
  renderNote,
  directory,
  className
}: {
  forwarded: ParsedForwardedMessage
  variant: 'standalone-own' | 'standalone-peer' | 'embedded'
  renderNote?: (note: string) => React.ReactNode
  directory?: ForwardedAvatarDirectory
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  if (forwarded.bundle) {
    return (
      <ForwardRecordCard
        record={forwarded.bundle}
        source={forwarded.sourceLabel}
        note={forwarded.note}
      />
    )
  }
  const primaryName = forwarded.senderName || forwarded.sourceLabel
  const contextLabel =
    forwarded.senderName && forwarded.sourceLabel && forwarded.sourceLabel !== forwarded.senderName
      ? forwarded.sourceLabel
      : null

  const bubbleSurfaceClass =
    variant === 'embedded'
      ? 'min-w-0 max-w-full'
      : variant === 'standalone-own'
        ? 'min-w-0 max-w-full rounded-2xl bg-chat-user-surface px-3.5 py-2 text-chat-foreground-strong'
        : 'min-w-0 max-w-full rounded-2xl bg-muted/65 px-3.5 py-2 text-chat-foreground dark:bg-muted/40'

  return (
    <div data-forwarded-message-card="" className={cn(bubbleSurfaceClass, className)}>
      {forwarded.note ? (
        <div className="mb-2 min-w-0 select-text whitespace-pre-wrap break-words text-sm leading-[1.45]">
          {renderNote ? renderNote(forwarded.note) : forwarded.note}
        </div>
      ) : null}
      <div
        data-forwarded-message-header=""
        className="mb-1 flex min-w-0 items-center gap-1.5 text-xs font-medium leading-tight text-callout-note"
      >
        <span className="shrink-0">
          {primaryName
            ? t('components.forwardMessage.forwardedFrom', 'Forwarded from')
            : t('components.forwardMessage.forwardedMessage', 'Forwarded message')}
        </span>
        {primaryName ? (
          <>
            <ForwardedSourceAvatar
              forwarded={forwarded}
              directory={directory}
              className="size-3.5 shrink-0 rounded-[17%] text-3xs"
            />
            <span
              data-forwarded-sender-name=""
              className="truncate font-semibold text-callout-note"
            >
              {primaryName}
            </span>
          </>
        ) : null}
        {contextLabel ? (
          <>
            <span className="shrink-0 text-chat-foreground-faint" aria-hidden>
              ·
            </span>
            <span
              data-forwarded-source-label=""
              className="truncate font-normal text-chat-foreground-faint"
            >
              {contextLabel}
            </span>
          </>
        ) : null}
      </div>
      <div
        data-forwarded-message-body=""
        data-bot-markdown-body=""
        className="min-w-0 select-text text-sm leading-[1.45] break-words text-chat-foreground"
      >
        <NativeChatMarkdown
          content={forwarded.body}
          variant="document"
          renderCodeBlock={NativeChatDeferredCodeBlock}
          linkifyFilePaths
          className={COMPACT_CHAT_MARKDOWN_CLASS}
        />
      </div>
    </div>
  )
}
