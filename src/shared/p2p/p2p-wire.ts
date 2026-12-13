import { z } from 'zod'
import {
  ScopedWorkspaceRequestPayload,
  ScopedWorkspaceResultPayload
} from '../conversations/collaboration-workspace-wire'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { isValidP2pEndpointId, type P2pEndpointId } from './p2p-endpoint'

export const P2P_PROTOCOL_VERSION = 1 as const

/** Strict 100 MiB cap for stateless relay file passthrough; larger files require direct transport. */
export const MAX_RELAY_FILE_BYTES = 100 * 1024 * 1024

export const DEFAULT_FILE_CHUNK_BYTES = 64 * 1024

const endpointIdField = () =>
  z.string().refine((value): value is P2pEndpointId => isValidP2pEndpointId(value), {
    message: 'Invalid canonical P2P endpoint ID'
  })

export const P2pMessageMentionSchema = lazyZodSchema(() =>
  z.object({
    kind: z.enum(['bot', 'person']),
    botId: z.string().min(1).max(128).optional(),
    accountId: z.string().min(1).max(128).optional(),
    label: z.string().min(1).max(128).optional()
  })
)

export const P2pBotAvatarDescriptorSchema = lazyZodSchema(() =>
  z.object({
    source: z.enum(['generated', 'uploaded']),
    seed: z.string().max(128).optional(),
    uploadedAsset: z
      .string()
      .max(256 * 1024)
      .optional()
  })
)

export const P2pBotMessageMetaSchema = lazyZodSchema(() =>
  z.object({
    botId: z.string().min(1).max(128),
    botName: z.string().min(1).max(128),
    ownerEndpointId: endpointIdField(),
    avatar: P2pBotAvatarDescriptorSchema.optional(),
    runId: z.string().min(1).max(128).optional(),
    answersMessageId: z.string().min(1).max(128).optional(),
    isError: z.boolean().optional()
  })
)

export const P2pChatMessagePayloadSchema = lazyZodSchema(() =>
  z.object({
    type: z.literal('p2p.chat.message'),
    messageId: z.string().min(1).max(128),
    body: z.string().max(3 * 1024 * 1024),
    replyToMessageId: z.string().min(1).max(128).optional(),
    threadId: z.string().min(1).max(128).optional(),
    senderKind: z.enum(['person', 'bot']).optional(),
    mentions: z.array(P2pMessageMentionSchema).max(32).optional(),
    botMeta: P2pBotMessageMetaSchema.optional(),
    createdAt: z.string().min(1).max(64)
  })
)

export const P2pBotStatusPayloadSchema = lazyZodSchema(() =>
  z.object({
    type: z.literal('p2p.bot.status'),
    runId: z.string().min(1).max(128),
    botId: z.string().min(1).max(128),
    botName: z.string().min(1).max(128),
    ownerEndpointId: endpointIdField(),
    avatar: P2pBotAvatarDescriptorSchema.optional(),
    state: z.enum(['queued', 'working', 'completed', 'failed']),
    stepLabel: z.string().max(64).optional(),
    threadId: z.string().min(1).max(128).optional(),
    triggerMessageId: z.string().min(1).max(128).optional(),
    startedAt: z.number().int().nonnegative(),
    updatedAt: z.string().min(1).max(64)
  })
)

export const P2pBotPermissionPayloadSchema = lazyZodSchema(() =>
  z.object({
    type: z.literal('p2p.bot.permission'),
    botId: z.string().min(1).max(128),
    botName: z.string().min(1).max(128),
    ownerEndpointId: endpointIdField(),
    mentionableBy: z.enum(['owner', 'members']),
    avatar: P2pBotAvatarDescriptorSchema.optional(),
    updatedAt: z.string().min(1).max(64)
  })
)

export const P2pFileManifestPayloadSchema = lazyZodSchema(() =>
  z.object({
    type: z.literal('p2p.file.manifest'),
    transferId: z.string().min(1).max(128),
    fileName: z.string().min(1).max(512),
    mimeType: z.string().min(1).max(256),
    totalBytes: z.number().int().nonnegative(),
    chunkSize: z.number().int().positive(),
    totalChunks: z.number().int().nonnegative(),
    fileSha256: z.string().regex(/^[0-9a-f]{64}$/i),
    chunkHashes: z.array(z.string().regex(/^[0-9a-f]{64}$/i)),
    createdAt: z.string().min(1).max(64)
  })
)

export const P2pFileChunkPayloadSchema = lazyZodSchema(() =>
  z.object({
    type: z.literal('p2p.file.chunk'),
    transferId: z.string().min(1).max(128),
    chunkIndex: z.number().int().nonnegative(),
    chunkSha256: z.string().regex(/^[0-9a-f]{64}$/i),
    dataBase64: z.string()
  })
)

export const P2pFileAckPayloadSchema = lazyZodSchema(() =>
  z.object({
    type: z.literal('p2p.file.ack'),
    transferId: z.string().min(1).max(128),
    status: z.enum(['accepted', 'chunk_ok', 'completed', 'rejected']),
    chunkIndex: z.number().int().nonnegative().optional(),
    reason: z.string().max(512).optional()
  })
)

export const P2pDelegationRequestPayloadSchema = lazyZodSchema(() =>
  z.object({
    type: z.literal('p2p.delegation.request'),
    delegationId: z.string().min(1).max(128),
    subject: z.string().min(1).max(512),
    details: z.string().max(256 * 1024),
    requestedBy: endpointIdField(),
    createdAt: z.string().min(1).max(64)
  })
)

