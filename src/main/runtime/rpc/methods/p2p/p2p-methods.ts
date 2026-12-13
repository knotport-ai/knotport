import {
  P2pGetSafetyFingerprintParams,
  P2pGetStatusParams,
  P2pListPrivateBotsParams,
  P2pListPrivateMessagesParams,
  P2pNotifySessionStateParams,
  P2pSendPrivateFileParams,
  P2pSendPrivateMessageParams,
  P2pSetPrivateBotPermissionParams,
  P2pVerifyPeerKeyParams
} from '../../../../../shared/rpc-contract/p2p-params'
import { getP2pPrivateService } from '../../../../p2p/p2p-runtime'
import { defineMethod } from '../../core'

export const P2P_METHODS = [
  defineMethod({
    name: 'p2p.getStatus',
    permission: 'workspace',
    share: 'not-shared',
    params: P2pGetStatusParams,
    handler: async (params) => {
      const service = getP2pPrivateService()
      return await service.getStatusLive(params.peerEndpointId)
    }
  }),
  defineMethod({
    name: 'p2p.getSafetyFingerprint',
    permission: 'workspace',
    share: 'not-shared',
    params: P2pGetSafetyFingerprintParams,
    handler: async (params) => {
      const service = getP2pPrivateService()
      return service.getSafetyFingerprint(params.peerEndpointId)
    }
  }),
  defineMethod({
    name: 'p2p.verifyPeerKey',
    permission: 'workspace',
    share: 'not-shared',
    params: P2pVerifyPeerKeyParams,
    handler: async (params) => {
      const service = getP2pPrivateService()
      const peer = service.verifyPeerKey(params.peerEndpointId, {
        acceptKeyChange: params.acceptKeyChange,
        newIdentityX25519Pub: params.newIdentityX25519Pub
      })
      return { peer }
    }
  }),
  defineMethod({
    name: 'p2p.sendPrivateMessage',
    permission: 'workspace',
    share: 'not-shared',
    params: P2pSendPrivateMessageParams,
    handler: async (params) => {
      const service = getP2pPrivateService()
      return await service.sendPrivateMessage({
        peerEndpointId: params.peerEndpointId,
        body: params.body,
        replyToMessageId: params.replyToMessageId,
        threadId: params.threadId,
        mentions: params.mentions
      })
    }
  }),
  defineMethod({
    name: 'p2p.listPrivateBots',
    permission: 'workspace',
    share: 'not-shared',
    params: P2pListPrivateBotsParams,
    handler: async (params) => {
      const service = getP2pPrivateService()
      return {
        bots: service.listPrivateBots(params.peerEndpointId)
      }
    }
  }),
  defineMethod({
    name: 'p2p.setPrivateBotPermission',
    permission: 'workspace',
    share: 'not-shared',
    params: P2pSetPrivateBotPermissionParams,
    handler: async (params) => {
      const service = getP2pPrivateService()
      return await service.setPrivateBotPermission({
        peerEndpointId: params.peerEndpointId,
        botId: params.botId,
        botName: params.botName,
        mentionableBy: params.mentionableBy,
        avatar: params.avatar
      })
    }
  }),
  defineMethod({
    name: 'p2p.listPrivateMessages',
    permission: 'workspace',
    share: 'not-shared',
    params: P2pListPrivateMessagesParams,
    handler: async (params) => {
      const service = getP2pPrivateService()
      return {
        messages: service.listPrivateMessages(params.peerEndpointId, params.limit)
      }
    }
  }),
  defineMethod({
    name: 'p2p.sendPrivateFile',
    permission: 'workspace',
    share: 'not-shared',
    params: P2pSendPrivateFileParams,
    handler: async (params) => {
      const service = getP2pPrivateService()
      const data = params.dataBase64
        ? new Uint8Array(Buffer.from(params.dataBase64, 'base64'))
        : undefined
      return await service.sendPrivateFile({
        peerEndpointId: params.peerEndpointId,
        fileName: params.fileName,
        mimeType: params.mimeType,
        data,
        declaredTotalBytes: params.declaredTotalBytes,
        chunkSize: params.chunkSize
      })
    }
  }),
  defineMethod({
    name: 'p2p.notifySessionOpen',
    permission: 'workspace',
    share: 'not-shared',
    params: P2pNotifySessionStateParams,
    handler: async (params) => {
      const service = getP2pPrivateService()
      return await service.notifySessionState({
        peerEndpointId: params.peerEndpointId,
        active: params.active
      })
    }
  })
]
