import type { NativeChatSendFollowUp } from '../../../../../../src/shared/native-chat/input/composer/native-chat-follow-up-behavior'
import type { MobileNativeChatSteerHead } from '../menus/use-mobile-native-chat-composer-tray'
import type { MobileNativeChatSendIntent } from './mobile-native-chat-send'

/** What a hardware keyboard's submit chords do in the composer, as on the desktop. */
export function mobileNativeChatComposerKeyboard({
  pickFirst,
  editing,
  hasDraft,
  followUp,
  steerHead,
  send
}: {
  /** Takes an open menu's first row; null while no menu is open. */
  pickFirst: (() => void) | null
  /** The field holds a sent or queued message being edited. */
  editing: boolean
  hasDraft: boolean
  followUp: NativeChatSendFollowUp | null
  /** Absent where a chord sends no queued card (a host goal). */
  steerHead: MobileNativeChatSteerHead | undefined
  send: (intent: MobileNativeChatSendIntent | undefined) => void
}): { onKeyboardSubmit: () => void; onKeyboardSteerHead: () => void } {
  return {
    onKeyboardSubmit: () => {
      if (pickFirst) {
        pickFirst()
      } else if (editing || hasDraft) {
        send(editing ? undefined : { alternate: true })
      } else {
        // Nothing of its own to send, so the head card goes; the queue decides whether it may.
        steerHead?.run(followUp?.action === 'queue' && followUp.offersChoice)
      }
    },
    // Whatever the draft, the menu or the follow-up setting; the queue decides whether it may.
    onKeyboardSteerHead: () => {
      if (!editing) {
        steerHead?.run(true)
      }
    }
  }
}
