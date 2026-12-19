// The agent CLIs a benchmark turn runs as a bot: their executables, argv and where each leaves its reply.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

export type EvalAgent = 'claude' | 'codex' | 'antigravity'

export function evalAgentExecutable(agent: EvalAgent): string {
  return agent === 'antigravity' ? 'agy' : agent
}

/** The stand-in's state, log and reply for a home: beside it, where the bot doesn't look. */
export function evalFolder(home: string): string {
  return `${home}-eval`
}

// Pinned for a comparable run; absent, the agent CLI's own default (which the report names).
const MODEL = process.env.KNOTPORT_BOT_EVAL_MODEL

export function agentArgs(
  agent: EvalAgent,
  preamble: string,
  message: string,
  home: string,
  modelOverride?: string
) {
  const model = modelOverride ?? MODEL
  return agent === 'claude'
    ? [
        ...(model ? ['--model', model] : []),
        '-p',
        message,
        '--append-system-prompt',
        preamble,
        '--output-format',
        'json',
        '--permission-mode',
        'bypassPermissions',
        // Same reason as the tool shims: the owner's skills and servers reach real services.
        '--disallowedTools',
        'Skill',
        '--strict-mcp-config'
      ]
    : [
        'exec',
        ...(model ? ['-m', model] : []),
        '--skip-git-repo-check',
        '--dangerously-bypass-approvals-and-sandbox',
        '-C',
        home,
        '-c',
        `developer_instructions=${JSON.stringify(preamble)}`,
        // Same reason as the tool shims; plugins include ones that drive the screen.
        '-c',
        'mcp_servers={}',
        '-c',
        'features.plugins=false',
        '--output-last-message',
        join(evalFolder(home), 'reply.txt'),
        message
      ]
}

export async function readReply(agent: EvalAgent, home: string, stdout: string): Promise<string> {
  if (agent === 'codex') {
    return readFile(join(evalFolder(home), 'reply.txt'), 'utf8').catch(() => '')
  }
  try {
    const parsed: unknown = JSON.parse(stdout)
    return parsed && typeof parsed === 'object' && 'result' in parsed
      ? String(parsed.result)
      : stdout
  } catch {
    return stdout
  }
}
