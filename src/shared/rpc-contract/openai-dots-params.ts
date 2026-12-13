import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

const OpenAiDotsBotId = lazyZodSchema(() =>
  z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{1,128}$/, 'Invalid bot id')
)

const OpenAiDotsBaseUrl = lazyZodSchema(() =>
  z
    .string()
    .url()
    .max(300)
    .refine((value) => value.startsWith('https://') || value.startsWith('http://'), {
      message: 'API base URL must use http or https'
    })
)

export const OpenAiDotsCredentialsStatusParams = lazyZodSchema(() =>
  z.object({
    botId: OpenAiDotsBotId.optional()
  })
)

export const OpenAiDotsSaveApiKeyParams = lazyZodSchema(() =>
  z.object({
    apiKey: z.string().trim().min(1).max(2048),
    botId: OpenAiDotsBotId.optional()
  })
)

export const OpenAiDotsClearApiKeyParams = lazyZodSchema(() =>
  z.object({
    botId: OpenAiDotsBotId.optional()
  })
)

export const OpenAiDotsVerifyParams = lazyZodSchema(() =>
  z.object({
    botId: OpenAiDotsBotId.optional(),
    apiKey: z.string().trim().min(1).max(2048).optional(),
    apiBaseUrl: OpenAiDotsBaseUrl.optional(),
    remoteAgentId: z.string().trim().min(1).max(200).optional(),
    model: z.string().trim().min(1).max(120).optional()
  })
)
