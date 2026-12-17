import { renameSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { BotChats } from '../../../../shared/rpc-contract/bots-params'
import {
  AttachmentReadParams,
  AttachmentUploadStartParams
} from '../../../../shared/rpc-contract/structured-agent-session/agent-session-attachment-params'
import {
  HistoryParams,
  RespondParams
} from '../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-params'
import type { KnotportRuntimeService } from '../../knotport-runtime'
import {
  SHARE_BY_ATTACHMENT,
  SHARE_BY_BOT,
  SHARE_BY_BOT_FOLDER,
  SHARE_BY_ENVELOPE_SESSION,
  SHARE_BY_SESSION
} from '../../../../shared/bots/bot-share-rpc-methods'
import { FileDirRead, FileTreePath } from '../../../../shared/rpc-contract/filesystem/files-params'
import { confinedFolderRead } from '../methods/files/files-bot-folder-read'
import { FileOpen } from '../../../../shared/rpc-contract/filesystem/files-target-params'
import {
  BotSlackBot,
  BotSlackSetUp
} from '../../../../shared/rpc-contract/bots-connector-setup-params'
import { defineMethod } from '../core'
import { RpcDispatcher } from '../dispatcher'
import { STRUCTURED_AGENT_SESSION_OPTIONS_READ_METHODS } from '../methods/structured-sessions/catalog/structured-agent-session-options-read'
import { STRUCTURED_AGENT_SESSION_PROMPT_RESPONSE_METHODS } from '../methods/structured-sessions/conversation/structured-agent-session-prompt-response'
import { BOT_METHODS } from '../methods/bots'
import { STATUS_METHODS } from '../methods/host-management/status'
import { STRUCTURED_AGENT_SESSION_STATUS_METHODS } from '../methods/structured-sessions/subscriptions/structured-agent-session-status-stream'
import { BOT_ITEMS_METHODS } from '../methods/bots-items'
import { BOT_ITEMS_OWNER_METHODS } from '../methods/bots-items-owner-methods'

const MODEL_PICKER_METHODS = new Set([
  'agentSession.modelCatalog',
  'agentSession.options',
  'agentSession.setOption'
])

export function createShareTestDispatcher(
  runtime: KnotportRuntimeService,
  homes: { shared: string; other: string }
) {
  // Real names and param schemas, handlers that only say they ran: the guard runs before them.
  const ran = () => ({ ran: true })
  return new RpcDispatcher({
    runtime,
    methods: [
      defineMethod({
        name: 'agentSession.history',
        permission: 'workspace',
        share: SHARE_BY_SESSION,
        params: HistoryParams,
        handler: ran
      }),
      defineMethod({
        name: 'agentSession.respondToApproval',
        permission: 'workspace',
        share: SHARE_BY_ENVELOPE_SESSION,
        params: RespondParams,
        handler: ran
      }),
      defineMethod({
        name: 'bots.chats',
        permission: 'workspace',
        share: SHARE_BY_BOT,
        params: BotChats,
        handler: ran
      }),
      defineMethod({
        name: 'agentSessionAttachment.uploadStart',
        permission: 'workspace',
        share: SHARE_BY_SESSION,
        params: AttachmentUploadStartParams,
        handler: ran
      }),
      defineMethod({
        name: 'agentSessionAttachment.read',
        permission: 'workspace',
        share: SHARE_BY_ATTACHMENT,
        params: AttachmentReadParams,
        handler: ran
      }),
      defineMethod({
        name: 'files.readDir',
        permission: 'workspace',
        share: SHARE_BY_BOT_FOLDER,
        params: FileDirRead,
        // Answers with the params it ran with, as the read would use them.
        handler: (params) => params
      }),
      defineMethod({
        name: 'files.stat',
        permission: 'workspace',
        share: SHARE_BY_BOT_FOLDER,
        params: FileTreePath,
        // A part of the path swapped for a symlink out while the read runs.
        handler: confinedFolderRead(async () => {
          renameSync(join(homes.shared, 'notes'), join(homes.shared, 'notes-moved'))
          symlinkSync(homes.other, join(homes.shared, 'notes'), 'junction')
          return { ran: true }
        })
      }),
      defineMethod({
        name: 'files.read',
        permission: 'workspace',
        share: SHARE_BY_BOT_FOLDER,
        params: FileOpen,
        handler: ran
      }),
      defineMethod({
        name: 'bots.slack.state',
        permission: 'accounts-admin',
        share: SHARE_BY_BOT,
        params: BotSlackBot,
        handler: ran
      }),
      defineMethod({
        name: 'bots.slack.setUpApp',
        permission: 'accounts-admin',
        share: 'not-shared',
        params: BotSlackSetUp,
        handler: ran
      }),
      defineMethod({
        name: 'bots.chats.seen',
        permission: 'workspace',
        share: 'not-shared',
        params: null,
        handler: ran
      }),
      ...BOT_METHODS.filter((method) => method.name === 'bots.roster'),
      ...BOT_ITEMS_OWNER_METHODS,
      ...BOT_ITEMS_METHODS.filter((method) => method.name === 'bots.items.owner.reassign'),
      ...BOT_METHODS.filter((method) => method.name === 'bots.list'),
      // Their real share decisions: every call below is refused before its handler.
      ...STRUCTURED_AGENT_SESSION_OPTIONS_READ_METHODS.filter((method) =>
        MODEL_PICKER_METHODS.has(method.name)
      ),
      ...STRUCTURED_AGENT_SESSION_PROMPT_RESPONSE_METHODS.filter((method) =>
        MODEL_PICKER_METHODS.has(method.name)
      ),
      ...STRUCTURED_AGENT_SESSION_STATUS_METHODS,
      ...STATUS_METHODS
    ]
  })
}
