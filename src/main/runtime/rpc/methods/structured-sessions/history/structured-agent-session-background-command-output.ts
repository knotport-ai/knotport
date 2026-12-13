// The end of one background command's output, for desktop chat readers of the session. The file
// is the one the chat's own journal names for that task; a client never supplies a path.

import { open } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { BackgroundCommandOutputParams } from '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-params'
import { agentSessionRefusalError } from '../../../../../../shared/agent-session/failures/agent-session-wire-refusals'
import {
  BACKGROUND_COMMAND_OUTPUT_METHOD,
  BACKGROUND_COMMAND_OUTPUT_TAIL_BYTES,
  NO_BACKGROUND_COMMAND_OUTPUT,
  backgroundOutputFileFromReply,
  backgroundOutputTail,
  followBackgroundOutputCommand,
  plainTerminalOutput,
  type BackgroundCommandOutput
} from '../../../../../../shared/agent-session/background-tasks/background-command-output'
import type { AgentJournalCursor } from '../../../../../../shared/agent-session/journal/agent-session-journal-identity'
import type { NativeChatBlock } from '../../../../../../shared/native-chat/native-chat-types'
import { defineMethod } from '../../../core'
import { installedStructuredSessionHost } from '../creation/structured-agent-session-gate'

type Host = NonNullable<ReturnType<typeof installedStructuredSessionHost>>

const PAGE_ITEMS = 50
const MAX_PAGES = 20
/** A task whose file is not named yet is looked up again at most this often. */
const RESCAN_MS = 3000
const MAX_REMEMBERED = 128

type Source = {
  found: boolean
  command: string | null
  outputFile: string | null
  /** The provider's own report: an ACP call's output tail, or its error. */
  report: string | null
  at: number
}

const remembered = new Map<string, Source>()

function remember(key: string, source: Source): void {
  remembered.delete(key)
  remembered.set(key, source)
  if (remembered.size > MAX_REMEMBERED) {
    remembered.delete(remembered.keys().next().value as string)
  }
}

function textOf(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

/** Newest first: the task's latest row, then the call that started it and that call's reply. */
async function findSource(host: Host, sessionId: string, taskId: string): Promise<Source> {
  const blocks: NativeChatBlock[] = []
  let task: Extract<NativeChatBlock, { type: 'background-task' }> | undefined
  let cursor: AgentJournalCursor | undefined
  // The starting call can sit pages before the task's latest row.
  const complete = (): boolean =>
    task !== undefined &&
    (!task.parentToolUseId ||
      blocks.some(
        (block) => block.type === 'tool-result' && block.callId === task?.parentToolUseId
      ))
  for (let page = 0; page < MAX_PAGES && !complete(); page++) {
    const result = await host.history({
      sessionId,
      direction: cursor ? 'before' : 'tail',
      ...(cursor ? { cursor } : {}),
      limit: PAGE_ITEMS
    })
    if (!result.ok) {
      break
    }
    for (const item of result.page.items.toReversed()) {
      if (item.body.kind !== 'message') {
        continue
      }
      for (const block of item.body.blocks.toReversed()) {
        blocks.push(block)
        if (!task && block.type === 'background-task' && block.taskId === taskId) {
          task = block
        }
      }
    }
    if (!result.page.hasOlder || !result.page.window.oldest) {
      break
    }
    cursor = result.page.window.oldest
  }
  if (!task) {
    return { found: false, command: null, outputFile: null, report: null, at: Date.now() }
  }
  const callId = task.parentToolUseId
  const call = callId
    ? blocks.find(
        (block): block is Extract<NativeChatBlock, { type: 'tool-call' }> =>
          block.type === 'tool-call' && block.callId === callId
      )
    : undefined
  const reply = callId
    ? blocks.find(
        (block): block is Extract<NativeChatBlock, { type: 'tool-result' }> =>
          block.type === 'tool-result' && block.callId === callId
      )
    : undefined
  const input = call?.input
  return {
    found: true,
    command:
      input && typeof input === 'object' ? textOf((input as { command?: unknown }).command) : null,
    outputFile:
      textOf(task.outputFile) ?? (reply ? backgroundOutputFileFromReply(reply.output) : null),
    report: textOf(task.summary) ?? textOf(task.error),
    at: Date.now()
  }
}

async function readOutputTail(file: string): Promise<{ text: string; truncated: boolean } | null> {
  if (!isAbsolute(file)) {
    return null
  }
  let handle: Awaited<ReturnType<typeof open>>
  try {
    handle = await open(file, 'r')
  } catch {
    return null
  }
  try {
    const info = await handle.stat()
    if (!info.isFile()) {
      return null
    }
    const length = Math.min(info.size, BACKGROUND_COMMAND_OUTPUT_TAIL_BYTES)
    const start = info.size - length
    const bytes = new Uint8Array(length)
    const { bytesRead } = await handle.read(bytes, 0, length, start)
    return backgroundOutputTail(bytes.subarray(0, bytesRead), start > 0)
  } catch {
    return null
  } finally {
    await handle.close().catch(() => {})
  }
}

export async function readBackgroundCommandOutput(
  host: Host,
  sessionId: string,
  taskId: string,
  platform: string = process.platform
): Promise<BackgroundCommandOutput> {
  const key = `${sessionId}\0${taskId}`
  let source = remembered.get(key)
  if (!source || (!source.outputFile && Date.now() - source.at > RESCAN_MS)) {
    source = await findSource(host, sessionId, taskId)
    remember(key, source)
  }
  if (!source.found) {
    return NO_BACKGROUND_COMMAND_OUTPUT
  }
  const tail = source.outputFile ? await readOutputTail(source.outputFile) : null
  return {
    found: true,
    command: source.command,
    outputFile: tail ? source.outputFile : null,
    text: tail?.text ?? (source.report ? plainTerminalOutput(source.report) : ''),
    truncated: tail?.truncated ?? false,
    follow:
      tail && source.outputFile ? followBackgroundOutputCommand(source.outputFile, platform) : null
  }
}

export const STRUCTURED_AGENT_SESSION_BACKGROUND_COMMAND_OUTPUT_METHODS = [
  defineMethod({
    name: BACKGROUND_COMMAND_OUTPUT_METHOD,
    permission: 'workspace',
    share: 'not-shared',
    params: BackgroundCommandOutputParams,
    handler: async (params, ctx): Promise<BackgroundCommandOutput> => {
      // Like the exact command, raw output stays on desktop chat readers.
      if (ctx.clientKind === 'mobile') {
        throw agentSessionRefusalError('structured_agent_session_unsupported', {
          reason: 'clientCapabilityMissing'
        })
      }
      // Never installs a host: one built now has no background task to show.
      const host = installedStructuredSessionHost(ctx, params.sessionId)
      return host
        ? readBackgroundCommandOutput(host, params.sessionId, params.taskId)
        : NO_BACKGROUND_COMMAND_OUTPUT
    }
  })
]
