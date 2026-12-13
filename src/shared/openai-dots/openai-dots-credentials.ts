import type { SecretAtRestProtection } from '../secure-storage/secret-at-rest-protection'

export type OpenAiDotsApiKeySource = 'bot' | 'shared' | 'env' | null

/** Non-secret credential status for OpenAI Dots; plaintext keys are never returned to clients. */
export type OpenAiDotsCredentialsStatus = {
  configured: boolean
  source: OpenAiDotsApiKeySource
  hasSharedKey: boolean
  hasBotKey: boolean
  envKeyConfigured: boolean
  /** Redacted preview (e.g. sk-…abcd) for display only; null when absent or unreadable. */
  maskedHint: string | null
  protection: SecretAtRestProtection | null
  unreadable?: 'sealed-elsewhere' | 'unreadable'
}

export type OpenAiDotsVerifyRequest = {
  botId?: string
  /** Optional unsaved API key to test before saving. Never logged or echoed back. */
  apiKey?: string
  apiBaseUrl?: string
  remoteAgentId?: string
  model?: string
}

export type OpenAiDotsVerifyResult =
  | {
      ok: true
      baseUrl: string
      statusCode: number
      verifiedAt: number
    }
  | {
      ok: false
      baseUrl: string
      statusCode?: number
      error: string
    }
