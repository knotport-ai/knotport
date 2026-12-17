import { constants } from 'node:fs'
import { copyFile, link, lstat, mkdir, realpath, unlink } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { botItemCommentImages, type BotItemEvent } from '../../../../shared/bots/bot-items'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { BotItemRecord } from '../../../bots/bot-items-schema'
import { parseAgentSessionAttachmentStorePath } from '../../../native-chat/agent-session-attachments/agent-session-attachment-references'
import { getAgentSessionAttachmentStore } from '../../../native-chat/agent-session-attachments/agent-session-attachment-store-registry'
import { resolveSessionAttachmentScopeDir } from '../../../security/session-attachment-scope'
import type { RpcContext } from '../core'

// Only a host-authenticated bot reading this specific local owner's task. A guessed path,
// a quoted @reference or a --bot selector must never grant access to another upload.
export async function scopeItemAttachments(
  context: RpcContext,
  item: BotItemRecord,
  events: BotItemEvent[]
): Promise<BotItemEvent[]> {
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
  const project = async (path: string) => {
    const ref = parseAgentSessionAttachmentStorePath(root, path)
    if (!ref || path !== join(root, ref.uploadId, ref.name)) {
      return path
    }
    try {
      // The store and the read-only session scope have host-owned parents. Reject
      // redirected upload directories on either side, including a stale link.
      const canonical = await realpath(state)
      if (
        (await realpath(path)) !== join(canonical, relative(state, root), ref.uploadId, ref.name) ||
        (await realpath(scope)) !== join(canonical, relative(state, scope))
      ) {
        return path
      }
      const upload = join(scope, ref.uploadId)
      const source = await lstat(path)
      if (!source.isFile()) {
        return path
      }
      await mkdir(upload, { recursive: true, mode: 0o700 })
      if (!(await lstat(upload)).isDirectory()) {
        return path
      }
      const target = join(upload, ref.name)
      const existing = await lstat(target).catch((error: unknown) => {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
          return null
        }
        throw error
      })
      if (existing) {
        if (!existing.isFile()) {
          return path
        }
        if (existing.dev === source.dev && existing.ino === source.ino) {
          return target
        }
        await unlink(target)
      }
      try {
        await link(path, target)
      } catch (error) {
        if (
          !(
            error instanceof Error &&
            'code' in error &&
            (error.code === 'EXDEV' || error.code === 'EPERM' || error.code === 'EACCES')
          )
        ) {
          return path
        }
        await copyFile(path, target, constants.COPYFILE_EXCL)
      }
      return target
    } catch {
      return path
    }
  }
  const result: BotItemEvent[] = []
  for (const event of events) {
    if (
      event.kind !== 'commented' ||
      event.actor.kind !== 'bot' ||
      event.actor.botId !== item.ownerBotId
    ) {
      result.push(event)
      continue
    }
    const images = botItemCommentImages(event.data)
    const files = Array.isArray(event.data.admittedFiles)
      ? event.data.admittedFiles.filter((v): v is string => typeof v === 'string')
      : []
    if (!images.length && !files.length) {
      result.push(event)
      continue
    }
    const data = { ...event.data }
    if (images.length) {
      const projected: typeof images = []
      for (const image of images) {
        projected.push({ ...image, path: await project(image.path) })
      }
      data.images = projected
    }
    if (files.length) {
      const ask =
        data.ask && typeof data.ask === 'object' && 'context' in data.ask ? { ...data.ask } : null
      const projected: string[] = []
      for (const path of files) {
        const scoped = await project(path)
        if (typeof data.text === 'string') {
          data.text = data.text.replaceAll(path, () => scoped)
        }
        if (ask && typeof ask.context === 'string') {
          ask.context = ask.context.replaceAll(path, () => scoped)
        }
        projected.push(scoped)
      }
      data.admittedFiles = projected
      if (ask) {
        data.ask = ask
      }
    }
    result.push({ ...event, data })
  }
  return result
}
