import type {
  PrivateBotAvatarDescriptor,
  PrivateBotPermissionRecord,
  PrivateChatMessage,
  PrivateMessageMention,
  PrivateModePushEvent,
  PrivatePeerStatus,
  PrivateSafetyFingerprint,
  PrivateTransportMode
} from './private-mode-types'
import type { P2pApi } from '../../../../../preload/api/p2p/p2p-api'

export type PrivateModeRpcErrorCode =
  | 'KEY_CHANGED'
  | 'FILE_REQUIRES_DIRECT_TRANSPORT'
  | 'RUNTIME_UNAVAILABLE'
  | 'UNKNOWN'

export class PrivateModeRpcError extends Error {
  readonly code: PrivateModeRpcErrorCode

  constructor(code: PrivateModeRpcErrorCode, message: string) {
    super(message)
    this.name = 'PrivateModeRpcError'
    this.code = code
  }
}

export type PrivateModeClient = {
  getStatus: (peerEndpointId: string) => Promise<PrivatePeerStatus>
  listPrivateMessages: (peerEndpointId: string, limit?: number) => Promise<PrivateChatMessage[]>
  sendPrivateMessage: (params: {
    peerEndpointId: string
    body: string
    replyToMessageId?: string
    threadId?: string
    mentions?: PrivateMessageMention[]
  }) => Promise<{
    message: PrivateChatMessage
    activeTransport: PrivateTransportMode
    delivered: boolean
  }>
  listPrivateBots?: (peerEndpointId: string) => Promise<PrivateBotPermissionRecord[]>
  setPrivateBotPermission?: (params: {
    peerEndpointId: string
    botId: string
    botName: string
    mentionableBy: 'owner' | 'members'
    avatar?: PrivateBotAvatarDescriptor
  }) => Promise<{
    bot: PrivateBotPermissionRecord
    delivered: boolean
    activeTransport: PrivateTransportMode
  }>
  sendPrivateFile: (params: {
    peerEndpointId: string
    fileName: string
    mimeType: string
    dataBase64?: string
    declaredTotalBytes?: number
    chunkSize?: number
  }) => Promise<{
    transferId: string
    totalChunks: number
    fileSha256: string
    activeTransport: PrivateTransportMode
    delivered: boolean
  }>
  getSafetyFingerprint: (peerEndpointId: string) => Promise<PrivateSafetyFingerprint>
  verifyPeerKey: (params: {
    peerEndpointId: string
    acceptKeyChange?: boolean
    newIdentityX25519Pub?: string
  }) => Promise<{
    peer: { trustState: PrivatePeerStatus['trustState']; verifiedAt: string | null }
  }>
  notifySessionOpen?: (params: { peerEndpointId: string; active?: boolean }) => Promise<{
    envelopeId: string
    delivered: boolean
    activeTransport: PrivateTransportMode
  }>
  onEvent?: (listener: (event: PrivateModePushEvent) => void) => () => void
  listReceivedFiles?: P2pApi['listReceivedFiles']
  saveReceivedFile?: P2pApi['saveReceivedFile']
}

function classifyRpcErrorMessage(message: string): PrivateModeRpcErrorCode {
  if (
    message.includes('KEY_CHANGED') ||
    message.includes('Security key changed') ||
    message.includes('safety fingerprint')
  ) {
    return 'KEY_CHANGED'
  }
  if (
    message.includes('FILE_REQUIRES_DIRECT_TRANSPORT') ||
    message.includes('stateless relay cap') ||
    message.includes('direct peer-to-peer connection')
  ) {
    return 'FILE_REQUIRES_DIRECT_TRANSPORT'
  }
  return 'UNKNOWN'
}

async function callP2pRpc<TResult>(
  method: string,
  params: Record<string, unknown>
): Promise<TResult> {
  const runtimeCall = typeof window !== 'undefined' ? window.api?.runtime?.call : undefined
  if (typeof runtimeCall !== 'function') {
    throw new PrivateModeRpcError('RUNTIME_UNAVAILABLE', 'Knotport runtime is unavailable.')
  }
  const response = await runtimeCall({ method, params })
  if (!response.ok) {
    const rawMessage =
      typeof response.error?.message === 'string'
        ? response.error.message
        : `Private mode RPC ${method} failed`
    throw new PrivateModeRpcError(classifyRpcErrorMessage(rawMessage), rawMessage)
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: runtime RPC responses are validated by server-side method handlers for each p2p.* contract.
  return response.result as TResult
}

export const defaultPrivateModeClient: PrivateModeClient = {
  getStatus: (peerEndpointId) => callP2pRpc<PrivatePeerStatus>('p2p.getStatus', { peerEndpointId }),

  listReceivedFiles: async (peerEndpointId) =>
    (await window.api?.p2p?.listReceivedFiles(peerEndpointId)) ?? [],

  saveReceivedFile: (peerEndpointId, transferId) => {
    const p2p = window.api?.p2p
    if (!p2p) {
      return Promise.reject(
        new PrivateModeRpcError('RUNTIME_UNAVAILABLE', 'Private file is unavailable.')
      )
    }
    return p2p.saveReceivedFile(peerEndpointId, transferId)
  },

  listPrivateMessages: async (peerEndpointId, limit = 100) => {
    const res = await callP2pRpc<{ messages: PrivateChatMessage[] }>('p2p.listPrivateMessages', {
      peerEndpointId,
      limit
    })
    return Array.isArray(res?.messages) ? res.messages : []
  },

  sendPrivateMessage: (params) =>
    callP2pRpc<{
      message: PrivateChatMessage
      activeTransport: PrivateTransportMode
      delivered: boolean
    }>('p2p.sendPrivateMessage', params),

  listPrivateBots: async (peerEndpointId) => {
    const res = await callP2pRpc<{ bots: PrivateBotPermissionRecord[] }>('p2p.listPrivateBots', {
      peerEndpointId
    })
    return Array.isArray(res?.bots) ? res.bots : []
  },

  setPrivateBotPermission: (params) =>
    callP2pRpc<{
      bot: PrivateBotPermissionRecord
      delivered: boolean
      activeTransport: PrivateTransportMode
    }>('p2p.setPrivateBotPermission', params),

  sendPrivateFile: (params) =>
    callP2pRpc<{
      transferId: string
      totalChunks: number
      fileSha256: string
      activeTransport: PrivateTransportMode
      delivered: boolean
    }>('p2p.sendPrivateFile', params),

  getSafetyFingerprint: (peerEndpointId) =>
    callP2pRpc<PrivateSafetyFingerprint>('p2p.getSafetyFingerprint', { peerEndpointId }),

  verifyPeerKey: (params) =>
    callP2pRpc<{
      peer: { trustState: PrivatePeerStatus['trustState']; verifiedAt: string | null }
    }>('p2p.verifyPeerKey', params),

  notifySessionOpen: (params) =>
    callP2pRpc<{
      envelopeId: string
      delivered: boolean
      activeTransport: PrivateTransportMode
    }>('p2p.notifySessionOpen', {
      peerEndpointId: params.peerEndpointId,
      active: params.active ?? true
    }),

  onEvent: (listener) => {
    const subscribe = typeof window !== 'undefined' ? window.api?.p2p?.onP2pEvent : undefined
    if (typeof subscribe !== 'function') {
      return () => {}
    }
    return subscribe((event) => {
      listener(event)
    })
  }
}