export const P2pDelegationResultPayloadSchema = lazyZodSchema(() =>
  z.object({
    type: z.literal('p2p.delegation.result'),
    delegationId: z.string().min(1).max(128),
    status: z.enum(['accepted', 'done', 'declined', 'failed']),
    resultText: z
      .string()
      .max(256 * 1024)
      .optional(),
    error: z.string().max(2048).optional(),
    updatedAt: z.string().min(1).max(64)
  })
)

export const P2pUcpNegotiationPayloadSchema = lazyZodSchema(() =>
  z.object({
    type: z.literal('p2p.ucp.negotiation'),
    negotiationId: z.string().min(1).max(128),
    stage: z.enum(['inquiry', 'offer', 'counter', 'accept', 'reject']),
    termsJson: z.string().max(256 * 1024),
    termsHash: z.string().max(128).optional(),
    createdAt: z.string().min(1).max(64)
  })
)

export const P2pSessionInvitePayloadSchema = lazyZodSchema(() =>
  z.object({
    type: z.literal('p2p.session.invite'),
    updatedAt: z.string().min(1).max(64)
  })
)

export const P2pSessionStatePayloadSchema = lazyZodSchema(() =>
  z.object({
    type: z.literal('p2p.session.state'),
    active: z.boolean(),
    updatedAt: z.string().min(1).max(64)
  })
)

export const P2pInnerPayloadSchema = lazyZodSchema(() =>
  z.discriminatedUnion('type', [
    P2pChatMessagePayloadSchema,
    P2pBotStatusPayloadSchema,
    P2pBotPermissionPayloadSchema,
    P2pFileManifestPayloadSchema,
    P2pFileChunkPayloadSchema,
    P2pFileAckPayloadSchema,
    P2pDelegationRequestPayloadSchema,
    P2pDelegationResultPayloadSchema,
    P2pUcpNegotiationPayloadSchema,
    P2pSessionInvitePayloadSchema,
    P2pSessionStatePayloadSchema,
    ScopedWorkspaceRequestPayload,
    ScopedWorkspaceResultPayload
  ])
)

export type P2pMessageMention = z.infer<typeof P2pMessageMentionSchema>
export type P2pBotAvatarDescriptor = z.infer<typeof P2pBotAvatarDescriptorSchema>
export type P2pBotMessageMeta = z.infer<typeof P2pBotMessageMetaSchema>
export type P2pChatMessagePayload = z.infer<typeof P2pChatMessagePayloadSchema>
export type P2pBotStatusPayload = z.infer<typeof P2pBotStatusPayloadSchema>
export type P2pBotPermissionPayload = z.infer<typeof P2pBotPermissionPayloadSchema>
export type P2pFileManifestPayload = z.infer<typeof P2pFileManifestPayloadSchema>
export type P2pFileChunkPayload = z.infer<typeof P2pFileChunkPayloadSchema>
export type P2pFileAckPayload = z.infer<typeof P2pFileAckPayloadSchema>
export type P2pDelegationRequestPayload = z.infer<typeof P2pDelegationRequestPayloadSchema>
export type P2pDelegationResultPayload = z.infer<typeof P2pDelegationResultPayloadSchema>
export type P2pUcpNegotiationPayload = z.infer<typeof P2pUcpNegotiationPayloadSchema>
export type P2pSessionInvitePayload = z.infer<typeof P2pSessionInvitePayloadSchema>
export type P2pSessionStatePayload = z.infer<typeof P2pSessionStatePayloadSchema>
export type P2pInnerPayload = z.infer<typeof P2pInnerPayloadSchema>

export const P2pX3dhInitHeaderSchema = lazyZodSchema(() =>
  z.object({
    senderIdentityEd25519Pub: z.string().min(1),
    senderIdentityX25519Pub: z.string().min(1),
    ephemeralX25519Pub: z.string().min(1),
    signedPreKeyId: z.number().int().nonnegative(),
    oneTimePreKeyId: z.string().min(1).optional()
  })
)

export const P2pEncryptedEnvelopeSchema = lazyZodSchema(() =>
  z.object({
    v: z.literal(P2P_PROTOCOL_VERSION),
    envelopeId: z.string().min(1).max(128),
    senderEndpointId: endpointIdField(),
    recipientEndpointId: endpointIdField(),
    sentAt: z.string().min(1).max(64),
    x3dhInit: P2pX3dhInitHeaderSchema.optional(),
    ratchetHeader: z.object({
      dhPub: z.string().min(1),
      pn: z.number().int().nonnegative(),
      n: z.number().int().nonnegative()
    }),
    nonceBase64: z.string().min(1),
    ciphertextBase64: z.string().min(1)
  })
)

export type P2pX3dhInitHeader = z.infer<typeof P2pX3dhInitHeaderSchema>
export type P2pEncryptedEnvelope = z.infer<typeof P2pEncryptedEnvelopeSchema>

export type P2pActiveTransport = 'direct_lan' | 'direct_wan' | 'stateless_relay' | 'offline_queued'

export function encodeInnerPayload(payload: P2pInnerPayload): Uint8Array {
  const validated = P2pInnerPayloadSchema.parse(payload)
  return new Uint8Array(Buffer.from(JSON.stringify(validated), 'utf8'))
}

export function decodeInnerPayload(bytes: Uint8Array): P2pInnerPayload {
  const parsed: unknown = JSON.parse(Buffer.from(bytes).toString('utf8'))
  return P2pInnerPayloadSchema.parse(parsed)
}

export function buildEnvelopeAssociatedData(
  senderEndpointId: P2pEndpointId,
  recipientEndpointId: P2pEndpointId
): Uint8Array {
  return new Uint8Array(
    Buffer.from(
      `knotport-p2p-env/v${P2P_PROTOCOL_VERSION}:${senderEndpointId}->${recipientEndpointId}`,
      'utf8'
    )
  )
}
