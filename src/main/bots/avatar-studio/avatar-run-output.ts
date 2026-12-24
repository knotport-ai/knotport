// What a finished run left: the agent's answer in its event stream, the image its own tool saved, and the
// folders that run made in the agent's home, which are removed again by that run's id and nothing else.
import { readdir, readFile, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import type { BotAvatarDrawer } from '../../../shared/rpc-contract/bot-avatar-params'

const RUN_ID =
  /"(?:thread_id|conversation_id)"\s*:\s*"([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})"/g
const MAX_IMAGE_BYTES = 20 * 1024 * 1024

/** The conversations the run opened, its subagents' included. */
export function avatarRunIds(stdout: string): string[] {
  return [...new Set(Array.from(stdout.matchAll(RUN_ID), (match) => match[1]!))]
}

const claudeResult = lazyZodSchema(() =>
  z.object({ type: z.literal('result'), result: z.string() })
)
const codexMessage = lazyZodSchema(() =>
  z.object({ item: z.object({ type: z.literal('agent_message'), text: z.string() }) })
)
const antigravityResult = lazyZodSchema(() =>
  z.object({ event: z.literal('result'), result: z.object({ response: z.string() }) })
)

/** The agent's last answer in its event stream; '' when it gave none. */
export function avatarRunAnswer(agent: BotAvatarDrawer, stdout: string): string {
  let answer = ''
  for (const line of stdout.split(/\r?\n/)) {
    let event: unknown
    try {
      event = JSON.parse(line)
    } catch {
      continue
    }
    if (agent === 'claude') {
      answer = claudeResult.safeParse(event).data?.result ?? answer
    } else if (agent === 'codex') {
      answer = codexMessage.safeParse(event).data?.item.text ?? answer
    } else {
      answer = antigravityResult.safeParse(event).data?.result.response ?? answer
    }
  }
  return answer
}

type AgentHome = Pick<NodeJS.ProcessEnv, string>

function home(env: AgentHome): string {
  return env.HOME || env.USERPROFILE || homedir()
}

function imageFolder(agent: BotAvatarDrawer, env: AgentHome, id: string): string | null {
  return agent === 'codex'
    ? join(env.CODEX_HOME || join(home(env), '.codex'), 'generated_images', id)
    : agent === 'antigravity'
      ? join(home(env), '.gemini', 'antigravity-cli', 'brain', id)
      : null
}

export function avatarImageType(
  bytes: Uint8Array
): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  const text = Buffer.from(bytes.subarray(0, 12)).toString('latin1')
  return text.startsWith('\u0089PNG\r\n')
    ? 'image/png'
    : text.startsWith('\u00ff\u00d8\u00ff')
      ? 'image/jpeg'
      : text.startsWith('RIFF') && text.endsWith('WEBP')
        ? 'image/webp'
        : null
}

/** The newest picture the run's own image tool saved, whatever its extension claims it is. */
export async function readAvatarRunImage(
  agent: BotAvatarDrawer,
  env: AgentHome,
  ids: readonly string[]
): Promise<{ type: string; bytes: Buffer } | null> {
  const files: { path: string; at: number }[] = []
  for (const id of ids) {
    const folder = imageFolder(agent, env, id)
    for (const name of folder ? await readdir(folder).catch(() => []) : []) {
      const path = join(folder!, name)
      const entry = /\.(png|jpe?g|webp)$/i.test(name) ? await stat(path).catch(() => null) : null
      if (entry?.isFile() && entry.size <= MAX_IMAGE_BYTES) {
        files.push({ path, at: entry.mtimeMs })
      }
    }
  }
  for (const { path } of files.toSorted((a, b) => b.at - a.at)) {
    const bytes = await readFile(path).catch(() => null)
    const type = bytes && avatarImageType(bytes)
    if (type) {
      return { type, bytes }
    }
  }
  return null
}

/** Removes what the run left in the agent's home, by its own ids; the user's conversations stay. */
export async function removeAvatarRunLeftovers(
  agent: BotAvatarDrawer,
  env: AgentHome,
  ids: readonly string[]
): Promise<void> {
  const paths = ids.flatMap((id) => {
    const images = imageFolder(agent, env, id)
    const root = join(home(env), '.gemini', 'antigravity-cli')
    return [
      ...(images ? [images] : []),
      ...(agent === 'antigravity'
        ? [
            ...['.db', '.db-wal', '.db-shm', '.pb'].map((end) =>
              join(root, 'conversations', `${id}${end}`)
            ),
            join(root, 'presence', `${id}.lock`)
          ]
        : [])
    ]
  })
  await Promise.all(
    paths.map((path) =>
      rm(path, { recursive: true, force: true, maxRetries: 2 }).catch(() => undefined)
    )
  )
}
