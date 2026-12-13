import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import {
  clearOpenAiDotsApiKeyCommand,
  getOpenAiDotsCredentialsStatusCommand,
  saveOpenAiDotsApiKeyCommand,
  verifyOpenAiDotsConnectivityCommand
} from '../../openai-dots/openai-dots-credential-commands'

export function registerOpenAiDotsCredentialsHandlers(ipc: IpcHandleRegistrar = ipcMain): void {
  ipc.handle('openaiDotsCredentials:getStatus', (_event, botId?: unknown) =>
    getOpenAiDotsCredentialsStatusCommand(botId)
  )
  ipc.handle('openaiDotsCredentials:saveApiKey', (_event, key: unknown, botId?: unknown) =>
    saveOpenAiDotsApiKeyCommand(key, botId)
  )
  ipc.handle('openaiDotsCredentials:clearApiKey', (_event, botId?: unknown) =>
    clearOpenAiDotsApiKeyCommand(botId)
  )
  ipc.handle('openaiDotsCredentials:verify', (_event, input?: unknown) =>
    verifyOpenAiDotsConnectivityCommand(input)
  )
}
