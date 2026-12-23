import { createContext } from 'react'

/** A line at the transcript's foot names the calls under way, so rows print a call only once it ends.
 *  False where rows are drawn without that line, such as a group's turn. */
export const NativeChatFootNamesCallsContext = createContext(false)
