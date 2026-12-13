import type { P2pEndpointId } from './p2p-endpoint'
import type {
  P2pActiveTransport,
  P2pBotAvatarDescriptor,
  P2pBotMessageMeta,
  P2pMessageMention
} from './p2p-wire'

export const P2P_EVENT_CHANNEL = 'p2p:event'
export const P2P_LIST_RECEIVED_FILES_CHANNEL = 'p2p:listReceivedFiles'
export const P2P_SAVE_RECEIVED_FILE_CHANNEL = 'p2p:saveReceivedFile'

export type P2pPushMessageRecord = {
  messageId: string
  peerEndpointId: P2pEndpointId
  direction: 'outgoing' | 'incoming'
  senderEndpointId: P2pEndpointId
  recipientEndpointId: P2pEndpointId
  body: string
  replyToMessageId: string | null
  threadId?: string | null
  senderKind?: 'person' | 'bot'
  mentions?: P2pMessageMention[]
  botMeta?: P2pBotMessageMeta | null
  envelopeId: string
  deliveryState: 'queued_offline' | 'sent' | 'received'
  transport: P2pActiveTransport
  createdAt: string
}

export type P2pBotRunStatusPush = {
  runId: string
  botId: string
  botName: string
  ownerEndpointId: P2pEndpointId
  avatar?: P2pBotAvatarDescriptor
  state: 'queued' | 'working' | 'completed' | 'failed'
  stepLabel: string | null
  threadId?: string | null
  triggerMessageId?: string | null
  startedAt: number
  updatedAt: string
}

export type P2pBotPermissionPush = {
  peerEndpointId: P2pEndpointId
  botId: string
  ownerEndpointId: P2pEndpointId
  botName: string
  mentionableBy: 'owner' | 'members'
  avatar?: P2pBotAvatarDescriptor | null
  updatedAt: string
}

export type P2pReceivedFile = {
  kind: 'file_received'
  peerEndpointId: P2pEndpointId
  transferId: string
  fileName: string
  mimeType: string
  totalBytes: number
  fileSha256: string
  activeTransport: P2pActiveTransport
  createdAt: string
}

export type P2pPushEvent =
  | {
      kind: 'session_state'
      peerEndpointId: P2pEndpointId
      peerActive: boolean
      activeTransport: P2pActiveTransport
      updatedAt: string
    }
  | {
      kind: 'message_received'
      peerEndpointId: P2pEndpointId
      message: P2pPushMessageRecord
      activeTransport: P2pActiveTransport
    }
  | P2pReceivedFile
  | {
      kind: 'peer_status'
      peerEndpointId: P2pEndpointId
      activeTransport: P2pActiveTransport
      online: boolean
      pendingOutboxCount?: number
      flushedCount?: number
    }
  | {
      kind: 'bot_run_status'
      peerEndpointId: P2pEndpointId
      run: P2pBotRunStatusPush
    }
  | {
      kind: 'bot_permission'
      peerEndpointId: P2pEndpointId
      bot: P2pBotPermissionPush
    }
