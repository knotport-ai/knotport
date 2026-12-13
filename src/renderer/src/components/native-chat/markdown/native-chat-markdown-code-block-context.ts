import { createContext } from 'react'

export const NativeChatMarkdownCodeBlockContext = createContext<{
  rowKey?: string
  growing: boolean
  compact?: boolean
}>({ growing: false })
