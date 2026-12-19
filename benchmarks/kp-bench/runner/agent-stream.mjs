/**
 * Agent CLI helpers shared by the Track B v2 and Track C live runners.
 *
 * `parseAgentStream` reads one turn of `claude --output-format stream-json` or
 * `agy --output-format stream-json` output. The Antigravity branch mirrors `parseAntigravity` in
 * `src/cli/bot-orchestration-eval/bot-orchestration-eval-agent-stream.ts`, the parser the repaired
 * Track B bridge uses: `agy` tags each line with `event` (not `type`), the final reply is
 * `result.response` on the last `event: "result"` line, tool steps are counted once when they reach
 * `DONE`, and usage sums the `DONE` `agent_response` steps.
 */

import { execFileSync } from 'node:child_process'

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function streamEvents(stdout) {
  const events = []
  for (const line of String(stdout ?? '').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) {
      continue
    }
    try {
      const parsed = JSON.parse(trimmed)
      if (parsed && typeof parsed === 'object' && ('type' in parsed || 'event' in parsed)) {
        events.push(parsed)
      }
    } catch {
      // A partial line from a killed process is not an event.
    }
  }
  return events
}

function parseClaudeStream(stdout) {
  const events = streamEvents(stdout)
  const result = events.findLast((event) => event.type === 'result') ?? null
  const steps = []
  const shell = []
  for (const event of events) {
    if (event.type !== 'assistant') {
      continue
    }
    for (const block of event.message?.content ?? []) {
      if (block.type === 'tool_use') {
        const command = typeof block.input?.command === 'string' ? block.input.command : null
        if (command) {
          shell.push(command)
        }
        steps.push(
          `  [${block.name}] ${command ?? JSON.stringify(block.input ?? {}).slice(0, 200)}`
        )
      }
    }
  }
  const usage = result?.usage ?? null
  return {
    reply: typeof result?.result === 'string' ? result.result : '',
    sessionId: result?.session_id ?? null,
    input: finiteNumber(usage?.input_tokens),
    output: finiteNumber(usage?.output_tokens),
    cached: finiteNumber(usage?.cache_read_input_tokens),
    cacheWrite: finiteNumber(usage?.cache_creation_input_tokens),
    providerCostUsd: finiteNumber(result?.total_cost_usd),
    steps,
    shell
  }
}

function parseAntigravityStream(stdout) {
  const events = streamEvents(stdout)
  const resultEvent = events.findLast((event) => event.event === 'result') ?? null
  const resultObj =
    resultEvent?.result && typeof resultEvent.result === 'object' ? resultEvent.result : null
  const initEvent = events.find((event) => event.event === 'init') ?? null
  const steps = []
  const shell = []
  const seenToolSteps = new Set()
  let stepInput = 0
  let stepOutput = 0
  let stepCached = 0
  let sawStepUsage = false
  let sawCachedField = false

  for (const event of events) {
    const update = event.event === 'step_update' ? event.step_update : null
    if (!update || update.state !== 'DONE') {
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
      steps.push(`  [${toolName}] ${command ?? JSON.stringify(params ?? {}).slice(0, 200)}`)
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

  let input = null
  let output = null
  let cached = null
  if (sawStepUsage) {
    input = stepInput
    output = stepOutput
    cached = sawCachedField ? stepCached : null
  } else if (resultObj?.usage) {
    input = finiteNumber(resultObj.usage.input_tokens)
    output = finiteNumber(resultObj.usage.output_tokens)
    cached = finiteNumber(resultObj.usage.cache_read_tokens)
  }

  return {
    reply: typeof resultObj?.response === 'string' ? resultObj.response : '',
    sessionId: resultObj?.conversation_id ?? initEvent?.conversation_id ?? null,
    input,
    output,
    cached,
    cacheWrite: null,
    providerCostUsd: null,
    steps,
    shell
  }
}

/** One turn of agent CLI stream-json output: reply, session, token usage and tool steps. */
export function parseAgentStream(agent, stdout) {
  return agent === 'claude' ? parseClaudeStream(stdout) : parseAntigravityStream(stdout)
}

/** The executable an agent id runs as. */
export function agentExecutable(agent) {
  return agent === 'antigravity' ? 'agy' : agent
}

/** First line of `<agent> --version`, pinned into scorecards; null when the CLI cannot say. */
export function resolveAgentVersion(agent, { run = execFileSync } = {}) {
  try {
    const out = run(agentExecutable(agent), ['--version'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 30_000
    })
    const first = String(out ?? '')
      .trim()
      .split('\n')[0]
      ?.trim()
    return first || null
  } catch {
    return null
  }
}
