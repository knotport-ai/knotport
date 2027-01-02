import { AlertCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { messageWithoutBots } from '../../../../shared/conversations/message-without-bots'
import { failedBotMentions, failedBotSentence } from './failed-bot-mentions'
import type {
  ClientMessageId,
  MessageFailureReason,
  MessageView,
  RetryUnsentMessage
} from '../../../../shared/conversations/chat-view'

/** The small red mark beside an unsent bubble; the reason is its tooltip and accessible name. */
export function FailedSendMark({
  message,
  isGroup = false
}: {
  message: MessageView
  isGroup?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const reason = failedSendLabel(message, t, isGroup)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-message-failed-mark={message.clientId}
          aria-label={reason}
          className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-destructive focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <AlertCircle className="size-3.5" aria-hidden />
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4} className="max-w-64">
        {reason}
      </TooltipContent>
    </Tooltip>
  )
}

function UnsentActionDot(): React.JSX.Element {
  return <span aria-hidden>·</span>
}

export function OutgoingFailedLine({
  message,
  isGroup = false,
  onRetry,
  onEdit,
  onDiscard
}: {
  message: MessageView
  isGroup?: boolean
  onRetry: RetryUnsentMessage
  onEdit?: (message: MessageView) => void
  onDiscard: (clientId: ClientMessageId) => void
}): React.JSX.Element {
  const t = useTranslate()
  const failedBots = failedBotMentions(message)
  const failedBotIds = failedBots.map(({ botId }) => botId)
  const canSendWithoutBots = messageWithoutBots(message, failedBotIds) !== null
  const openAccountSettings = (): void => {
    const state = useAppStore.getState()
    state.openSettingsTarget({ pane: 'knotport-account', repoId: null })
    state.openSettingsPage()
  }
  return (
    <div className="mt-0.5 flex flex-wrap items-center justify-end gap-x-1 px-1 text-2xs leading-4 text-chat-foreground-faint">
      <span className="min-w-0 text-end font-medium wrap-break-word text-destructive">
        {message.failureReason?.startsWith('bot-') &&
        message.failureReason !== 'bot-signature-rejected' &&
        (failedBots.length > 0 || !(isGroup && message.failureReason === 'bot-not-in-group')) ? (
          <>{t('people.chat.notSent', 'Not sent')} · </>
        ) : null}
        {failedSendLabel(message, t, isGroup)}
      </span>
      <span className="inline-flex flex-wrap items-center justify-end gap-x-1">
        {message.failureReason === 'device-pending-review' ? (
          <>
            <Button
              type="button"
              variant="link-muted"
              size="inlineInherit"
              data-message-account-settings={message.clientId}
              onClick={openAccountSettings}
            >
              {t('people.chat.accountSettings', 'Account Settings')}
            </Button>
            <UnsentActionDot />
          </>
        ) : null}
        {canSendWithoutBots ? (
          <>
            <Button
              type="button"
              variant="link-muted"
              size="inlineInherit"
              data-message-send-without-bots={message.clientId}
              onClick={() => onRetry(message.clientId, failedBotIds)}
            >
              {t('people.chat.sendWithoutBots', 'Send without {{bots}}', {
                bots: failedBots.map(({ name }) => `@${name}`).join(', ')
              })}
            </Button>
            <UnsentActionDot />
          </>
        ) : null}
        <Button
          type="button"
          variant="link-muted"
          size="inlineInherit"
          data-message-retry={message.clientId}
          onClick={() => onRetry(message.clientId)}
        >
          {t('people.chat.retry', 'Retry')}
        </Button>
        {onEdit ? (
          <>
            <UnsentActionDot />
            <Button
              type="button"
              variant="link-muted"
              size="inlineInherit"
              data-message-edit={message.clientId}
              onClick={() => onEdit(message)}
            >
              {t('people.chat.editUnsent', 'Edit')}
            </Button>
          </>
        ) : null}
        <UnsentActionDot />
        <Button
          type="button"
          variant="link-muted"
          size="inlineInherit"
          data-message-discard={message.clientId}
          onClick={() => onDiscard(message.clientId)}
        >
          {t('people.chat.discard', 'Discard')}
        </Button>
      </span>
    </div>
  )
}

/** Names the bots a send was refused over when they are known. */
function failedSendLabel(
  message: MessageView,
  t: ReturnType<typeof useTranslate>,
  isGroup: boolean
): string {
  const failedBots = failedBotMentions(message)
  return failedBots.length > 0
    ? failedBots.map((bot) => failedBotSentence(bot, t, isGroup)).join(' ')
    : failureReasonLabel(message.failureReason, t, isGroup)
}

function failureReasonLabel(
  reason: MessageFailureReason | null,
  t: ReturnType<typeof useTranslate>,
  isGroup: boolean
): string {
  switch (reason) {
    case 'blocked':
      return t('people.chat.failedBlocked', 'Not sent — you can’t message this person')
    case 'device-pending-review':
      return isGroup
        ? t('people.chat.failedDevicePendingReview', 'Not sent — this device is pending review')
        : t('people.chat.failedConfirmDevice', 'Not sent. Confirm this device in Account Settings.')
    case 'forbidden':
      return isGroup
        ? t('people.chat.failedGroupForbidden', 'Not sent — you can’t send messages in this group')
        : t('people.chat.failedForbidden', 'Not sent — you don’t have permission to send here')
    case 'not-contact':
      return isGroup
        ? t('people.chat.failedGroupForbidden', 'Not sent — you can’t send messages in this group')
        : t('people.chat.failedNotContact', 'Not sent — no longer a contact')
    case 'peer-unavailable':
      return t('people.chat.failedPeerUnavailable', 'Not sent — person is unavailable')
    case 'too-large':
      return t('people.chat.failedTooLarge', 'Not sent — message is too long')
    case 'closed':
      return t('people.chat.failedClosed', 'Not sent — this group is closed')
    case 'bot-not-in-group':
      return isGroup
        ? t('people.chat.failedBotNotInGroup', 'Not sent — that bot is not in this group')
        : t(
            'people.chat.failedBotNotInDirectChat',
            'That bot is unavailable in this chat. Choose a bot from the mention list.'
          )
    case 'bot-signature-rejected':
      return t(
        'people.chat.failedBotSignature',
        'Not sent. The bot command signature could not be verified.'
      )
    case 'bot-host-unavailable':
      return t(
        'people.chat.botHostUnavailable',
        'This bot is unavailable. Ask its owner to check the computer that hosts it.'
      )
    case 'bot-not-registered':
      return t(
        'people.chat.botNotRegistered',
        'This bot hasn’t synced yet. Try again after it connects.'
      )
    case 'bot-ownership-forbidden':
      return t(
        'people.chat.botOwnershipForbidden',
        'This bot belongs to another account. Choose a bot owned by this account.'
      )
    case 'bot-mention-owner-only':
      return t(
        'people.chat.failedBotAskOwner',
        'Only its owner can mention this bot. Ask them to share it.'
      )
    case 'bot-unavailable':
      return t(
        'people.chat.failedChooseAvailableBot',
        'This bot is unavailable. Choose another bot.'
      )
    case 'last-group-admin':
    case 'last-group-member':
    case 'invite-invalid':
    case 'join-request-decided':
    case 'join-request-unavailable':
    case 'delegation-forbidden':
    case 'delegation-contacts-only':
    case 'delegation-disabled':
    case 'delegation-pass-not-allowed':
    case 'delegation-state-conflict':
    case 'empty':
    case 'rejected':
    case null:
      return t('people.chat.failedGeneric', 'Not sent')
  }
}
