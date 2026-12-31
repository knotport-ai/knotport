import { createContext } from 'react'

/** Told each time the reader opens or closes a run or a thought, by its message id, so its turn stays open
 *  as it ends. A thought can be its run's first row, so it is remembered by a key of its own. */
export type NativeChatRunToggled = (messageId: string, open: boolean, key?: string) => void

/** Null where nothing asks. */
export const NativeChatRunToggleContext = createContext<NativeChatRunToggled | null>(null)
