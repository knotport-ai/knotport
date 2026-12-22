// What an opened delegation asks the viewer, last in its activity: the card, question and reply rows a
// bot item shows while it needs its owner.
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../shared/conversations/people'
import { BotItemActivityCard } from '../bots/items/BotItemActivityCard'
import { BotItemDecisionDetails } from '../bots/items/BotItemDecisionDetails'
import { BotItemNeedsYouTag } from '../bots/items/BotItemNeedsYouTag'
import { BotItemQuestionLines } from '../bots/items/BotItemQuestionLines'
import { saveBotItemLineDraft } from '../bots/items/bot-item-held-answers'
import type { BotItemCommentBoxHandle } from '../bots/items/use-bot-item-comment-box-handle'
import type { BotItemQuickReplyActions } from '../bots/items/use-bot-item-question-steps'
import { useDiscussionControls } from '../people/delegations/use-discussion-controls'
import {
  delegationAskIntent,
  delegationAskReplies,
  delegationAskShape,
  type DelegationAskKind
} from './delegation-item-ask'
import type { DelegationParticipantDisplay, InlineDelegationActions } from './InlineDelegationBlock'
import { DelegationParticipantAvatar } from './InlineDelegationSlots'

export function DelegationAskCard({
  delegation,
  kind,
  asker,
  at,
  context,
  viewerAccountId,
  viewerName,
  busy: requestBusy,
  actions,
  comment,
  onRequestChanges,
  say
}: {
  delegation: DelegationView
  kind: DelegationAskKind
  /** Who proposed or asked it. */
  asker: DelegationParticipantDisplay | null
  at: number
  /** The agreement's own words. */
  context: string
  viewerAccountId: AccountId
  viewerName: string
  busy: boolean
  actions: InlineDelegationActions
  /** The box below, for an answer to write rather than pick. */
  comment: React.RefObject<BotItemCommentBoxHandle | null>
  /** Starts a message to the viewer's own bot in the chat, which has the bots talk it over again. */
  onRequestChanges?: () => void
  /** Sends the viewer's own words as their answer; null where they can't write. */
  say: ((words: string) => void) | null
}): React.JSX.Element {
  const t = useTranslate()
  const controls = useDiscussionControls(delegation, viewerName)
  const [picked, setPicked] = useState<string | null>(null)
  const { id, questionText, discussion, version } = delegation
  const shape = useMemo(() => delegationAskShape(kind, questionText, t), [kind, questionText, t])
  const askId = `${id}:${discussion?.version ?? version}`
  const draftScope = `delegation-ask:${viewerAccountId}:${askId}`
  const busy = requestBusy || controls.busy
  const sending = busy && picked !== null
  const intent = delegationAskIntent(kind)

  const clearDraft = (): void => saveBotItemLineDraft(draftScope, shape, 0, null)
  const canWrite = (): boolean => {
    if (!say) {
      toast.error(
        t('conversations.item.ask.cannotWrite', "You can't write in this chat right now.")
      )
    }
    return say !== null
  }
  /** Into the box below, for the viewer to finish and send. */
  const write = (words?: string): void => {
    if (canWrite()) {
      clearDraft()
      comment.current?.answer(words)
    }
  }
  const send = (words: string): void => {
    if (busy) {
      return
    }
    const reply = delegationAskReplies(t)
    const run = (action: () => unknown): void => {
      setPicked(words)
      clearDraft()
      action()
    }
    if (kind === 'request' && words === reply.accept) {
      run(() => actions.onAccept?.(delegation))
    } else if (kind === 'request' && words === reply.decline) {
      run(() => actions.onDecline?.(delegation))
    } else if (kind === 'approval' && words === reply.approve) {
      run(controls.actions.onApprove)
    } else if (kind === 'approval' && words === reply.requestChanges) {
      if (canWrite()) {
        onRequestChanges?.()
      }
    } else if (kind === 'restart' && words === reply.continue) {
      run(controls.actions.onContinue)
    } else if (
      (kind === 'approval' && words === reply.decline) ||
      (kind === 'restart' && words === reply.end)
    ) {
      run(controls.actions.onEnd)
    } else if (canWrite()) {
      clearDraft()
      say?.(words)
    }
  }
  const replies: BotItemQuickReplyActions = {
    send,
    edit: write,
    type: write,
    restore: (answer) => comment.current?.restore(answer) ?? false,
    sent: sending ? new Map([[askId, [picked]]]) : undefined
  }

  return (
    <BotItemActivityCard
      data-delegation-ask={kind}
      role="listitem"
      tabIndex={-1}
      avatar={asker ? <DelegationParticipantAvatar participant={asker} size="item" /> : null}
      name={asker?.name ?? ''}
      at={at}
      tag={sending ? null : <BotItemNeedsYouTag intent={intent} />}
      tone={sending ? 'bot' : intent ? 'owner-action' : 'needs-you'}
    >
      {context ? (
        <BotItemDecisionDetails context={context} description={null} descriptionChanged={false} />
      ) : null}
      <BotItemQuestionLines
        shape={shape}
        askId={askId}
        heldScope={draftScope}
        waiting
        actions={replies}
      />
    </BotItemActivityCard>
  )
}
