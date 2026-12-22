import type { NativeChatRestartResumeLive } from '../../../../../../shared/native-chat/transcript/folding/native-chat-restart-resume-fold'
import type { UsageLimitRetry } from '../../usage/use-usage-limit-retry'
import type { NativeChatUsageLimitCut } from '../../../../../../shared/native-chat/transcript/continuation/native-chat-usage-limit-cut'
import type { NativeChatUsageLimitAutoContinueState } from '../../usage/native-chat-usage-limit-auto-continue-setting'
import { createContext, useContext } from 'react'

/** Host stop details; only hosts known not to support continuation suppress Continue. */
export type NativeChatKnotportStopView = {
  hostLabel: string | null
  remoteHost: boolean
  /** The WSL distro a WSL host runs in, so failure rows can name where an agent is missing. */
  wslDistro?: string | null
  continueAvailable: boolean
  offeredTurnItemId: string | null
  continueNow: () => void
  /** What the chat and its host are doing, for the row of the latest restart. */
  restart?: NativeChatRestartResumeLive
  /** Asks again for a chat the host's resume run could not continue; null when it lists none. */
  retryRestart?: (() => void) | null
  /** The latest unresolved usage-limit cut in the journal, even while sending or temporarily blocked. */
  usageLimitRetry?: UsageLimitRetry | null
  usageLimitCut?: NativeChatUsageLimitCut | null
  usageLimitTurnItemId: string | null
  /** The latest root turn when nothing was sent since (`latestNativeChatTurnItemIdSinceSend`). */
  currentTurnItemId?: string | null
  usageLimitAutoContinue?: NativeChatUsageLimitAutoContinueState | null
  /** Settled: this host can't auto-continue by this machine's setting, so offer no control for it. */
  usageLimitAutoContinueUnavailable?: boolean
  /** When Continue past the usage limit applies; earlier than its reset after an account switch. */
  usageLimitContinueAt?: number
  /** The account the chat moved to, itself out of quota until `usageLimitContinueAt`. */
  usageLimitLimitedAccount?: string
  onUsageLimitHandOffStarted?: () => void
  usageLimitContinueDisabled?: boolean
  continueUsageLimit: (hadFocus?: boolean) => void
}

export const NativeChatKnotportStopContext = createContext<NativeChatKnotportStopView>({
  hostLabel: null,
  remoteHost: false,
  continueAvailable: false,
  offeredTurnItemId: null,
  continueNow: () => {},
  usageLimitTurnItemId: null,
  continueUsageLimit: () => {}
})

export function useNativeChatKnotportStopView(): NativeChatKnotportStopView {
  return useContext(NativeChatKnotportStopContext)
}
