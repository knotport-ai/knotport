import { lstatSync, realpathSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { botItemCommentImages, type BotItemEvent } from '../../../../shared/bots/bot-items'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { BotItemRecord } from '../../../bots/bot-items-schema'
import { parseAgentSessionAttachmentStorePath } from '../../../native-chat/agent-session-attachments/agent-session-attachment-references'
import { getAgentSessionAttachmentStore } from '../../../native-chat/agent-session-attachments/agent-session-attachment-store-registry'
import {
  materializeSessionScopedAttachmentPath,
  resolveSessionAttachmentScopeDir
} from '../../../security/session-attachment-scope'
import type { RpcContext } from '../core'

// Only a host-authenticated bot reading this specific local owner's task. A guessed path,
// a quoted @reference or a --bot selector must never grant access to another upload.
export function scopeItemAttachments(
  context: RpcContext,
  item: BotItemRecord,
  events: BotItemEvent[]
): BotItemEvent[] {
  const principal = context.agentPrincipal
  if (
    !principal ||
    principal.principalKind !== 'bot' ||
    principal.actsFor !== 'owner' ||
    principal.tainted ||
    principal.sessionToolsOnly ||
    context.pairedDeviceId !== undefined ||
    context.orchestrationCaller?.kind === 'peer' ||
    item.actsForAccounts !== null
  ) {
    return events
  }
  const bots = context.runtime.bots.list()
  const local = (id: string) =>
    bots.some(
      (bot) =>
        bot.id === id &&
        bot.hostId === LOCAL_EXECUTION_HOST_ID &&
        !bot.remoteBot &&
        !bot.shareViewer
    )
  if (!local(item.ownerBotId) || !local(principal.botId)) {
    return events
  }
  const root = getAgentSessionAttachmentStore()?.rootDir
  if (!root) {
    return events
  }
  const state = dirname(root)
  const scope = resolveSessionAttachmentScopeDir(state, principal.sessionId)
  if (!scope) {
    return events
  }
  const project = (path: string) => {
    const ref = parseAgentSessionAttachmentStorePath(root, path)
    if (!ref || path !== join(root, ref.uploadId, ref.name)) {
      return path
    }
    try {
      // The store and the read-only session scope have host-owned parents. Reject
      // redirected upload directories on either side, including a stale link.
      const canonical = realpathSync(state)
      if (
        realpathSync(path) !== join(canonical, relative(state, root), ref.uploadId, ref.name) ||
        realpathSync(scope) !== join(canonical, relative(state, scope))
      ) {
        return path
      }
      const upload = join(scope, ref.uploadId)
      if (lstatSync(upload, { throwIfNoEntry: false })?.isSymbolicLink()) {
        return path
      }
      return materializeSessionScopedAttachmentPath(principal.sessionId, path, state)
    } catch {
      return path
    }
  }
  return events.map((event) => {
    if (
      event.kind !== 'commented' ||
      event.actor.kind !== 'bot' ||
      event.actor.botId !== item.ownerBotId
    ) {
      return event
    }
    const images = botItemCommentImages(event.data)
    const files = Array.isArray(event.data.admittedFiles)
      ? event.data.admittedFiles.filter((v): v is string => typeof v === 'string')
      : []
    if (!images.length && !files.length) {
      return event
    }
    const data = { ...event.data }
    if (images.length) {
      data.images = images.map((image) => ({ ...image, path: project(image.path) }))
    }
    if (files.length) {
      const ask =
        data.ask && typeof data.ask === 'object' && 'context' in data.ask ? { ...data.ask } : null
      data.admittedFiles = files.map((path) => {
        const scoped = project(path)
        if (typeof data.text === 'string') {
          data.text = data.text.replaceAll(path, () => scoped)
        }
        if (ask && typeof ask.context === 'string') {
          ask.context = ask.context.replaceAll(path, () => scoped)
        }
        return scoped
      })
      if (ask) {
        data.ask = ask
      }
    }
    return { ...event, data }
  })
}
