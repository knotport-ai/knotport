// Shared thread metadata helpers for main-process Bot runners and renderer chat transcripts.

export type MessageThreadReference = {
  id: string
  title?: string
  anchorMessageId?: string | null
}

function trimOrNull(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

export function buildThreadMessageMetadata(
  thread: MessageThreadReference,
  base?: Record<string, unknown>
): Record<string, unknown> {
  const title = trimOrNull(thread.title)
  const anchorMessageId = trimOrNull(thread.anchorMessageId)
  return {
    ...base,
    thread: {
      version: 1,
      id: thread.id,
      ...(title ? { title } : {}),
      ...(anchorMessageId ? { anchor_message_id: anchorMessageId } : {})
    }
  }
}

export function extractMessageThread(
  metadata?: Record<string, unknown> | null
): MessageThreadReference | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return null
  }
  const rawThread = metadata.thread
  if (rawThread && typeof rawThread === 'object' && !Array.isArray(rawThread)) {
    const record = rawThread as Record<string, unknown>
    const id = trimOrNull(record.id)
    if (id) {
      const title = trimOrNull(record.title)
      const anchorMessageId = trimOrNull(record.anchor_message_id ?? record.anchorMessageId)
      return {
        id,
        ...(title ? { title } : {}),
        ...(anchorMessageId ? { anchorMessageId } : {})
      }
    }
  }
  const flatId = trimOrNull(metadata.threadId ?? metadata.thread_id)
  if (!flatId) {
    return null
  }
  const flatTitle = trimOrNull(metadata.threadTitle ?? metadata.thread_title)
  const flatAnchor = trimOrNull(metadata.anchorMessageId ?? metadata.anchor_message_id)
  return {
    id: flatId,
    ...(flatTitle ? { title: flatTitle } : {}),
    ...(flatAnchor ? { anchorMessageId: flatAnchor } : {})
  }
}

export function extractMessageThreadId(metadata?: Record<string, unknown> | null): string | null {
  return extractMessageThread(metadata)?.id ?? null
}

export function resolveAgentRunThreadId(
  run: { threadId?: string | null; triggerMessageId?: string | null },
  allMessages: readonly {
    serverId?: string | null
    clientId: string
    metadata?: Record<string, unknown> | null
  }[]
): string | null {
  const direct = trimOrNull(run.threadId)
  if (direct) {
    return direct
  }
  const triggerId = trimOrNull(run.triggerMessageId)
  if (!triggerId) {
    return null
  }
  const trigger = allMessages.find(
    (msg) => msg.serverId === triggerId || msg.clientId === triggerId
  )
  return trigger ? extractMessageThreadId(trigger.metadata) : null
}

export function filterAgentRunsForThread<
  TRun extends { threadId?: string | null; triggerMessageId?: string | null }
>(
  runs: readonly TRun[],
  activeThreadId: string | null,
  allMessages: readonly {
    serverId?: string | null
    clientId: string
    metadata?: Record<string, unknown> | null
  }[]
): TRun[] {
  return runs.filter((run) => {
    const runThreadId = resolveAgentRunThreadId(run, allMessages)
    return activeThreadId ? runThreadId === activeThreadId : runThreadId === null
  })
}
