// Electron-free OpenAI Dots credential commands shared across IPC and RPC handlers.
import type {
  OpenAiDotsCredentialsStatus,
  OpenAiDotsVerifyRequest,
  OpenAiDotsVerifyResult
} from '../../shared/openai-dots/openai-dots-credentials'
import {
  clearOpenAiDotsApiKey,
  getOpenAiDotsApiKeyStatus,
  setOpenAiDotsApiKey,
  verifyOpenAiDotsConnectivity
} from './openai-dots-api-key-store'

function optionalBotId(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined
  }
  if (typeof value !== 'string') {
    throw new Error('OpenAI Dots botId must be a string')
  }
  return value.trim() || undefined
}

export async function getOpenAiDotsCredentialsStatusCommand(
  botId?: unknown
): Promise<OpenAiDotsCredentialsStatus> {
  return getOpenAiDotsApiKeyStatus(optionalBotId(botId))
}

export async function saveOpenAiDotsApiKeyCommand(
  apiKey: unknown,
  botId?: unknown
): Promise<OpenAiDotsCredentialsStatus> {
  if (typeof apiKey !== 'string') {
    throw new Error('OpenAI API key must be a string')
  }
  const scopedBotId = optionalBotId(botId)
  await setOpenAiDotsApiKey(apiKey, scopedBotId)
  return getOpenAiDotsApiKeyStatus(scopedBotId)
}

export async function clearOpenAiDotsApiKeyCommand(
  botId?: unknown
): Promise<OpenAiDotsCredentialsStatus> {
  const scopedBotId = optionalBotId(botId)
  await clearOpenAiDotsApiKey(scopedBotId)
  return getOpenAiDotsApiKeyStatus(scopedBotId)
}

export async function verifyOpenAiDotsConnectivityCommand(
  input: unknown
): Promise<OpenAiDotsVerifyResult> {
  const payload =
    typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {}
  const request: OpenAiDotsVerifyRequest = {
    ...(optionalBotId(payload.botId) ? { botId: optionalBotId(payload.botId) } : {}),
    ...(typeof payload.apiKey === 'string' && payload.apiKey.trim()
      ? { apiKey: payload.apiKey.trim() }
      : {}),
    ...(typeof payload.apiBaseUrl === 'string' && payload.apiBaseUrl.trim()
      ? { apiBaseUrl: payload.apiBaseUrl.trim() }
      : {}),
    ...(typeof payload.remoteAgentId === 'string' && payload.remoteAgentId.trim()
      ? { remoteAgentId: payload.remoteAgentId.trim() }
      : {}),
    ...(typeof payload.model === 'string' && payload.model.trim()
      ? { model: payload.model.trim() }
      : {})
  }
  return verifyOpenAiDotsConnectivity(request)
}
