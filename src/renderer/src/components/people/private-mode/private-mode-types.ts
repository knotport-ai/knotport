// Browser-safe types and helpers for 1:1 Private Mode UI (mirrors PR 3 p2p.* RPC contracts).

export type PrivateTransportMode =
  | 'direct_lan'
  | 'direct_wan'
  | 'stateless_relay'
  | 'offline_queued'

export type PrivateTrustState = 'UNPINNED' | 'TOFU_PINNED' | 'VERIFIED' | 'KEY_CHANGED'

export type PrivatePeerStatus = {
  localEndpointId: string
  peerEndpointId?: string
  activeTransport: PrivateTransportMode
  trustState: PrivateTrustState
  pendingOutboxCount: number
  peerPrivateActive?: boolean
}

export type PrivateMessageMention = {
  kind: 'bot' | 'person'
  botId?: string
  accountId?: string
  label?: string
}

export type PrivateBotAvatarDescriptor = {
  source: 'generated' | 'uploaded'
  seed?: string
  uploadedAsset?: string
}

export type PrivateBotMessageMeta = {
  botId: string
  botName: string
  ownerEndpointId: string
  avatar?: PrivateBotAvatarDescriptor
  runId?: string
  answersMessageId?: string
  isError?: boolean
}

export type PrivateBotRunStatus = {
  runId: string
  botId: string
  botName: string
  ownerEndpointId: string
  avatar?: PrivateBotAvatarDescriptor
  state: 'queued' | 'working' | 'completed' | 'failed'
  stepLabel: string | null
  threadId?: string | null
  triggerMessageId?: string | null
  startedAt: number
  updatedAt: string
}

export type PrivateBotPermissionRecord = {
  peerEndpointId: string
  botId: string
  ownerEndpointId: string
  botName: string
  mentionableBy: 'owner' | 'members'
  avatar?: PrivateBotAvatarDescriptor | null
  updatedAt: string
}

export type PrivateModePushEvent =
  | {
      kind: 'session_state'
      peerEndpointId: string
      peerActive: boolean
      activeTransport: PrivateTransportMode
      updatedAt: string
    }
  | {
      kind: 'message_received'
      peerEndpointId: string
      message: PrivateChatMessage
      activeTransport: PrivateTransportMode
    }
  | {
      kind: 'file_received'
      peerEndpointId: string
      transferId: string
      fileName: string
      mimeType: string
      totalBytes: number
      fileSha256: string
      activeTransport: PrivateTransportMode
      createdAt: string
    }
  | {
      kind: 'peer_status'
      peerEndpointId: string
      activeTransport: PrivateTransportMode
      online: boolean
      pendingOutboxCount?: number
      flushedCount?: number
    }
  | {
      kind: 'bot_run_status'
      peerEndpointId: string
      run: PrivateBotRunStatus
    }
  | {
      kind: 'bot_permission'
      peerEndpointId: string
      bot: PrivateBotPermissionRecord
    }

export type PrivateSafetyFingerprint = {
  localEndpointId: string
  peerEndpointId: string
  safetyNumber: string
  hexFingerprint: string
  peerFingerprint: string
  trustState: PrivateTrustState
  verifiedAt: string | null
}

export type PrivateChatMessage = {
  messageId: string
  peerEndpointId: string
  direction: 'outgoing' | 'incoming'
  senderEndpointId: string
  recipientEndpointId: string
  body: string
  replyToMessageId: string | null
  threadId?: string | null
  senderKind?: 'person' | 'bot'
  mentions?: PrivateMessageMention[]
  botMeta?: PrivateBotMessageMeta | null
  envelopeId: string
  deliveryState: 'queued_offline' | 'sent' | 'received'
  transport: PrivateTransportMode
  createdAt: string
}

export type PrivateFileTransferStatus = 'sending' | 'sent' | 'received' | 'queued_offline' | 'error'

export type PrivateFileAttachmentItem = {
  transferId: string
  fileName: string
  mimeType: string
  totalBytes: number
  fileSha256: string | null
  status: PrivateFileTransferStatus
  transport: PrivateTransportMode
  progressPercent: number
  errorCode?: 'FILE_REQUIRES_DIRECT_TRANSPORT' | 'KEY_CHANGED' | 'SEND_FAILED'
  errorMessage?: string
  previewDataUrl?: string
  createdAt: string
}

/** Strict 100 MiB cap for stateless relay file passthrough; larger files require direct transport. */
export const MAX_RELAY_FILE_BYTES = 100 * 1024 * 1024

export function formatPersonPeerEndpointId(personId: string, deviceId = 'primary'): string {
  const safeEntity = personId.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 128) || 'peer'
  const safeDevice = deviceId.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 128) || 'primary'
  return `person:${safeEntity}:${safeDevice}`
}

export function extractBoundDeviceLabel(peerEndpointId: string): string {
  const parts = peerEndpointId.split(':')
  if (parts.length >= 3 && parts[2]) {
    return parts[2]
  }
  const atIdx = peerEndpointId.lastIndexOf('@')
  if (atIdx > 0 && atIdx < peerEndpointId.length - 1) {
    return peerEndpointId.slice(atIdx + 1)
  }
  return 'primary'
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '0 B'
  }
  if (bytes < 1024) {
    return `${bytes} B`
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KiB`
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GiB`
}

export function splitSafetyNumberGroups(safetyNumber: string): string[] {
  return safetyNumber
    .trim()
    .split(/\s+/)
    .filter((group) => group.length > 0)
}
