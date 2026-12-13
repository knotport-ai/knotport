import { ipcRenderer } from 'electron'
import type { PreloadApi } from '../../api-types'
import type {
  OpenAiDotsCredentialsStatus,
  OpenAiDotsVerifyRequest,
  OpenAiDotsVerifyResult
} from '../../../shared/openai-dots/openai-dots-credentials'

export const openAiDotsCredentialsApi = {
  getStatus: (botId?: string): Promise<OpenAiDotsCredentialsStatus> =>
    ipcRenderer.invoke('openaiDotsCredentials:getStatus', botId),
  saveApiKey: (key: string, botId?: string): Promise<OpenAiDotsCredentialsStatus> =>
    ipcRenderer.invoke('openaiDotsCredentials:saveApiKey', key, botId),
  clearApiKey: (botId?: string): Promise<OpenAiDotsCredentialsStatus> =>
    ipcRenderer.invoke('openaiDotsCredentials:clearApiKey', botId),
  verify: (input?: OpenAiDotsVerifyRequest): Promise<OpenAiDotsVerifyResult> =>
    ipcRenderer.invoke('openaiDotsCredentials:verify', input)
} satisfies PreloadApi['openAiDotsCredentials']
