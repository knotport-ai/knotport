import { z } from 'zod'
import { isValidP2pEndpointId, type P2pEndpointId } from '../p2p/p2p-endpoint'
import { P2pBotAvatarDescriptorSchema, P2pMessageMentionSchema } from '../p2p/p2p-wire'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

const endpointIdSchema = () =>
  z.string().refine((value): value is P2pEndpointId => isValidP2pEndpointId(value), {
    message: 'Invalid canonical P2P endpoint ID (expected person|bot|agent:<id>:<device_id>)'
  })

export const P2pGetStatusParams = lazyZodSchema(() =>
  z.object({
    peerEndpointId: endpointIdSchema().optional()
  })
)

export const P2pGetSafetyFingerprintParams = lazyZodSchema(() =>
  z.object({
    peerEndpointId: endpointIdSchema()
  })
)

export const P2pVerifyPeerKeyParams = lazyZodSchema(() =>
  z.object({
    peerEndpointId: endpointIdSchema(),
    acceptKeyChange: z.boolean().optional(),
    newIdentityX25519Pub: z.string().min(1).max(128).optional()
  })
)

export const P2pSendPrivateMessageParams = lazyZodSchema(() =>
  z.object({
    peerEndpointId: endpointIdSchema(),
    body: z
      .string()
      .min(1)
      .max(3 * 1024 * 1024),
    replyToMessageId: z.string().min(1).max(128).optional(),
    threadId: z.string().min(1).max(128).optional(),
    mentions: z.array(P2pMessageMentionSchema).max(32).optional()
  })
)

export const P2pListPrivateBotsParams = lazyZodSchema(() =>
  z.object({
    peerEndpointId: endpointIdSchema()
  })
)

export const P2pSetPrivateBotPermissionParams = lazyZodSchema(() =>
  z.object({
    peerEndpointId: endpointIdSchema(),
    botId: z.string().min(1).max(128),
    botName: z.string().min(1).max(128),
    mentionableBy: z.enum(['owner', 'members']),
    avatar: P2pBotAvatarDescriptorSchema.optional()
  })
)

export const P2pListPrivateMessagesParams = lazyZodSchema(() =>
  z.object({
    peerEndpointId: endpointIdSchema(),
    limit: z.number().int().min(1).max(500).optional()
  })
)

export const P2pSendPrivateFileParams = lazyZodSchema(() =>
  z.object({
    peerEndpointId: endpointIdSchema(),
    fileName: z.string().min(1).max(512),
    mimeType: z.string().min(1).max(256),
    dataBase64: z.string().optional(),
    declaredTotalBytes: z.number().int().nonnegative().optional(),
    chunkSize: z
      .number()
      .int()
      .positive()
      .max(4 * 1024 * 1024)
      .optional()
  })
)

export const P2pNotifySessionStateParams = lazyZodSchema(() =>
  z.object({
    peerEndpointId: endpointIdSchema(),
    active: z.boolean().default(true)
  })
)
