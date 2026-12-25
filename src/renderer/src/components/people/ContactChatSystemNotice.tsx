import type { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import { botFaceSeed } from '../../../../shared/bot-avatar'
import { botInitial } from '../../../../shared/bots/bot-avatar-fallback'
import type {
  DirectConversationView,
  MessageView
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import { botFaceSrc } from '../bots/bot-avatar-image'
import type { ChiefOfStaffAvatarState } from '../bots/chief-of-staff-avatar'
import { BotAvatar, BotAvatarTile } from '../bots/BotAvatar'
import { isDisplayableAvatarImageUrl, remoteBotDrawingSrc } from '../bots/BotGroupMosaic'
import type { ForwardedAvatarDescriptor } from '../forward-message/forwarded-message-model'
import { formatBotOwnerBadge } from './ContactChatMessageRow'
import type { ContactView } from './people-view-model'

export function isDirectSystemNotice(message: MessageView): boolean {
  return (
    message.kind === 'event' ||
    message.kind === 'bot_invite_request' ||
    message.senderKind === 'system' ||
    (message.kind !== 'bot_reply' && message.body.startsWith('Invited bot '))
  )
}

export function resolveRemoteBotAvatarSrc(
  botMember: NonNullable<DirectConversationView['botMembers']>[number] | undefined,
  localBot: Bot | undefined,
  fallbackBotId?: string
): string | null {
  const drawing = remoteBotDrawingSrc(botMember?.avatarDescriptor)
  if (drawing) {
    return drawing
  }
  if (
    botMember?.avatarDescriptor.source === 'uploaded' &&
    botMember.avatarDescriptor.uploadedAsset?.toLowerCase().startsWith('data:image/')
  ) {
    return botMember.avatarDescriptor.uploadedAsset
  }
  if (botMember?.avatarDescriptor.seed?.trim()) {
    return botFaceSrc(botMember.avatarDescriptor.seed.trim())
  }
  if (localBot) {
    return botFaceSrc(botFaceSeed(localBot))
  }
  const seed = botMember?.botId ?? fallbackBotId
  return seed?.trim() ? botFaceSrc(seed.trim()) : null
}

export function resolveDirectBotBadge(
  ownerAccountId: AccountId | undefined,
  hasLocalBot: boolean,
  accountId: AccountId,
  person: ContactView,
  t: ReturnType<typeof useTranslate>
): string {
  const isOwnOwner = ownerAccountId === accountId || (ownerAccountId === undefined && hasLocalBot)
  return formatBotOwnerBadge({
    isOwnOwner,
    ownerName: ownerAccountId === person.id ? person.name : null,
    t
  })
}

export function renderDirectBotAvatar(
  localBot: Bot | undefined,
  remoteSrc: string | null,
  botName: string,
  state: ChiefOfStaffAvatarState = 'idle'
): React.ReactNode {
  return localBot ? (
    <BotAvatar bot={localBot} reactiveState={state} className="size-6 rounded-[17%] text-2xs" />
  ) : (
    <BotAvatarTile
      src={remoteSrc}
      fallback={botInitial(botName)}
      className="size-6 rounded-[17%] text-2xs"
    />
  )
}

export function resolveDirectBotMessageMeta({
  message,
  conversation,
  ownBots,
  accountId,
  person,
  t
}: {
  message: MessageView
  conversation: DirectConversationView | null
  ownBots: readonly Bot[]
  accountId: AccountId
  person: ContactView
  t: ReturnType<typeof useTranslate>
}): {
  botName: string
  senderBadge: string
  customAvatar: React.ReactNode
  avatarDescriptor: ForwardedAvatarDescriptor
} {
  const botMember = conversation?.botMembers?.find((b) => b.botId === message.senderBotId)
  const localBot = ownBots.find((b) => b.id === message.senderBotId)
  const botName = botMember?.displayName ?? localBot?.name ?? 'Bot'
  const senderBadge = resolveDirectBotBadge(
    botMember?.ownerAccountId,
    Boolean(localBot),
    accountId,
    person,
    t
  )
  const remoteSrc = resolveRemoteBotAvatarSrc(botMember, localBot, message.senderBotId ?? undefined)
  const customAvatar = renderDirectBotAvatar(localBot, remoteSrc, botName)
  const uploadedUrl =
    botMember?.avatarDescriptor.source === 'uploaded' &&
    isDisplayableAvatarImageUrl(botMember.avatarDescriptor.uploadedAsset)
      ? botMember.avatarDescriptor.uploadedAsset
      : null
  const avatarDescriptor: ForwardedAvatarDescriptor = {
    kind: 'bot',
    id: message.senderBotId ?? localBot?.id ?? null,
    seed:
      botMember?.avatarDescriptor.seed?.trim() ||
      (localBot ? botFaceSeed(localBot) : null) ||
      message.senderBotId ||
      botName,
    ...(uploadedUrl ? { url: uploadedUrl } : {})
  }
  return {
    botName,
    senderBadge:
      message.state === 'local'
        ? `${senderBadge} · ${t('people.chat.stateLocal', 'Local only')}`
        : senderBadge,
    customAvatar,
    avatarDescriptor
  }
}

export function renderDirectSystemNotice({
  message,
  conversation,
  ownBots,
  accountId,
  person,
  t
}: {
  message: MessageView
  conversation: DirectConversationView | null
  ownBots: readonly Bot[]
  accountId: AccountId
  person: ContactView
  t: ReturnType<typeof useTranslate>
}): React.ReactNode {
  const eventType = String(message.metadata?.event ?? '')
  const actorId =
    typeof message.metadata?.actor_account_id === 'string'
      ? message.metadata.actor_account_id
      : message.senderId
  const actorName =
    actorId === accountId
      ? t('people.chat.you', 'You')
      : actorId === person.id
        ? person.name
        : actorId
  const isInvite = eventType === 'bot_invited' || message.body.startsWith('Invited bot ')
  if (isInvite) {
    const metaBotId =
      typeof message.metadata?.bot_id === 'string' ? message.metadata.bot_id : undefined
    const bodyBotName = message.body.startsWith('Invited bot ')
      ? message.body.slice('Invited bot '.length).trim()
      : ''
    const botMember =
      (metaBotId ? conversation?.botMembers?.find((b) => b.botId === metaBotId) : undefined) ??
      conversation?.botMembers?.find(
        (b) => b.ownerAccountId === actorId && (!bodyBotName || b.displayName === bodyBotName)
      )
    const localBot =
      (metaBotId ? ownBots.find((b) => b.id === metaBotId) : undefined) ??
      (actorId === accountId && bodyBotName
        ? ownBots.find((b) => b.name === bodyBotName)
        : undefined)
    const botName =
      typeof message.metadata?.display_name === 'string' && message.metadata.display_name.trim()
        ? message.metadata.display_name.trim()
        : (botMember?.displayName ?? localBot?.name ?? (bodyBotName || 'Bot'))
    const avatarSrc = resolveRemoteBotAvatarSrc(botMember, localBot, metaBotId)
    return (
      <span className="inline-flex flex-wrap items-center justify-center gap-1.5">
        <span className="font-medium text-foreground/80">{actorName}</span>
        <span>{t('bots.groups.invitedVerb', 'invited')}</span>
        {localBot ? (
          <BotAvatar bot={localBot} className="size-4 shrink-0 rounded-[20%] text-[9px]" />
        ) : (
          <BotAvatarTile
            src={avatarSrc}
            fallback={botInitial(botName)}
            className="size-4 shrink-0 rounded-[20%] text-[9px]"
          />
        )}
        <span className="font-medium text-foreground/80">{botName}</span>
      </span>
    )
  }
  if (eventType === 'bot_removed') {
    const metaBotId =
      typeof message.metadata?.bot_id === 'string' ? message.metadata.bot_id : undefined
    const botMember = metaBotId
      ? conversation?.botMembers?.find((b) => b.botId === metaBotId)
      : undefined
    const localBot = metaBotId ? ownBots.find((b) => b.id === metaBotId) : undefined
    const botName = String(message.metadata?.display_name ?? botMember?.displayName ?? 'Bot')
    const avatarSrc = resolveRemoteBotAvatarSrc(botMember, localBot, metaBotId)
    return (
      <span className="inline-flex flex-wrap items-center justify-center gap-1.5">
        {localBot ? (
          <BotAvatar bot={localBot} className="size-4 shrink-0 rounded-[20%] text-[9px]" />
        ) : (
          <BotAvatarTile
            src={avatarSrc}
            fallback={botInitial(botName)}
            className="size-4 shrink-0 rounded-[20%] text-[9px]"
          />
        )}
        <span>
          {t('people.chat.botLeftConversation', '{{bot}} left the conversation', { bot: botName })}
        </span>
      </span>
    )
  }
  return <span>{message.body.trim()}</span>
}
