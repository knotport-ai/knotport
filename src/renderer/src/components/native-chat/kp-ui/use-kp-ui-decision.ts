import { useContext } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import {
  kpUiPlainText,
  type KpUiMarkdownWords
} from '../../../../../shared/kp-ui/document/kp-ui-markdown'
import {
  normalizeKpUiAction,
  readKpUiProp,
  readKpUiText
} from '../../../../../shared/kp-ui/document/kp-ui-props'
import type { KpUiScope } from '../../../../../shared/kp-ui/expression/kp-ui-scope'
import {
  createKpUiSubmission,
  printKpUiSubmission
} from '../../../../../shared/kp-ui/kp-ui-submission'
import { NativeChatBotKickoffContext } from '../native-chat-bot-kickoff-view'
import { useNativeChatViewGuard } from '../pane/ownership/native-chat-view-memory'
import { NativeChatInSubagentSheet } from '../subagents/native-chat-subagent-sheet-context'
import type { KpUiDecision } from './kp-ui-block-context'
import type { KpUiMessage } from './kp-ui-message-context'

/** How many blocks of a chat tab remember the button that was pressed. */
const KEPT_DECISIONS = 64

/** A block takes one decision. It is sent as the reader's own message, once. */
export function useKpUiDecision(
  { messageId, readOnly }: Pick<KpUiMessage, 'messageId' | 'readOnly'>,
  blockId: string,
  settled: boolean
): {
  decision: KpUiDecision | null
  decide:
    | ((button: KpUiElementNode, key: string, scope: KpUiScope, words: KpUiMarkdownWords) => void)
    | null
} {
  const t = useTranslate()
  const chat = useContext(NativeChatBotKickoffContext)
  const inSheet = useContext(NativeChatInSubagentSheet)
  const [decision, setDecision, readDecision] = useNativeChatViewGuard<KpUiDecision | null>(
    messageId === undefined ? undefined : `kp-ui-decision:${messageId}:${blockId}`,
    null,
    KEPT_DECISIONS
  )
  const send = async (button: string, text: string): Promise<void> => {
    if (!chat || readDecision() !== null) {
      return
    }
    setDecision({ button, phase: 'sending' })
    try {
      if (await chat.send(text, 'continuation')) {
        setDecision({ button, phase: 'sent' })
        return
      }
      setDecision(null)
      toast.error(
        chat.sendBlockedReason() ??
          t('components.native-chat.offerCard.notSent', "Couldn't send that to the bot. Try again.")
      )
    } catch {
      // It may have arrived, so the block stays decided rather than offering to send it twice.
      setDecision({ button, phase: 'unconfirmed' })
      toast.error(
        t(
          'components.native-chat.offerCard.maybeSent',
          "Couldn't confirm the bot got this, but it may already have it."
        )
      )
    }
  }
  const decide = (
    button: KpUiElementNode,
    key: string,
    scope: KpUiScope,
    words: KpUiMarkdownWords
  ): void => {
    const action = normalizeKpUiAction(readKpUiText(button, 'action', scope) ?? '')
    if (action === null) {
      return
    }
    const submission = createKpUiSubmission({
      action,
      label: kpUiPlainText(button, scope, words) || action,
      block: blockId,
      send: readKpUiProp(button, 'send', scope)
    })
    if (submission) {
      void send(key, printKpUiSubmission(submission))
    } else {
      toast.error(
        t(
          'components.native-chat.visualBlock.tooMuchToSend',
          "That's too much to send at once. Shorten the text and try again."
        )
      )
    }
  }
  return { decision, decide: chat && !inSheet && !readOnly && settled ? decide : null }
}
