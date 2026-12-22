// What an opened delegation asks the viewer, last in its activity: the card, question and reply rows a
// bot item shows while it needs its owner.
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { BotIdSchema } from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../shared/conversations/people'
import { BotItemActivityCard } from '../bots/items/BotItemActivityCard'
import { BotItemDecisionDetails } from '../bots/items/BotItemDecisionDetails'
import { BotItemNeedsYouTag } from '../bots/items/BotItemNeedsYouTag'
import { BotItemQuestionLines } from '../bots/items/BotItemQuestionLines'
import { BOT_ITEM_OPEN_QUESTION_BLOCK } from '../bots/items/BotItemQuickReplyRows'
import { saveBotItemLineDraft } from '../bots/items/bot-item-held-answers'
import type { BotItemQuickReplyActions } from '../bots/items/use-bot-item-question-steps'
import { useDiscussionControls } from '../people/delegations/use-discussion-controls'
import { useComposerBotMention } from './composer-bot-mention'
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
  ownBot,
  viewerAccountId,
  viewerName,
  busy: requestBusy,
  actions
}: {
  delegation: DelegationView
  kind: DelegationAskKind
  /** Who proposed or asked it. */
  asker: DelegationParticipantDisplay | null
  at: number
  /** The agreement's own words. */
  context: string
  /** The viewer's bot in the discussion, which takes what they would change. */
  ownBot: DelegationParticipantDisplay | null
  viewerAccountId: AccountId
  viewerName: string
  busy: boolean
  actions: InlineDelegationActions
}): React.JSX.Element {
  const t = useTranslate()
  const controls = useDiscussionControls(delegation, viewerName)
  const mentionBot = useComposerBotMention(delegation.conversationId)
  const [picked, setPicked] = useState<string | null>(null)
  const { id, questionText, discussion, version } = delegation
  const shape = useMemo(() => delegationAskShape(kind, questionText, t), [kind, questionText, t])
  const askId = `${id}:${discussion?.version ?? version}`
  const draftScope = `delegation-ask:${viewerAccountId}:${askId}`
  const busy = requestBusy || controls.busy
  const sending = busy && picked !== null
  const intent = delegationAskIntent(kind)

  /** Into the chat's own composer, addressed to the viewer's bot, for them to finish and send. */
  const tellOwnBot = (words?: string): boolean => {
    if (!ownBot || !mentionBot) {
      toast.error(
        t('conversations.item.ask.cannotWrite', "You can't write in this chat right now.")
      )
      return false
    }
    mentionBot({ botId: BotIdSchema.parse(ownBot.id), name: ownBot.name, words })
    return true
  }
  const clearDraft = (): void => saveBotItemLineDraft(draftScope, shape, 0, null)
  const write = (words?: string): void => {
    if (tellOwnBot(words)) {
      clearDraft()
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
    if (kind === 'request') {
      if (words === reply.accept) {
        run(() => actions.onAccept?.(delegation))
      } else if (words === reply.decline) {
        run(() => actions.onDecline?.(delegation))
      } else {
        run(() => actions.onAskBack?.(delegation, words))
      }
    } else if (kind === 'answer') {
      run(() => actions.onAnswer?.(delegation, words))
    } else if (kind === 'approval' && words === reply.approve) {
      run(controls.actions.onApprove)
    } else if (kind === 'restart' && words === reply.continue) {
      run(controls.actions.onContinue)
    } else if (words === (kind === 'approval' ? reply.decline : reply.end)) {
      run(controls.actions.onEnd)
    } else {
      write(kind === 'approval' && words === reply.requestChanges ? undefined : words)
    }
  }
  const replies: BotItemQuickReplyActions = {
    send,
    edit: write,
    type: write,
    restore: ({ words }) => tellOwnBot(words),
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
      {kind === 'answer' && !sending ? <AnswerField busy={busy} onSend={send} /> : null}
    </BotItemActivityCard>
  )
}

/** A question with no options: an item answers it in its comment box, which a delegation has not. */
function AnswerField({
  busy,
  onSend
}: {
  busy: boolean
  onSend: (words: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [words, setWords] = useState('')
  return (
    <form
      className={`mt-2 flex items-center gap-1 ${BOT_ITEM_OPEN_QUESTION_BLOCK}`}
      onSubmit={(event) => {
        event.preventDefault()
        if (words.trim()) {
          onSend(words.trim())
        }
      }}
    >
      <input
        value={words}
        disabled={busy}
        aria-label={t('bots.items.ask.yourAnswer', 'Your answer…')}
        placeholder={t('bots.items.ask.yourAnswer', 'Your answer…')}
        className="h-[34px] min-w-0 flex-1 bg-transparent px-2 text-[13px] text-foreground outline-none placeholder:text-muted-foreground"
        onChange={(event) => setWords(event.target.value)}
      />
      <Button type="submit" variant="ghost-muted" size="xs" disabled={busy || !words.trim()}>
        {t('conversations.delegation.replyButton', 'Reply')}
      </Button>
    </form>
  )
}
