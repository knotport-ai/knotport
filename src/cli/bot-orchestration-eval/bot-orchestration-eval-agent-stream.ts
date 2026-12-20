// What a bot turn did, read from the agent CLI's JSON event stream: its reply, commands and tool calls.

export type EvalTurnUsage = {
  input: number | null
  output: number | null
  cached: number | null
  cacheWrite: number | null
  unreportedFields: string[]
}

type Parsed = {
  reply: string
  shell: string[]
  tools: string[]
  steps: string[]
  sessionId?: string
  costUsd?: number
  usage?: EvalTurnUsage
  /** Provider HTTP status of a failed request, when the agent CLI reports one. */
  httpStatus?: number
}

// The fields read from Claude's stream-json, Codex's --json, and Antigravity's stream-json events.
type StreamEvent = {
  type?: string
  event?: string
  conversation_id?: string
  result?:
    | string
    | {
        conversation_id?: string
        response?: string
        usage?: {
          input_tokens?: number
          output_tokens?: number
          cache_read_tokens?: number
        }
      }
  session_id?: string
  total_cost_usd?: number
  api_error_status?: number | null
  thread_id?: string
  usage?: {
    input_tokens?: number
    output_tokens?: number
    cache_read_input_tokens?: number
    cache_creation_input_tokens?: number
    cached_input_tokens?: number
  }
  message?: { content?: { type?: string; name?: string; input?: { command?: unknown } }[] }
  item?: { type?: string; command?: string; text?: string }
  step_update?: {
    conversation_id?: string
    step_index?: number
    state?: string
    step_type?: string
    tool_name?: string
    tool_info?: { name?: string; parameters?: Record<string, unknown> }
    usage?: {
      input_tokens?: number
      output_tokens?: number
      cache_read_tokens?: number
    }
  }
}

