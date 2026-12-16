import type {
  ConnectorConversation,
  ConnectorDeliveryResult
} from '../../shared/connectors/connector-cloud-contract'
import type { ExternalConversationSeam } from '../external-conversations/external-conversation-seam'

/** The receipt of a delivery an earlier process received; one still running can fail, and is then unknown. */
export async function recordedDeliveryResult(
  seam: ExternalConversationSeam,
  conversation: ConnectorConversation,
  deliveryId: string
): Promise<ConnectorDeliveryResult> {
  return await seam.receipts.recorded(conversation, deliveryId).then(
    (recorded) => recorded ?? { outcome: 'unknown', reason: 'no_local_record' },
    (error: unknown) => ({
      outcome: 'unknown',
      reason: error instanceof Error && error.message ? error.message : 'failed'
    })
  )
}
