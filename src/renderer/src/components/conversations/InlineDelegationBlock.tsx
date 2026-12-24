// 4-direction unified inline delegation/handoff card for both unified Groups and 1:1 People DMs.
// Reuses `NativeChatAgentMessageRow` (compact 1-line sender header + expandable brief) and
// `NativeChatWorkingStatus` (live Bot working clock + sanitized step label), with inline
// Accept / Ask back / Decline / Mark done controls and in-place reply rendering for human targets.
import { useState } from 'react'
import { ArrowRight, MessageSquare } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { AccountId } from '../../../../shared/conversations/people'
import {
  isOpenDelegationState,
  type DelegationView
} from '../../../../shared/conversations/chat-wire'
import { formatPlainTextPreview } from '../../../../shared/text/markdown-preview'
import {
  delegationFileAttachment,
  delegationFileKey
} from '../../../../shared/conversations/chat-document-attachments'
import {
  AddChatDocumentButton,
  SharedFileAttachment,
  StagedChatDocuments
} from './files/ChatDocumentAttachments'
import { useChatDocuments } from './files/use-chat-documents'
import { NativeChatAgentMessageBody } from '../native-chat/messages/rows/NativeChatAgentMessageBody'
import { NativeChatAgentMessageRow } from '../native-chat/messages/rows/NativeChatAgentMessageRow'
import type { DelegationBotPhase } from './delegation-bot-run'
import { delegationReasonWords } from './delegation-failure-words'
import {
  BotReceiverSlot,
  DelegationParticipantAvatar,
  PersonReceiverSlot,
  type InlineInputMode
} from './InlineDelegationSlots'

export type DelegationParticipantDisplay = {
  kind: 'person' | 'bot'
  id: string
  name: string
  avatarUrl?: string | null
  avatarSeed?: string
  ownerName?: string | null
}

export type InlineDelegationActions = {
  onAccept?: (delegation: DelegationView) => void | Promise<void>
  onAskBack?: (delegation: DelegationView, questionText: string) => void | Promise<void>
  onAnswer?: (delegation: DelegationView, answerText: string) => void | Promise<void>
  /** Words about it, kept with it; false when they did not get there. */
  onComment?: (delegation: DelegationView, text: string) => Promise<boolean>
  onComplete?: (
    delegation: DelegationView,
    resultText: string,
    attachmentIds?: readonly string[]
  ) => void | Promise<void>
  onDecline?: (delegation: DelegationView, reason?: string) => void | Promise<void>
  onWithdraw?: (delegation: DelegationView) => void | Promise<void>
  onStopBot?: (delegation: DelegationView) => void | Promise<void>
}

export type InlineDelegationBlockProps = {
  delegation: DelegationView
  viewerAccountId: AccountId
  sender: DelegationParticipantDisplay
  receiver: DelegationParticipantDisplay
  passedFromBotName?: string | null
  botStepLabel?: string | null
  botStartedAt?: number | null
  botWorkedSeconds?: number | null
  /** How far the bot's own run is; a bot whose run is not followed counts as working. */
  botPhase?: DelegationBotPhase
  busy?: boolean
  actions?: InlineDelegationActions
  className?: string
  conversationKind?: 'direct' | 'group'
}

