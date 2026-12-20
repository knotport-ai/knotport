// The agent CLI argv for one benchmark turn: the first turn carries the preamble, later turns resume the
// session the first one opened.
import { agentArgs, type EvalAgent } from '../bot-automation-eval/bot-automation-eval-host'

export function turnArgs(
  agent: EvalAgent,
  preamble: string,
  message: string,
  home: string,
  sessionId: string | undefined,
  options: { model?: string; timeoutMs: number; deniedTools?: readonly string[] }
): string[] {
  if (agent === 'antigravity') {
    const prompt = sessionId ? message : `${preamble}\n\n---\n\n${message}`
    const timeoutSeconds = Math.max(30, Math.ceil(options.timeoutMs / 1000))
    return [
      ...(options.model ? ['--model', options.model] : []),
      ...(sessionId ? ['--resume', sessionId] : []),
      '-p',
      prompt,
      '--output-format',
      'stream-json',
      '--dangerously-skip-permissions',
      '--disable-slash-commands',
      '--print-timeout',
      `${timeoutSeconds}s`
    ]
  }
  if (agent === 'claude') {
    const args = agentArgs(agent, preamble, message, home, options.model)
    const format = args.indexOf('json')
    args.splice(format, 1, 'stream-json', '--verbose')
    // An arm's tool surface: its deny list replaces the default one after --disallowedTools.
    const denied = args.indexOf('--disallowedTools')
    if (options.deniedTools?.length && denied !== -1) {
      args[denied + 1] = options.deniedTools.join(',')
    }
    return sessionId ? [...args, '--resume', sessionId] : args
  }
  const args = agentArgs(agent, preamble, message, home, options.model).filter(
    (arg, index, all) =>
      arg !== '--output-last-message' && all[index - 1] !== '--output-last-message'
  )
  if (!sessionId) {
    return ['exec', '--json', ...args.slice(1)]
  }
  // `resume` takes no -C; the process runs in the home anyway.
  const flags = args
    .slice(1, -1)
    .filter((arg, index, all) => arg !== '-C' && all[index - 1] !== '-C')
  return ['exec', 'resume', '--json', ...flags, sessionId, message]
}
