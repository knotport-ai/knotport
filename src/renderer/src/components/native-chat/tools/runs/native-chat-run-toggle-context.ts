import { createContext } from 'react'

/** Told each time the reader opens or closes a run, by its row's message id; null where nothing asks. */
export const NativeChatRunToggleContext = createContext<
  ((messageId: string, open: boolean) => void) | null
>(null)
