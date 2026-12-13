import { createEncryptedApiKeyFileStore } from '../credentials/encrypted-api-key-file-store'
import {
  refuseCredentialSealedElsewhere,
  savedCredentialUnreadable
} from '../credentials/saved-credential-readability'
import type {
  OpenAiDotsApiKeySource,
  OpenAiDotsCredentialsStatus,
  OpenAiDotsVerifyRequest,
  OpenAiDotsVerifyResult
} from '../../shared/openai-dots/openai-dots-credentials'

export const OPENAI_DOTS_API_KEY_ENVELOPE_PREFIX = 'knotport-openai-dots-api-key:v1:'
export const DEFAULT_OPENAI_DOTS_API_BASE_URL = 'https://api.openai.com/v1'

const BOT_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/
const VERIFY_TIMEOUT_MS = 10_000

const sharedApiKeyStore = createEncryptedApiKeyFileStore({
  fileName: 'openai-dots-api-key.enc',
  envelopePrefix: OPENAI_DOTS_API_KEY_ENVELOPE_PREFIX,
  providerLabel: 'OpenAI Dots',
  logScope: 'openai-dots'
})

type KeyStore = ReturnType<typeof createEncryptedApiKeyFileStore>
const perBotKeyStores = new Map<string, KeyStore>()

function assertValidBotId(botId: string): string {
  const trimmed = botId.trim()
  if (!BOT_ID_PATTERN.test(trimmed)) {
    throw new Error('Invalid bot id for OpenAI Dots API key store')
  }
  return trimmed
}

function botApiKeyStore(botId: string): KeyStore {
  const normalized = assertValidBotId(botId)
  let store = perBotKeyStores.get(normalized)
  if (!store) {
    store = createEncryptedApiKeyFileStore({
      fileName: `openai-dots-bot-${normalized}-api-key.enc`,
      envelopePrefix: OPENAI_DOTS_API_KEY_ENVELOPE_PREFIX,
      providerLabel: 'OpenAI Dots',
      logScope: 'openai-dots'
    })
    perBotKeyStores.set(normalized, store)
  }
  return store
}

function storeForScope(botId?: string): KeyStore {
  return botId ? botApiKeyStore(botId) : sharedApiKeyStore
}

export function openAiDotsApiKeyEnvelopeFile(botId?: string) {
  return storeForScope(botId).envelopeFile()
}

export function maskOpenAiDotsApiKey(key: string): string {
  const trimmed = key.trim()
  if (trimmed.length < 10) {
    return '••••'
  }
  return `${trimmed.slice(0, 3)}…${trimmed.slice(-4)}`
}

export function readOpenAiDotsEnvApiKey(): string | null {
  const value = process.env.OPENAI_API_KEY?.trim()
  return value && !/[\r\n]/.test(value) ? value : null
}

export function hasOpenAiDotsEnvApiKey(): boolean {
  return Boolean(readOpenAiDotsEnvApiKey())
}

export async function hasSavedOpenAiDotsApiKey(botId?: string): Promise<boolean> {
  return storeForScope(botId).has()
}

/** True when a per-bot key, shared profile key, or host OPENAI_API_KEY is available. */
export async function hasOpenAiDotsApiKey(botId?: string): Promise<boolean> {
  if (botId && (await botApiKeyStore(botId).has())) {
    return true
  }
  return (await sharedApiKeyStore.has()) || hasOpenAiDotsEnvApiKey()
}

export async function assertOpenAiDotsApiKeyOpensHere(botId?: string): Promise<void> {
  if (
    (await savedCredentialUnreadable(openAiDotsApiKeyEnvelopeFile(botId))) === 'sealed-elsewhere'
  ) {
    refuseCredentialSealedElsewhere('OpenAI Dots API key')
  }
}

export async function setOpenAiDotsApiKey(key: string, botId?: string): Promise<void> {
  const trimmed = key.trim()
  if (!trimmed) {
    throw new Error('OpenAI API key is required')
  }
  if (/[\r\n]/.test(trimmed)) {
    throw new Error('OpenAI API key must be a single line')
  }
  await assertOpenAiDotsApiKeyOpensHere(botId)
  await storeForScope(botId).save(trimmed)
}

export async function clearOpenAiDotsApiKey(botId?: string): Promise<void> {
  await storeForScope(botId).clear()
}

/** Resolves the effective API key: per-bot override > shared profile key > OPENAI_API_KEY env var. */
export async function resolveOpenAiDotsApiKey(botId?: string): Promise<{
  apiKey: string | null
  source: OpenAiDotsApiKeySource
}> {
  if (botId) {
    const botKey = await botApiKeyStore(botId).read()
    if (botKey) {
      return { apiKey: botKey, source: 'bot' }
    }
  }
  const sharedKey = await sharedApiKeyStore.read()
  if (sharedKey) {
    return { apiKey: sharedKey, source: 'shared' }
  }
  const envKey = readOpenAiDotsEnvApiKey()
  return envKey ? { apiKey: envKey, source: 'env' } : { apiKey: null, source: null }
}

