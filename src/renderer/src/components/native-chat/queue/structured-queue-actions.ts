import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type { StructuredAgentSessionPendingSend } from '../session/structured/delivery/structured-agent-session-pending-sends'
import type { QueuedMessagesPendingAction } from './structured-queue-controller'

export const NO_SENDS: readonly StructuredAgentSessionPendingSend[] = []
export const CLEAR_DELETE_CONCURRENCY = 8
/** Held by Resume and Clear all, so each refuses the other; message ids never contain NUL. */
export const QUEUE_KEY = '\u0000queue'

export function alreadySentNotice(): void {
  toast.error(
    translate('components.native-chat.queuedMessages.alreadySent', 'This message was already sent.')
  )
}

export const NONE_IN_FLIGHT: ReadonlyMap<string, QueuedMessagesPendingAction> = new Map()
