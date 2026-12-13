import { defineMethod } from '../core'
import {
  OpenAiDotsClearApiKeyParams,
  OpenAiDotsCredentialsStatusParams,
  OpenAiDotsSaveApiKeyParams,
  OpenAiDotsVerifyParams
} from '../../../../shared/rpc-contract/openai-dots-params'
import {
  clearOpenAiDotsApiKeyCommand,
  getOpenAiDotsCredentialsStatusCommand,
  saveOpenAiDotsApiKeyCommand,
  verifyOpenAiDotsConnectivityCommand
} from '../../../openai-dots/openai-dots-credential-commands'

// Host-owned encrypted OpenAI Dots credentials; responses expose presence and masked hint only.
export const OPENAI_DOTS_METHODS = [
  defineMethod({
    name: 'openaiDots.credentialsStatus',
    permission: 'workspace',
    share: 'not-shared',
    params: OpenAiDotsCredentialsStatusParams,
    handler: async ({ botId }) => getOpenAiDotsCredentialsStatusCommand(botId)
  }),
  defineMethod({
    name: 'openaiDots.saveApiKey',
    permission: 'accounts-admin',
    share: 'not-shared',
    params: OpenAiDotsSaveApiKeyParams,
    handler: async ({ apiKey, botId }) => saveOpenAiDotsApiKeyCommand(apiKey, botId)
  }),
  defineMethod({
    name: 'openaiDots.clearApiKey',
    permission: 'accounts-admin',
    share: 'not-shared',
    params: OpenAiDotsClearApiKeyParams,
    handler: async ({ botId }) => clearOpenAiDotsApiKeyCommand(botId)
  }),
  defineMethod({
    name: 'openaiDots.verify',
    permission: 'workspace',
    share: 'not-shared',
    params: OpenAiDotsVerifyParams,
    handler: async (params) => verifyOpenAiDotsConnectivityCommand(params)
  })
] as const