/** Returns non-secret credential status and masked hint; never returns a plaintext key. */
export async function getOpenAiDotsApiKeyStatus(
  botId?: string
): Promise<OpenAiDotsCredentialsStatus> {
  const hasBotKey = botId ? await botApiKeyStore(botId).has() : false
  const hasSharedKey = await sharedApiKeyStore.has()
  const envKey = readOpenAiDotsEnvApiKey()
  const envKeyConfigured = Boolean(envKey)

  const activeScope: 'bot' | 'shared' | 'env' | null = hasBotKey
    ? 'bot'
    : hasSharedKey
      ? 'shared'
      : envKeyConfigured
        ? 'env'
        : null

  if (activeScope === 'env') {
    return {
      configured: true,
      source: 'env',
      hasSharedKey,
      hasBotKey,
      envKeyConfigured: true,
      maskedHint: envKey ? maskOpenAiDotsApiKey(envKey) : null,
      protection: null
    }
  }

  if (activeScope === null) {
    return {
      configured: false,
      source: null,
      hasSharedKey: false,
      hasBotKey: false,
      envKeyConfigured: false,
      maskedHint: null,
      protection: null
    }
  }

  const activeStore = activeScope === 'bot' && botId ? botApiKeyStore(botId) : sharedApiKeyStore
  const protection = await activeStore.protection()
  const unreadable = await savedCredentialUnreadable(activeStore.envelopeFile())
  let maskedHint: string | null = null
  if (!unreadable) {
    try {
      const value = await activeStore.read()
      maskedHint = value ? maskOpenAiDotsApiKey(value) : null
    } catch {
      maskedHint = null
    }
  }

  return {
    configured: true,
    source: activeScope,
    hasSharedKey,
    hasBotKey,
    envKeyConfigured,
    maskedHint,
    protection,
    ...(unreadable ? { unreadable } : {})
  }
}

export function normalizeOpenAiDotsApiBaseUrl(raw?: string | null): string {
  const trimmed = raw?.trim()
  if (!trimmed) {
    return DEFAULT_OPENAI_DOTS_API_BASE_URL
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('Invalid OpenAI API base URL')
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('OpenAI API base URL must use http or https')
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`
}

function redactSecret(text: string, secret: string): string {
  if (!secret) {
    return text
  }
  return text.split(secret).join('[redacted]')
}

/** Verifies OpenAI API key and endpoint connectivity without echoing credentials. */
export async function verifyOpenAiDotsConnectivity(
  options: OpenAiDotsVerifyRequest & {
    fetchImpl?: typeof fetch
    signal?: AbortSignal
    timeoutMs?: number
  } = {}
): Promise<OpenAiDotsVerifyResult> {
  let baseUrl: string
  try {
    baseUrl = normalizeOpenAiDotsApiBaseUrl(options.apiBaseUrl)
  } catch (error) {
    return {
      ok: false,
      baseUrl: options.apiBaseUrl?.trim() || DEFAULT_OPENAI_DOTS_API_BASE_URL,
      error: error instanceof Error ? error.message : 'Invalid OpenAI API base URL'
    }
  }

  let apiKey: string | null = null
  const explicit = options.apiKey?.trim()
  if (explicit) {
    if (/[\r\n]/.test(explicit)) {
      return { ok: false, baseUrl, error: 'OpenAI API key must be a single line' }
    }
    apiKey = explicit
  } else {
    try {
      const resolved = await resolveOpenAiDotsApiKey(options.botId)
      apiKey = resolved.apiKey
    } catch (error) {
      return {
        ok: false,
        baseUrl,
        error: error instanceof Error ? error.message : 'Saved OpenAI API key could not be read'
      }
    }
  }

  if (!apiKey) {
    return { ok: false, baseUrl, error: 'No OpenAI API key is configured' }
  }

  const controller = new AbortController()
  const onOuterAbort = () => controller.abort(options.signal?.reason)
  options.signal?.addEventListener('abort', onOuterAbort, { once: true })
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? VERIFY_TIMEOUT_MS)
  timeout.unref?.()

  const targetModel = !options.remoteAgentId && options.model?.trim() ? options.model.trim() : null
  const probeUrl = targetModel
    ? `${baseUrl}/models/${encodeURIComponent(targetModel)}`
    : `${baseUrl}/models`

  try {
    const request = options.fetchImpl ?? globalThis.fetch
    const response = await request(probeUrl, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json'
      },
      signal: controller.signal
    })
    if (response.ok) {
      return { ok: true, baseUrl, statusCode: response.status, verifiedAt: Date.now() }
    }
    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        baseUrl,
        statusCode: response.status,
        error: 'OpenAI API key was rejected (unauthorized).'
      }
    }
    if (response.status === 404 && targetModel) {
      return {
        ok: false,
        baseUrl,
        statusCode: response.status,
        error: `Model "${targetModel}" was not found on the configured endpoint.`
      }
    }
    const detail = await response.text().catch(() => '')
    const snippet = redactSecret(detail.trim().slice(0, 200), apiKey)
    return {
      ok: false,
      baseUrl,
      statusCode: response.status,
      error: snippet || `Endpoint returned HTTP ${response.status}.`
    }
  } catch (error) {
    const rawMessage = error instanceof Error ? error.message : 'Network error'
    const message = controller.signal.aborted
      ? options.signal?.aborted
        ? 'Connection check cancelled.'
        : 'Connection check timed out.'
      : redactSecret(rawMessage, apiKey)
    return { ok: false, baseUrl, error: message }
  } finally {
    clearTimeout(timeout)
    options.signal?.removeEventListener('abort', onOuterAbort)
  }
}
