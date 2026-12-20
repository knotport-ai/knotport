import type { RuntimeRpcFailure } from '../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { resolveInvokedCliCommand } from '../orchestration/recovery/runtime-compatibility'
import type { CliErrorContext } from './cli-error-context'

/** The failure shape `--json` prints: `{ ok: false, error: { code, message, nextSteps, validValues? } }`.
 *  `data` stays beside them for older readers; it was redacted when the error was built. */
export type ActionableCliError = RuntimeRpcFailure['error'] & {
  nextSteps: string[]
  validValues?: string[]
}

// A host that lacks a method says so in one of these, depending on its age.
const UNSUPPORTED_CODES: ReadonlySet<string> = new Set(['unsupported', 'method_not_found'])

export function nextStepsFromData(data: unknown): string[] {
  return readStrings(data, 'nextSteps') ?? []
}

export function formatMessageWithNextSteps(message: string, nextSteps: readonly string[]): string {
  if (nextSteps.length === 0) {
    return message
  }
  return `${message}\n${nextSteps.map((step) => `Next step: ${step}`).join('\n')}`
}

function readStrings(data: unknown, key: string): string[] | undefined {
  if (!data || typeof data !== 'object') {
    return undefined
  }
  const value: unknown = Reflect.get(data, key)
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : undefined
}

/** Steps the error data does not already carry: the usage line for a bad argument, nearby
 *  commands when the host lacks one, and, for bots and workers, where to report the problem. */
export function extraNextSteps(
  code: string,
  existing: readonly string[],
  context: CliErrorContext
): string[] {
  const steps: string[] = []
  const unsupported = UNSUPPORTED_CODES.has(code)
  if (code === 'invalid_argument' && existing.length === 0 && context.usage) {
    steps.push(`Usage: ${context.usage}`)
  }
  if (unsupported && context.relatedCommands && context.relatedCommands.length > 0) {
    steps.push(`This host lacks it; nearby commands: ${context.relatedCommands.join(', ')}`)
  }
  const agentRole = context.callerRole === 'bot' || context.callerRole === 'worker'
  if (agentRole && (unsupported || code === 'invalid_argument')) {
    const command = resolveInvokedCliCommand()
    // Command words only: a mistyped path may carry arguments the report should not copy.
    const words = (context.commandPath ?? []).filter((word) => /^[a-z0-9][a-z0-9-]*$/i.test(word))
    const where = [command, ...words.slice(0, 4)].join(' ')
    if (context.commandPath?.[0] !== 'friction') {
      steps.push(
        `If this blocks your task, record it: ${command} friction report --where '${where}' --note '<what you expected>'`
      )
    }
  }
  return steps.filter((step) => !existing.includes(step))
}

export function withActionableError(
  error: RuntimeRpcFailure['error'],
  context: CliErrorContext
): ActionableCliError {
  const existing = nextStepsFromData(error.data)
  const validValues = readStrings(error.data, 'validValues')
  return {
    ...error,
    nextSteps: [...existing, ...extraNextSteps(error.code, existing, context)],
    ...(validValues && validValues.length > 0 ? { validValues } : {})
  }
}