function isStreamEvent(value: unknown): value is StreamEvent {
  return typeof value === 'object' && value !== null && ('type' in value || 'event' in value)
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function events(stdout: string): StreamEvent[] {
  return stdout.split('\n').flatMap((line) => {
    try {
      const parsed: unknown = JSON.parse(line)
      return isStreamEvent(parsed) ? [parsed] : []
    } catch {
      return []
    }
  })
}

export function parseClaude(stdout: string): Parsed {
  const all = events(stdout)
  const result = all.findLast((event) => event.type === 'result')
  const shell: string[] = []
  const tools: string[] = []
  const steps: string[] = []
  for (const event of all) {
    for (const block of event.type === 'assistant' ? (event.message?.content ?? []) : []) {
      if (block.type === 'tool_use') {
        const command = typeof block.input?.command === 'string' ? block.input.command : null
        if (command) {
          shell.push(command)
        }
        tools.push(block.name === 'Bash' ? 'shell' : (block.name ?? 'tool'))
        steps.push(`  [${block.name}] ${command ?? JSON.stringify(block.input).slice(0, 300)}`)
      }
    }
  }
  const rawUsage = result?.usage
  let usage: EvalTurnUsage | undefined
  if (rawUsage) {
    const input = finiteNumber(rawUsage.input_tokens)
    const output = finiteNumber(rawUsage.output_tokens)
    const cached = finiteNumber(rawUsage.cache_read_input_tokens)
    const cacheWrite = finiteNumber(rawUsage.cache_creation_input_tokens)
    const unreportedFields = [
      ...(input === null ? ['input'] : []),
      ...(output === null ? ['output'] : []),
      ...(cached === null ? ['cached'] : []),
      ...(cacheWrite === null ? ['cache_write'] : [])
    ]
    usage = { input, output, cached, cacheWrite, unreportedFields }
  }
  return {
    reply: typeof result?.result === 'string' ? result.result : '',
    shell,
    tools,
    steps,
    sessionId: result?.session_id,
    costUsd: result?.total_cost_usd,
    ...(typeof result?.api_error_status === 'number'
      ? { httpStatus: result.api_error_status }
      : {}),
    ...(usage ? { usage } : {})
  }
}

export function parseCodex(stdout: string): Parsed {
  const all = events(stdout)
  const items = all.flatMap((event) =>
    event.type === 'item.completed' && event.item ? [event.item] : []
  )
  const shell = items
    .filter((item) => item.type === 'command_execution')
    .map((item) => String(item.command))
  // Anything but its words and thinking is a tool call: a command, an MCP call, a file edit, a search.
  const tools = items.flatMap((item) =>
    item.type === 'agent_message' || item.type === 'reasoning' || item.type === 'todo_list'
      ? []
      : [item.type === 'command_execution' ? 'shell' : String(item.type)]
  )
  const completed = all.findLast((event) => event.type === 'turn.completed')
  let usage: EvalTurnUsage | undefined
  if (completed?.usage) {
    const input = finiteNumber(completed.usage.input_tokens)
    const output = finiteNumber(completed.usage.output_tokens)
    const cached = finiteNumber(completed.usage.cached_input_tokens)
    usage = {
      input,
      output,
      cached,
      cacheWrite: null,
      unreportedFields: [
        ...(input === null ? ['input'] : []),
        ...(output === null ? ['output'] : []),
        ...(cached === null ? ['cached'] : []),
        'cache_write'
      ]
    }
  }
  return {
    reply: String(items.findLast((item) => item.type === 'agent_message')?.text ?? ''),
    shell,
    tools,
    steps: shell.map((command) => `  [shell] ${command}`),
    sessionId: all.find((event) => event.type === 'thread.started')?.thread_id,
    ...(usage ? { usage } : {})
  }
}

export function parseAntigravity(stdout: string): Parsed {
  const all = events(stdout)
  const resultEvent = all.findLast((event) => event.event === 'result')
  const resultObj =
    resultEvent?.result && typeof resultEvent.result === 'object' ? resultEvent.result : undefined
  const initEvent = all.find((event) => event.event === 'init')
  const shell: string[] = []
  const tools: string[] = []
  const steps: string[] = []
  const seenToolSteps = new Set<number>()
  let stepInput = 0
  let stepOutput = 0
  let stepCached = 0
  let sawStepUsage = false
  let sawCachedField = false

  for (const event of all) {
    if (event.event !== 'step_update' || !event.step_update) {
      continue
    }
    const update = event.step_update
    if (update.state !== 'DONE') {
      continue
    }
    if (update.step_type === 'tool') {
      const stepKey = update.step_index ?? -1
      if (stepKey >= 0 && seenToolSteps.has(stepKey)) {
        continue
      }
      if (stepKey >= 0) {
        seenToolSteps.add(stepKey)
      }
      const toolName = update.tool_name ?? update.tool_info?.name ?? 'tool'
      const params = update.tool_info?.parameters
      const command = typeof params?.CommandLine === 'string' ? params.CommandLine : null
      if (command) {
        shell.push(command)
      }
      tools.push(toolName === 'run_command' ? 'shell' : toolName)
      steps.push(`  [${toolName}] ${command ?? JSON.stringify(params ?? {}).slice(0, 300)}`)
    } else if (update.step_type === 'agent_response' && update.usage) {
      const inTok = finiteNumber(update.usage.input_tokens)
      const outTok = finiteNumber(update.usage.output_tokens)
      const cacheTok = finiteNumber(update.usage.cache_read_tokens)
      if (inTok !== null || outTok !== null) {
        sawStepUsage = true
        stepInput += inTok ?? 0
        stepOutput += outTok ?? 0
        if (cacheTok !== null) {
          sawCachedField = true
          stepCached += cacheTok
        }
      }
    }
  }

  let usage: EvalTurnUsage | undefined
  if (sawStepUsage) {
    usage = {
      input: stepInput,
      output: stepOutput,
      cached: sawCachedField ? stepCached : null,
      cacheWrite: null,
      unreportedFields: [...(sawCachedField ? [] : ['cached']), 'cache_write']
    }
  } else if (resultObj?.usage) {
    const inTok = finiteNumber(resultObj.usage.input_tokens)
    const outTok = finiteNumber(resultObj.usage.output_tokens)
    const cacheTok = finiteNumber(resultObj.usage.cache_read_tokens)
    usage = {
      input: inTok,
      output: outTok,
      cached: cacheTok,
      cacheWrite: null,
      unreportedFields: [
        ...(inTok === null ? ['input'] : []),
        ...(outTok === null ? ['output'] : []),
        ...(cacheTok === null ? ['cached'] : []),
        'cache_write'
      ]
    }
  }

  return {
    reply: typeof resultObj?.response === 'string' ? resultObj.response : '',
    shell,
    tools,
    steps,
    sessionId: resultObj?.conversation_id ?? initEvent?.conversation_id,
    ...(usage ? { usage } : {})
  }
}
