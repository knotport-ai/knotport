import { createContext, useContext } from 'react'
import type { ResendTarget } from './native-chat-resend-targets'
import type { NativeChatStructuredComposerTransport } from '../submit/native-chat-structured-composer-transport'
import type { AgentType } from '../../../../../../shared/agent-status/contracts/agent-status-types'

type ResendActions = {
  targetId?: string
  targets: ReadonlyMap<string, ResendTarget>
  start: (target: ResendTarget) => void
}

export type ResendSession = {
  scope: string
  target: ResendTarget
  available: boolean
  transport: NativeChatStructuredComposerTransport
  agent: AgentType
  close: () => void
}

export const NativeChatResendActions = createContext<ResendActions | null>(null)
export const NativeChatResendSession = createContext<ResendSession | null>(null)

export function useResendAction(id: string | null) {
  const actions = useContext(NativeChatResendActions)
  const target = id && actions?.targets.get(id)
  return actions && target
    ? { disabled: !!actions.targetId, start: () => actions.start(target) }
    : null
}
