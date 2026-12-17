import { openCodexAppServerConnection } from '../../codex/app-server/codex-app-server-connection'
import { readRecord, readString } from '../../codex/app-server/codex-item-field-readers'
import {
  codexReadOnlyMcpOff,
  codexReadOnlyThreadConfig
} from '../../codex/structured/prompts/codex-structured-read-only'
import type { Session, StreamText } from './evaluator-stream'

type Turn = {
  id?: string
  text?: string
  stream?: StreamText
  result: ReturnType<typeof Promise.withResolvers<string>>
}

// A private, ephemeral thread shares no history with the Bot chat or other Listening leases.
export async function openCodexEvaluator(
  command: string,
  cwd: string,
  env: NodeJS.ProcessEnv | undefined,
  model: string,
  signal: AbortSignal,
  cleanup: () => void
): Promise<Session> {
  let threadId: string | null = null
  let pending: Turn | undefined
  function notification(method: string, raw: unknown): void {
    const params = readRecord(raw)
    if (!pending || !threadId || params.threadId !== threadId) {
      return
    }
    const turn = readRecord(params.turn)
    const id = readString(params, 'turnId') ?? readString(turn, 'id')
    if (!id || id !== pending.id) {
      return
    }
    const item = readRecord(params.item)
    if (method === 'item/agentMessage/delta' && typeof params.delta === 'string') {
      pending.stream?.(params.delta)
    } else if (method === 'item/completed' && item.type === 'agentMessage') {
      pending.text = readString(item, 'text') ?? undefined
    } else if (method === 'turn/completed') {
      if (turn.status === 'completed' && pending.text) {
        pending.result.resolve(pending.text)
      } else {
        pending.result.reject(new Error('Listening turn failed'))
      }
    }
  }
  const connection = await openCodexAppServerConnection(
    {
      command,
      cwd,
      args: ['app-server', '-c', 'features.hooks=false', '-c', 'features.plugins=false'],
      env: Object.fromEntries(
        Object.entries(env ?? {}).filter((v): v is [string, string] => v[1] !== undefined)
      )
    },
    {
      onNotification: notification,
      onServerRequest: ({ id }) =>
        connection.respondWithError(id, -32601, 'Listening is reply-only'),
      onClose: () => pending?.result.reject(new Error('Listening session closed'))
    }
  )
  let closed = false
  function close(): void {
    if (!closed) {
      closed = true
      signal.removeEventListener('abort', close)
      pending?.result.reject(new Error('Listening session stopped'))
      void connection.close().then(cleanup, cleanup)
    }
  }
  signal.addEventListener('abort', close, { once: true })
  try {
    signal.throwIfAborted()
    const config = {
      ...codexReadOnlyThreadConfig('reply-only'),
      ...(await codexReadOnlyMcpOff(connection, cwd))
    }
    const response = readRecord(
      await connection.request('thread/start', {
        cwd,
        model,
        config,
        ephemeral: true,
        approvalPolicy: 'never',
        sandbox: 'read-only',
        allowProviderModelFallback: false,
        baseInstructions:
          'Classify speech. Return only the requested JSON. Never call tools or execute work.'
      })
    )
    threadId = readString(readRecord(response.thread), 'id')
    if (!threadId || response.model !== model) {
      throw new Error('Listening model unavailable')
    }
  } catch (error) {
    close()
    throw error
  }
  return {
    close,
    async run(prompt, active, stream) {
      active.throwIfAborted()
      if (closed || pending || connection.closed) {
        throw new Error('Listening session unavailable')
      }
      const turn: Turn = { result: Promise.withResolvers<string>(), stream }
      pending = turn
      const cancel = (): void => close()
      active.addEventListener('abort', cancel, { once: true })
      try {
        // Bind the response ID synchronously before a delta in the same read is dispatched.
        const started = connection.request(
          'turn/start',
          {
            threadId,
            effort: 'low',
            input: [{ type: 'text', text: prompt }]
          },
          {
            onReply(response) {
              turn.id = readString(readRecord(readRecord(response).turn), 'id') ?? undefined
              if (!turn.id) {
                turn.result.reject(new Error('Invalid Listening turn'))
              }
            }
          }
        )
        const [, text] = await Promise.all([started, turn.result.promise])
        return text
      } finally {
        active.removeEventListener('abort', cancel)
        pending = undefined
      }
    }
  }
}
