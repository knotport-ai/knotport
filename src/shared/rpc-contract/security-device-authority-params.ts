import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const SecurityDeviceAuthorityListParams = lazyZodSchema(() =>
  z.object({
    accountId: z.string().min(1).max(256).optional()
  })
)

export const SecurityDeviceAuthorityPinParams = lazyZodSchema(() =>
  z.object({
    accountId: z.string().min(1).max(256).optional(),
    deviceId: z.string().min(1).max(256),
    ed25519Pub: z.string().min(1).max(1024),
    label: z.string().min(1).max(128).optional(),
    pinnedByDeviceId: z.string().min(1).max(256).optional()
  })
)

export const SecurityDeviceAuthorityRevokeParams = lazyZodSchema(() =>
  z.object({
    accountId: z.string().min(1).max(256).optional(),
    deviceId: z.string().min(1).max(256)
  })
)
