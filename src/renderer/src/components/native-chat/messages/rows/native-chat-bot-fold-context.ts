import { createContext } from 'react'

/** What a bot's chat knows of a row beyond its message: whether it ends its worker's run, and so says
 *  how long the worker ran. Null in any other chat. */
export const NativeChatBotFoldContext = createContext<{
  /** In a strip, the updates that end their worker's run. */
  workerEndIds?: ReadonlySet<string>
  /** The row stands alone and ends its worker's run. */
  endsWorker?: true
} | null>(null)

export const ENDS_WORKER = { endsWorker: true } as const
