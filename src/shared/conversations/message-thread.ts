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

/** The discussion a message is a turn of. Turns are read inside the discussion's card only. */
export function extractDiscussionId(metadata?: Record<string, unknown> | null): string | null {
  return trimOrNull(metadata?.discussion_id)
}

/** Whether a message is a turn in a discussion, which only its card and timeline show: never in the main
 *  chat, a preview or an unread count. Same rule as the local store's. The server removes both keys from
 *  anything that is not a turn, and an owner who took over writes turns too. */
export function isDiscussionTurn(message: { metadata?: Record<string, unknown> | null }): boolean {
  return (
    extractDiscussionId(message.metadata) !== null || message.metadata?.exclude_from_unread === true
  )
}

/** The discussion thread an origin card opened; the card itself stays an ordinary main-chat message. */
export function extractDiscussionThreadId(
  metadata?: Record<string, unknown> | null
): string | null {
  return trimOrNull(metadata?.discussion_thread_id)
}

/** A turn's 1-based place in its discussion, or null when the message does not carry one. */
export function extractDiscussionTurn(metadata?: Record<string, unknown> | null): number | null {
  const turn = metadata?.discussion_turn
  return typeof turn === 'number' && Number.isInteger(turn) && turn > 0 ? turn : null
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
  // The message that opened a discussion triggers its first turn, whose work belongs to the discussion.
  return trigger
    ? (extractMessageThreadId(trigger.metadata) ??
        extractDiscussionId(trigger.metadata) ??
        extractDiscussionThreadId(trigger.metadata))
    : null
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