export function InlineDelegationBlock({
  delegation,
  viewerAccountId,
  sender,
  receiver,
  passedFromBotName,
  botStepLabel,
  botStartedAt,
  botWorkedSeconds,
  botPhase = 'working',
  busy = false,
  actions,
  className,
  conversationKind = 'group'
}: InlineDelegationBlockProps): React.JSX.Element {
  const t = useTranslate()
  const [inputMode, setInputMode] = useState<InlineInputMode>(null)
  const [draft, setDraft] = useState('')
  const [answerDraft, setAnswerDraft] = useState('')

  const isSender = viewerAccountId === delegation.fromAccountId
  const isTarget = viewerAccountId === delegation.toAccountId
  const resultDocuments = useChatDocuments({
    accountId: viewerAccountId,
    conversationId: delegation.conversationId,
    kind: conversationKind,
    disabled: !isTarget || inputMode !== 'complete' || delegation.state !== 'accepted'
  })
  const isOpen = isOpenDelegationState(delegation.state)
  const timestamp = Date.parse(delegation.createdAt)
  const kindWord =
    delegation.purpose === 'question'
      ? t('conversations.delegation.kind.question', 'Question')
      : t('conversations.delegation.kind.handoff', 'Handed off')
  const lead =
    delegation.purpose === 'question'
      ? t('conversations.delegation.lead.question', 'Question from')
      : t('conversations.delegation.lead.handoff', 'Handed off by')

  const hasDetails =
    Boolean(delegation.details.trim()) || Boolean(passedFromBotName) || delegation.passToOwner

  const submitMode = async (): Promise<void> => {
    const text = draft.trim()
    if (inputMode === 'ask_back') {
      if (!text) {
        return
      }
      await actions?.onAskBack?.(delegation, text)
    } else if (inputMode === 'complete') {
      if (!text && resultDocuments.files.length === 0) {
        return
      }
      const documents = resultDocuments.files.length ? await resultDocuments.publish() : []
      if (documents === null) {
        return
      }
      await actions?.onComplete?.(delegation, text, documents.map(delegationFileKey))
      resultDocuments.clear()
    } else if (inputMode === 'decline') {
      await actions?.onDecline?.(delegation, text || undefined)
    }
    setDraft('')
    setInputMode(null)
  }

  const submitAnswer = async (): Promise<void> => {
    const text = answerDraft.trim()
    if (!text) {
      return
    }
    await actions?.onAnswer?.(delegation, text)
    setAnswerDraft('')
  }

  return (
    <div
      data-inline-delegation={delegation.id}
      data-delegation-state={delegation.state}
      className={cn('flex w-full flex-col gap-1.5 py-0.5', className)}
    >
      <NativeChatAgentMessageRow
        className="w-full"
        icon={<DelegationParticipantAvatar participant={sender} size="xs" />}
        kind={kindWord}
        lead={lead}
        spokenNames={sender.name}
        names={(spoken) => (
          <span className="inline-flex min-w-0 items-center gap-1">
            <span aria-hidden={!spoken || undefined} className="truncate">
              {sender.name}
            </span>
            {sender.kind === 'bot' && sender.ownerName ? (
              <span
                aria-hidden={!spoken || undefined}
                className="shrink-0 font-normal text-chat-foreground-faint"
              >
                {t('conversations.delegation.ownerPossessive', "{{owner}}'s", {
                  owner: sender.ownerName
                })}
              </span>
            ) : null}
          </span>
        )}
        preview={formatPlainTextPreview(delegation.subject) || delegation.subject}
        more={hasDetails}
        timestamp={Number.isFinite(timestamp) ? timestamp : null}
        disclosureKey={`delegation:${delegation.id}`}
        details={
          hasDetails ? (
            <div className="flex flex-col gap-1.5 text-sm text-chat-foreground">
              {delegation.details.trim() ? (
                <NativeChatAgentMessageBody content={delegation.details} />
              ) : null}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-chat-foreground-faint">
                <span className="inline-flex items-center gap-1">
                  <ArrowRight className="size-3" aria-hidden />
                  {t('conversations.delegation.targetLine', 'To {{name}}', {
                    name:
                      receiver.kind === 'bot' && receiver.ownerName
                        ? `${receiver.ownerName}'s ${receiver.name}`
                        : receiver.name
                  })}
                </span>
                {delegation.toKind === 'bot' && delegation.passToOwner ? (
                  <span>
                    {t(
                      'conversations.delegation.passAllowed',
                      'Can pass to owner if unable to finish'
                    )}
                  </span>
                ) : null}
                {passedFromBotName ? (
                  <span>
                    {t(
                      'conversations.delegation.passedAudit',
                      'Passed from {{bot}} to {{person}}',
                      {
                        bot: passedFromBotName,
                        person: receiver.name
                      }
                    )}
                  </span>
                ) : null}
              </div>
            </div>
          ) : null
        }
      />

      <div className="flex flex-col gap-1.5 pl-5">
        {passedFromBotName ? (
          <p
            data-delegation-passed-line=""
            className="text-xs leading-relaxed text-chat-foreground-faint"
          >
            {t('conversations.delegation.passedLine', '{{bot}} passed this to {{person}}', {
              bot: passedFromBotName,
              person: receiver.name
            })}
          </p>
        ) : null}

        {delegation.toKind === 'bot' ? (
          <BotReceiverSlot
            delegation={delegation}
            receiver={receiver}
            isSender={isSender}
            isTarget={isTarget}
            botStepLabel={botStepLabel}
            botStartedAt={botStartedAt}
            botWorkedSeconds={botWorkedSeconds}
            botPhase={botPhase}
            busy={busy}
            actions={actions}
          />
        ) : (
          <PersonReceiverSlot
            delegation={delegation}
            receiver={receiver}
            isSender={isSender}
            isTarget={isTarget}
            busy={busy || resultDocuments.busy}
            inputMode={inputMode}
            setInputMode={setInputMode}
            draft={draft}
            setDraft={setDraft}
            onSubmitMode={() => void submitMode()}
            resultFiles={
              inputMode === 'complete' && resultDocuments.available ? (
                <div className="flex flex-wrap items-center gap-1">
                  <AddChatDocumentButton documents={resultDocuments} />
                  <StagedChatDocuments documents={resultDocuments} />
                </div>
              ) : undefined
            }
            hasResultFiles={resultDocuments.files.length > 0}
            actions={actions}
          />
        )}

        {delegation.state === 'asked_back' && delegation.questionText ? (
          <div
            data-delegation-question=""
            className="flex flex-col gap-1.5 rounded-md bg-muted/35 px-3 py-2 text-sm"
          >
            <div className="flex items-start gap-1.5 text-chat-foreground">
              <MessageSquare
                className="mt-0.5 size-3.5 shrink-0 text-chat-foreground-faint"
                aria-hidden
              />
              <div className="min-w-0 flex-1">
                <NativeChatAgentMessageBody content={delegation.questionText} />
              </div>
            </div>
            {isSender && actions?.onAnswer ? (
              <form
                className="flex items-center gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault()
                  void submitAnswer()
                }}
              >
                <Input
                  value={answerDraft}
                  onChange={(e) => setAnswerDraft(e.target.value)}
                  placeholder={t(
                    'conversations.delegation.answerPlaceholder',
                    'Reply to continue…'
                  )}
                  disabled={busy}
                  className="h-7 flex-1"
                />
                <Button type="submit" size="xs" disabled={busy || !answerDraft.trim()}>
                  {t('conversations.delegation.replyButton', 'Reply')}
                </Button>
              </form>
            ) : (
              <p className="text-xs text-chat-foreground-faint">
                {t('conversations.delegation.waitingForSender', 'Waiting for {{name}} to reply', {
                  name: sender.name
                })}
              </p>
            )}
          </div>
        ) : null}

        {delegation.state === 'done' &&
        (delegation.resultText || delegation.resultAttachmentIds.length > 0) ? (
          <div
            data-delegation-result=""
            className="flex flex-col gap-1 text-sm leading-relaxed text-chat-foreground"
          >
            {delegation.resultText ? (
              <NativeChatAgentMessageBody content={delegation.resultText} />
            ) : null}
            {delegation.resultAttachmentIds.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {delegation.resultAttachmentIds.map((id) => {
                  const document = delegationFileAttachment(id)
                  return document ? (
                    <SharedFileAttachment
                      key={id}
                      layout="embedded"
                      tone="canvas"
                      spaceId={delegation.conversationId}
                      useStoredFilename
                      document={{
                        ...document,
                        name: t('collaboration.files.result', 'Result file')
                      }}
                    />
                  ) : (
                    <span key={id} className="text-settings-detail text-muted-foreground">
                      {t('collaboration.files.resultUnavailable', 'Attachment unavailable')}
                    </span>
                  )
                })}
              </div>
            ) : null}
          </div>
        ) : null}

        {delegation.state === 'declined' ? (
          <p className="text-xs text-chat-foreground-faint">
            {delegation.declineReason
              ? t('conversations.delegation.declinedWithReason', 'Declined · {{reason}}', {
                  reason: delegation.declineReason
                })
              : t('conversations.delegation.declined', 'Declined')}
          </p>
        ) : delegation.state === 'failed' ? (
          <p className="text-xs text-chat-foreground-faint">
            {delegation.declineReason
              ? t('conversations.delegation.failedWithReason', "Couldn't finish · {{reason}}", {
                  reason: delegationReasonWords(delegation.declineReason, t)
                })
              : t('conversations.delegation.failed', "Couldn't finish")}
          </p>
        ) : delegation.state === 'withdrawn' ? (
          <p className="text-xs text-chat-foreground-faint">
            {t('conversations.delegation.withdrawn', 'Withdrawn')}
          </p>
        ) : null}

        {isOpen &&
        isSender &&
        delegation.toKind === 'person' &&
        !isTarget &&
        actions?.onWithdraw ? (
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="ghost-muted"
              size="xs"
              disabled={busy}
              onClick={() => void actions.onWithdraw?.(delegation)}
            >
              {t('conversations.delegation.withdraw', 'Withdraw')}
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  )
}
