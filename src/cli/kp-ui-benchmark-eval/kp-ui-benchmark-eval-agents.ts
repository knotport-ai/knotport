// The agent CLIs the kp-ui benchmark asks, how each is called to answer in text only, and where its
// answer comes back.
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess, runProcessSync } from '@knotport/process-host'

export const KP_UI_BENCHMARK_AGENTS = ['claude', 'codex', 'gemini'] as const
export type KpUiBenchmarkAgent = (typeof KP_UI_BENCHMARK_AGENTS)[number]

const isAgent = (name: string): name is KpUiBenchmarkAgent =>
  KP_UI_BENCHMARK_AGENTS.some((agent) => agent === name)

/** The agents named in a comma list, or all three; unknown names are dropped. */
export function readKpUiBenchmarkAgents(list: string | undefined): KpUiBenchmarkAgent[] {
  const names = (list ?? '')
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean)
  return names.length === 0 ? [...KP_UI_BENCHMARK_AGENTS] : names.filter(isAgent)
}

/** Whether the agent's CLI is on PATH; an agent that is not installed is skipped, not failed. */
export function isKpUiBenchmarkAgentInstalled(agent: KpUiBenchmarkAgent): boolean {
  const found = runProcessSync({
    program: 'sh',
    args: ['-c', `command -v ${agent}`],
    timeoutMs: 10_000
  })
  return found.code === 0 && found.stdout.trim() !== ''
}

/** The CLI's own version line, so two reports are compared only on the same build. */
export async function kpUiBenchmarkAgentVersion(agent: KpUiBenchmarkAgent): Promise<string> {
  const result = await runProcess({
    program: agent,
    args: ['--version'],
    stdio: ['ignore', 'pipe', 'pipe'],
    timeoutMs: 30_000
  }).catch(() => null)
  return result?.stdout.trim().split('\n')[0] || 'version unknown'
}

// Pinned for a comparable run; absent, each CLI's own default, which the report names by version.
const MODEL: Partial<Record<KpUiBenchmarkAgent, string>> = {
  claude: process.env.KP_UI_BENCH_MODEL_CLAUDE,
  codex: process.env.KP_UI_BENCH_MODEL_CODEX,
  gemini: process.env.KP_UI_BENCH_MODEL_GEMINI
}

/** Nothing to look up or change: the answer is the reply itself. */
const CLAUDE_TOOLS_OFF = 'Bash,Edit,Write,NotebookEdit,WebFetch,WebSearch,Skill,Task'

function argsFor(
  agent: KpUiBenchmarkAgent,
  guide: string,
  prompt: string,
  folder: string
): string[] {
  const model = MODEL[agent]
  switch (agent) {
    case 'claude':
      return [
        ...(model ? ['--model', model] : []),
        '-p',
        prompt,
        '--append-system-prompt',
        guide,
        '--output-format',
        'json',
        '--disallowedTools',
        CLAUDE_TOOLS_OFF,
        '--strict-mcp-config'
      ]
    case 'codex':
      return [
        'exec',
        ...(model ? ['-m', model] : []),
        '--skip-git-repo-check',
        '--sandbox',
        'read-only',
        '-C',
        folder,
        '-c',
        `developer_instructions=${JSON.stringify(guide)}`,
        '-c',
        'mcp_servers={}',
        '-c',
        'features.plugins=false',
        '--output-last-message',
        join(folder, 'reply.txt'),
        prompt
      ]
    case 'gemini':
      // No separate system prompt here: the guide leads the prompt.
      return [...(model ? ['-m', model] : []), '-p', `${guide}\n\n---\n\n${prompt}`]
  }
}

async function replyOf(agent: KpUiBenchmarkAgent, folder: string, stdout: string): Promise<string> {
  if (agent === 'codex') {
    return readFile(join(folder, 'reply.txt'), 'utf8').catch(() => '')
  }
  if (agent === 'gemini') {
    return stdout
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

export type KpUiBenchmarkReply = {
  readonly reply: string
  readonly ms: number
  /** The CLI failed or ran out of time: the run is not counted for or against the model. */
  readonly infrastructure: string | null
}

/** Asks one agent one prompt in an empty folder of its own, so it has nothing to read or change. */
export async function askKpUiBenchmarkAgent(
  agent: KpUiBenchmarkAgent,
  guide: string,
  prompt: string,
  timeoutMs: number
): Promise<KpUiBenchmarkReply> {
  const folder = await mkdtemp(join(tmpdir(), `kp-ui-bench-${agent}-`))
  const started = Date.now()
  try {
    const result = await runProcess({
      program: agent,
      args: argsFor(agent, guide, prompt, folder),
      cwd: folder,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeoutMs
    })
    const reply = await replyOf(agent, folder, result.stdout)
    const infrastructure = result.timedOut
      ? `timed out after ${timeoutMs} ms`
      : result.code !== 0 && reply.trim() === ''
        ? `exit ${result.code}: ${result.stderr.slice(-300)}`
        : null
    return { reply, ms: Date.now() - started, infrastructure }
  } catch (error) {
    return { reply: '', ms: Date.now() - started, infrastructure: String(error) }
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}
