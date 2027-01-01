import { useCallback, useContext, useLayoutEffect } from 'react'
import {
  NativeChatDisclosureContext,
  useNativeChatDisclosure,
  type NativeChatDisclosure
} from './native-chat-disclosure-store'

/** The open state of a row that took in others, kept by its own key. It is open while any of them was
 *  left open; the reader's next click on it speaks for them all. */
export function useNativeChatMergedDisclosure(
  key: string,
  mergedKeys: readonly string[]
): NativeChatDisclosure {
  const store = useContext(NativeChatDisclosureContext)
  const own = useNativeChatDisclosure(key, false)
  const write = store?.write
  const setOwn = own.setOpen
  const setOpen = useCallback(
    (next: boolean) => {
      for (const merged of mergedKeys) {
        write?.(merged, false)
      }
      setOwn(next)
    },
    [mergedKeys, setOwn, write]
  )
  const mergedOpen = mergedKeys.some((merged) => store?.read(merged) === true)
  // Its own from here on, so it stays open where nothing recalls what it took in.
  useLayoutEffect(() => {
    if (mergedOpen) {
      setOpen(true)
    }
  }, [mergedOpen, setOpen])
  return { open: own.open || mergedOpen, setOpen }
}
