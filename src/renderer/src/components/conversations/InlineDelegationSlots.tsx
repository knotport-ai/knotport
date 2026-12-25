// Receiver activity slots (Bot & Person) for `InlineDelegationBlock`.
import { Check, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { generatedAvatar } from '../../../../shared/avatars/generated-avatar'
import { botUploadVersion } from '../../../../shared/bot-avatar'
import { botInitial } from '../../../../shared/bots/bot-avatar-fallback'
import { isChiefOfStaffBot } from '../../../../shared/bots/chief-of-staff-policy'
import type { DelegationView } from '../../../../shared/conversations/chat-wire'
import { BotAvatar, BotAvatarTile } from '../bots/BotAvatar'
import type { ChiefOfStaffAvatarState } from '../bots/chief-of-staff-avatar'
import { AVATAR_MOSAIC_CELL_CLASS, personFaceOf } from '../bots/BotGroupMosaic'
import { PersonAvatar } from '../people/PersonAvatar'
import { NativeChatWorkingStatus } from '../native-chat/conversation/turns/NativeChatWorkingStatus'
import type { DelegationBotPhase } from './delegation-bot-run'
import type { DelegationParticipantDisplay, InlineDelegationActions } from './InlineDelegationBlock'

export type InlineInputMode = null | 'ask_back' | 'complete' | 'decline'

type ParticipantAvatarSize = 'xs' | 'sm' | 'message' | 'row' | 'item' | 'cell'

const PARTICIPANT_AVATAR_CLASS: Record<ParticipantAvatarSize, string> = {
  xs: 'size-3.5 rounded-[2.5px] border-0 text-3xs',
  sm: 'size-6 rounded-[4px] border-0 text-xs',
  message: 'size-6 rounded-[17%] border-0 text-2xs',
  row: 'size-4 text-[9px]',
  item: 'size-5 text-2xs',
  cell: AVATAR_MOSAIC_CELL_CLASS
}

export function DelegationParticipantAvatar({
  participant,
  size
}: {
  participant: DelegationParticipantDisplay
  /** `message` is a chat message sender's own size; `row` and `item` are those of the Items list and an
   *  open item; `cell` is one tile of an `AvatarMosaic`. */
  size: ParticipantAvatarSize
}): React.JSX.Element {
  const bots = useBots(participant.kind === 'bot')
  const dimClass = PARTICIPANT_AVATAR_CLASS[size]
  const cell = size === 'cell'
  if (participant.kind === 'bot') {
    // This computer's own bot draws the face its messages have, over the copy the chat carries.
    const localBot = bots.find((entry) => entry.id === participant.id)
    if (localBot) {
      return <BotAvatar bot={localBot} cell={cell} className={dimClass} />
    }
    const face = generatedAvatar('gaze-3d', participant.avatarSeed ?? participant.id, false).src
    return (
      <BotAvatarTile
        src={participant.avatarUrl ?? face}
        fallbackSrc={face}
        fallback={botInitial(participant.name)}
        cell={cell}
        className={dimClass}
      />
    )
  }
  return (
    <PersonAvatar
      face={personFaceOf(participant.id, participant.avatarUrl ?? null)}
      name={participant.name}
      cell={cell}
      className={dimClass}
    />
  )
}

function botIdentityOf(
  participant: DelegationParticipantDisplay,
  dawnPuff?: boolean,
  reactiveState?: ChiefOfStaffAvatarState
) {
  const face = generatedAvatar('gaze-3d', participant.avatarSeed ?? participant.id, false).src
  return {
    name: participant.ownerName
      ? `${participant.ownerName}'s ${participant.name}`
      : participant.name,
    src: participant.avatarUrl ?? face,
    fallbackSrc: face,
    fallback: botInitial(participant.name),
    showName: true,
    ...(dawnPuff ? { dawnPuff: true } : {}),
    ...(reactiveState ? { reactiveState } : {})
  }
}

export function BotReceiverSlot({
  delegation,
  receiver,
  isSender,
  isTarget,
  botStepLabel,
  botStartedAt,
  botWorkedSeconds,
  botPhase,
  busy,
  actions
}: {
  delegation: DelegationView
  receiver: DelegationParticipantDisplay
  isSender: boolean
  isTarget: boolean
  botStepLabel?: string | null
  botStartedAt?: number | null
  botWorkedSeconds?: number | null
  botPhase: DelegationBotPhase
  busy: boolean
  actions?: InlineDelegationActions
}): React.JSX.Element {
  const t = useTranslate()
  const bots = useBots(receiver.kind === 'bot')
  const localBot = !receiver.avatarUrl ? bots.find((entry) => entry.id === receiver.id) : undefined
  const dawnPuff = Boolean(
    localBot && isChiefOfStaffBot(localBot) && botUploadVersion(localBot.avatar) === null
  )
  const reactiveState: ChiefOfStaffAvatarState | undefined = dawnPuff
    ? delegation.state === 'asked_back'
      ? 'needs-you'
      : delegation.state === 'done'
        ? 'done'
        : undefined
    : undefined
  const bot = botIdentityOf(receiver, dawnPuff, reactiveState)
  const isActive = delegation.state === 'requested' || delegation.state === 'accepted'
  const fallbackStarted = Date.parse(delegation.createdAt)
  const startedAt = botStartedAt ?? (Number.isFinite(fallbackStarted) ? fallbackStarted : null)

  let pendingLabel: string | undefined
  if (isActive && botPhase === 'waiting-for-host') {
    pendingLabel = t('conversations.delegation.waitingForHost', "Waiting for the bot's computer")
  } else if (isActive && botPhase === 'waiting-for-approval') {
    pendingLabel = isTarget
      ? t('people.discussion.status.waitingForYourApproval', 'Waiting for your approval')
      : receiver.ownerName
        ? t('people.discussion.status.waitingForApproval', 'Waiting for {{name}} to approve', {
            name: receiver.ownerName
          })
        : t('conversations.delegation.waitingForOwnerApproval', 'Waiting for its owner to approve')
  } else if (isActive && botPhase === 'host-offline') {
    pendingLabel = receiver.ownerName
      ? t(
          'conversations.delegation.botOfflineOwner',
          "Offline — waiting for {{owner}}'s Knotport",
          { owner: receiver.ownerName }
        )
      : t('conversations.delegation.botOffline', 'Offline — waiting for host')
  } else if (delegation.state === 'asked_back') {
    pendingLabel = t('conversations.delegation.askedBack', 'Asked back')
  } else if (delegation.state === 'done' && botWorkedSeconds == null) {
    pendingLabel = t('conversations.delegation.done', 'Done')
  } else if (delegation.state === 'declined') {
    pendingLabel = t('conversations.delegation.declined', 'Declined')
  } else if (delegation.state === 'failed') {
    pendingLabel = t('conversations.delegation.failed', "Couldn't finish")
  } else if (delegation.state === 'withdrawn') {
    pendingLabel = t('conversations.delegation.withdrawn', 'Withdrawn')
  }

  const trailingActions =
    isActive && (actions?.onStopBot || (isSender && actions?.onWithdraw)) ? (
      <div className="flex shrink-0 items-center gap-1">
        {actions?.onStopBot ? (
          <Button
            type="button"
            variant="ghost-muted"
            size="xs"
            data-delegation-stop-bot=""
            aria-label={t('conversations.run.stop', 'Stop {{bot}}', { bot: receiver.name })}
            disabled={busy}
            onClick={() => void actions.onStopBot?.(delegation)}
          >
            {t('conversations.delegation.stop', 'Stop')}
          </Button>
        ) : null}
        {isSender && actions?.onWithdraw ? (
          <Button
            type="button"
            variant="ghost-muted"
            size="xs"
            disabled={busy}
            onClick={() => void actions.onWithdraw?.(delegation)}
          >
            {t('conversations.delegation.withdraw', 'Withdraw')}
          </Button>
        ) : null}
      </div>
    ) : undefined

  return (
    <NativeChatWorkingStatus
      bot={bot}
      pendingLabel={pendingLabel}
      stepLabel={isActive && botPhase === 'working' ? botStepLabel : null}
      startedAt={isActive && botPhase === 'working' ? startedAt : null}
      workedSeconds={delegation.state === 'done' ? (botWorkedSeconds ?? null) : null}
      verdict={delegation.state === 'failed' ? 'failure' : undefined}
      actions={trailingActions}
    />
  )
}

export function PersonReceiverSlot({
  delegation,
  receiver,
  isTarget,
  busy,
  inputMode,
  setInputMode,
  draft,
  setDraft,
  onSubmitMode,
  resultFiles,
  hasResultFiles,
  actions
}: {
  delegation: DelegationView
  receiver: DelegationParticipantDisplay
  isSender: boolean
  isTarget: boolean
  busy: boolean
  inputMode: InlineInputMode
  setInputMode: (mode: InlineInputMode) => void
  draft: string
  setDraft: (value: string) => void
  onSubmitMode: () => void
  resultFiles?: React.ReactNode
  hasResultFiles?: boolean
  actions?: InlineDelegationActions
}): React.JSX.Element {
  const t = useTranslate()

  const statusText = (() => {
    switch (delegation.state) {
      case 'requested':
        return isTarget
          ? t('conversations.delegation.status.requested', 'Requested')
          : t('conversations.delegation.status.waitingFor', 'Waiting for {{name}}', {
              name: receiver.name
            })
      case 'accepted':
        return t('conversations.delegation.status.working', 'Working')
      case 'asked_back':
        return t('conversations.delegation.status.askedBack', 'Asked back')
      case 'done':
        return t('conversations.delegation.status.done', 'Done')
      case 'declined':
        return t('conversations.delegation.status.declined', 'Declined')
      case 'withdrawn':
        return t('conversations.delegation.status.withdrawn', 'Withdrawn')
      case 'failed':
        return t('conversations.delegation.status.failed', "Couldn't finish")
    }
  })()

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex min-h-6 items-center gap-1.5 text-sm text-chat-foreground-faint">
        <DelegationParticipantAvatar participant={receiver} size="sm" />
        <span className="font-medium text-chat-foreground">{receiver.name}</span>
        <span data-delegation-person-status="">{statusText}</span>
      </div>

      {isTarget && delegation.state === 'requested' && !inputMode ? (
        <div data-delegation-actions="requested" className="flex flex-wrap items-center gap-1.5">
          {actions?.onAccept ? (
            <Button
              type="button"
              size="xs"
              disabled={busy}
              onClick={() => void actions.onAccept?.(delegation)}
            >
              <Check className="size-3" aria-hidden />
              {t('conversations.delegation.accept', 'Accept')}
            </Button>
          ) : null}
          {actions?.onAskBack ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={busy}
              onClick={() => {
                setDraft('')
                setInputMode('ask_back')
              }}
            >
              {t('conversations.delegation.askBack', 'Ask back')}
            </Button>
          ) : null}
          {actions?.onDecline ? (
            <Button
              type="button"
              variant="ghost-muted"
              size="xs"
              disabled={busy}
              onClick={() => {
                setDraft('')
                setInputMode('decline')
              }}
            >
              {t('conversations.delegation.decline', 'Decline')}
            </Button>
          ) : null}
        </div>
      ) : null}

      {isTarget && delegation.state === 'accepted' && !inputMode ? (
        <div data-delegation-actions="accepted" className="flex flex-wrap items-center gap-1.5">
          {actions?.onComplete ? (
            <Button
              type="button"
              size="xs"
              disabled={busy}
              onClick={() => {
                setDraft('')
                setInputMode('complete')
              }}
            >
              <Check className="size-3" aria-hidden />
              {t('conversations.delegation.markDone', 'Mark done')}
            </Button>
          ) : null}
          {actions?.onAskBack ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={busy}
              onClick={() => {
                setDraft('')
                setInputMode('ask_back')
              }}
            >
              {t('conversations.delegation.askBack', 'Ask back')}
            </Button>
          ) : null}
        </div>
      ) : null}

      {isTarget && inputMode ? (
        <form
          className="flex flex-wrap items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault()
            onSubmitMode()
          }}
        >
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={
              inputMode === 'ask_back'
                ? t('conversations.delegation.askBackPlaceholder', 'Ask a clarifying question…')
                : inputMode === 'complete'
                  ? t('conversations.delegation.completePlaceholder', 'Add a short result note…')
                  : t('conversations.delegation.declinePlaceholder', 'Optional reason…')
            }
            disabled={busy}
            autoFocus
            className="h-7 flex-1"
          />
          <Button
            type="submit"
            size="xs"
            variant={inputMode === 'decline' ? 'destructive' : 'default'}
            disabled={
              busy ||
              (inputMode !== 'decline' &&
                !draft.trim() &&
                !(inputMode === 'complete' && hasResultFiles))
            }
          >
            {inputMode === 'ask_back'
              ? t('conversations.delegation.sendQuestion', 'Send')
              : inputMode === 'complete'
                ? t('conversations.delegation.markDone', 'Mark done')
                : t('conversations.delegation.decline', 'Decline')}
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost-muted"
            disabled={busy}
            onClick={() => {
              setDraft('')
              setInputMode(null)
            }}
            aria-label={t('common.cancel', 'Cancel')}
          >
            <X className="size-3" aria-hidden />
          </Button>
          {resultFiles ? <div className="basis-full">{resultFiles}</div> : null}
        </form>
      ) : null}
    </div>
  )
}
