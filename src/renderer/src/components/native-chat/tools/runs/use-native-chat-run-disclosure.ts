import { useCallback, useContext, useLayoutEffect } from 'react'
import { nativeChatReasoningDisclosureKey } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-reasoning-row'
import {
  NativeChatDisclosureContext,
  useNativeChatDisclosure,
  type NativeChatDisclosure
} from '../../messages/disclosure/native-chat-disclosure-store'
import { NativeChatRunToggleContext } from './native-chat-run-toggle-context'

const NO_THOUGHTS: readonly string[] = []

/** Set once the run has opened for the thought, so closing the run afterwards holds. */
const shownByRunKey = (thoughtId: string): string => `run-shows:${thoughtId}`

/** A run's open state. A thought the reader opened, in the foot or on a line of its own, can end up among
 *  a run's steps: the run opens for it, once, so it stays in view. */
export function useNativeChatRunDisclosure(
  key: string | undefined,
  initialOpen: boolean,
  thoughtIds: readonly string[] = NO_THOUGHTS
): NativeChatDisclosure {
  const store = useContext(NativeChatDisclosureContext)
  const onToggled = useContext(NativeChatRunToggleContext)
  const { open, setOpen } = useNativeChatDisclosure(key, initialOpen)
  const write = store?.write
  const joinedOpen = thoughtIds
    .filter(
      (id) =>
        store?.read(nativeChatReasoningDisclosureKey(id)) === true &&
        store.read(shownByRunKey(id)) !== true
    )
    .join('\n')
  useLayoutEffect(() => {
    if (joinedOpen) {
      for (const id of joinedOpen.split('\n')) {
        write?.(shownByRunKey(id), true)
      }
      setOpen(true)
    }
  }, [joinedOpen, setOpen, write])
  const toggle = useCallback(
    (next: boolean) => {
      setOpen(next)
      if (!next) {
        // Put away with the run, they no longer hold their turn open as it ends.
        thoughtIds.forEach((id) => onToggled?.(id, false, nativeChatReasoningDisclosureKey(id)))
      }
    },
    [onToggled, setOpen, thoughtIds]
  )
  return { open: open || joinedOpen !== '', setOpen: toggle }
}
