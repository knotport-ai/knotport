// How each agent's CLI is asked for one bot picture: headless, in a folder of its own, keeping no session
// where the CLI can, and with no tools beyond the image one a still picture needs.
import { planAgentBinary } from '../../../shared/agent-launch/startup/agent-command-plan'
import type { BotAvatarDrawer } from '../../../shared/rpc-contract/bot-avatar-params'
import type { CommitMessagePlan } from '../../../shared/source-control/ai/generation/commit-message-plan'
import type { GenerationArgument } from '../../../shared/source-control/ai/generation/generation-argument'
import {
  claudeBackgroundArgs,
  claudeTextGenerationToolArgs,
  type ClaudeGenerationAttempt
} from '../../../shared/text-generation/launch/claude-background-run-isolation'
import { buildAntigravityGenerationInput } from '../../../shared/text-generation/output/antigravity-generation-stream'
import { avatarDrawingPrompt, avatarPicturePrompt } from './avatar-style-prompts'

export type AvatarReference = {
  path: string
  mediaType: 'image/png' | 'image/jpeg'
  base64: string
}

export type AvatarRunRequest = {
  agent: BotAvatarDrawer
  kind: 'drawing' | 'picture'
  what: string
  reference: AvatarReference | null
  /** The user's own command for this agent, from Agent settings. */
  command?: string
  /** Fast Antigravity model that draws this style well; the CLI's own default on a second try. */
  ownDefaultModel?: boolean
}

const BINARIES: Record<BotAvatarDrawer, { binary: string; label: string }> = {
  claude: { binary: 'claude', label: 'Claude' },
  codex: { binary: 'codex', label: 'Codex' },
  antigravity: { binary: 'agy', label: 'Antigravity' }
}
const ANTIGRAVITY_DRAWING_MODEL = 'gemini-4-neon-low'

export function avatarDrawerLabel(agent: BotAvatarDrawer): string {
  return BINARIES[agent].label
}

function claudeRun(
  { what, reference }: AvatarRunRequest,
  attempt: ClaudeGenerationAttempt
): { args: string[]; stdin: string } {
  const prompt = avatarDrawingPrompt(what, reference && 'the attached picture')
  const content = [
    ...(reference
      ? [
          {
            type: 'image',
            source: { type: 'base64', media_type: reference.mediaType, data: reference.base64 }
          }
        ]
      : []),
    { type: 'text', text: prompt }
  ]
  return {
    args: [
      '-p',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--verbose',
      '--no-session-persistence',
      '--model',
      'opus',
      ...claudeTextGenerationToolArgs({ ...attempt, toolFree: true }),
      ...(attempt.omitEffort ? [] : ['--effort', 'medium']),
      ...claudeBackgroundArgs(attempt.strictMcp)
    ],
    stdin: `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`
  }
}

function codexRun({ kind, what, reference }: AvatarRunRequest): { args: string[]; stdin: string } {
  const attached = reference && 'the attached picture'
  return {
    args: [
      'exec',
      ...(reference ? ['--image', reference.path] : []),
      '--json',
      '--ephemeral',
      '--skip-git-repo-check',
      '-s',
      'read-only',
      '-c',
      'model_reasoning_effort=low'
    ],
    stdin:
      kind === 'picture' ? avatarPicturePrompt(what, attached) : avatarDrawingPrompt(what, attached)
  }
}

function antigravityRun({ kind, what, reference, ownDefaultModel }: AvatarRunRequest): {
  args: string[]
  stdin: string
} {
  const attached = reference && `the picture file ${reference.path}`
  const view = reference
    ? `First view the file ${reference.path}.${kind === 'picture' ? ' Pass it to the image tool as the reference.' : ''} `
    : ''
  const prompt =
    kind === 'picture'
      ? `${view}Use the image-generator subagent and wait for it to finish. Do not copy or move the image. ${avatarPicturePrompt(what, attached)}`
      : `${view}${avatarDrawingPrompt(what, attached)}`
  return {
    args: [
      '--print=',
      '--input-format=stream-json',
      '--output-format=stream-json',
      '--print-timeout',
      '230s',
      '--sandbox',
      ...(kind === 'drawing' && !ownDefaultModel ? ['--model', ANTIGRAVITY_DRAWING_MODEL] : [])
    ],
    stdin: buildAntigravityGenerationInput(prompt)
  }
}

export function planAvatarRun(
  request: AvatarRunRequest,
  attempt: ClaudeGenerationAttempt,
  platform: NodeJS.Platform = process.platform
): { ok: true; plan: CommitMessagePlan<GenerationArgument> } | { ok: false; error: string } {
  const { agent, reference, command } = request
  const { binary, label } = BINARIES[agent]
  const program = planAgentBinary(binary, command, platform === 'win32' ? 'literal' : 'escape')
  if (!program.ok) {
    return { ok: false, error: program.error }
  }
  const run =
    agent === 'claude'
      ? claudeRun(request, attempt)
      : agent === 'codex'
        ? codexRun(request)
        : antigravityRun(request)
  return {
    ok: true,
    plan: {
      binary: program.binary,
      args: [...program.prefixArgs, ...run.args],
      stdinPayload: run.stdin,
      label,
      ...(agent === 'claude' ? {} : { policyProbeArgs: program.prefixArgs }),
      // Only a run that reads no file and makes no image can go without every tool.
      ...(request.kind === 'drawing' && !(agent === 'antigravity' && reference)
        ? { toolFree: true }
        : {}),
      ...(agent === 'antigravity' ? { outputFormat: 'antigravity-stream-json' as const } : {}),
      ...(program.env ? { env: program.env } : {})
    }
  }
}
