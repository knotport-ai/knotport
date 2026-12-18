import type { Bot } from '../../../../shared/bot-types'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import type {
  ListeningContext,
  ListeningTip,
  ListeningStage,
  ListeningWidget
} from '../../../../shared/speech/listening'

export type ListeningSession = {
  id: string
  bot: Bot
  bundle: string
  mic: boolean
  generation: number
  ai: string | null
  provisional?: boolean
  source: string
}
export type ActiveListening = ListeningSession & {
  contextSince: number
  userMessages: ListeningContext['userMessages']
  floating?: boolean
  phase: 'starting' | 'waiting' | 'live' | 'paused'
  settings?: 'screen' | 'microphone'
  run: string
  status?: string
  preview?: string
  replyPreview?: string
  stage?: ListeningStage
  evaluationControl?: 'retry' | 'cancel'
  startup?: ListeningWidget['startup']
  elapsedMs: number
  startedAt?: number
}
export type ListeningRow = {
  intentId?: string
  version?: number
  follows?: string
  amendment?: boolean
  completedItem?: string
  message: NativeChatMessage
  tip: ListeningTip
  text: string
  saved?: boolean
  dismissed?: boolean
  reviewDraft?: { scope?: string; targetId?: string }
  answer?: {
    scope: string
    drafted: boolean
    delegation?: 'pending' | { bot: Bot; sessionId: string; uid: string }
  }
}
export type ListeningPosition = { x: number; y: number }

export type Thread = {
  position?: ListeningPosition
  stoppedElapsedMs?: number
  stoppedStage?: ListeningStage
  failure?: string
  settings?: 'screen' | 'microphone'
  pendingDraft?: string
  withdrawn?: string[]
  session: ListeningSession
  rows: ListeningRow[]
  timeline: { id: string; timestamp: number }[]
  recentTipIds: string[]
  unread: number
}

export function listeningElapsed(
  { startedAt, elapsedMs }: Pick<ActiveListening, 'startedAt' | 'elapsedMs'>,
  now = Date.now()
): number {
  return elapsedMs + (startedAt === undefined ? 0 : Math.max(0, now - startedAt))
}
