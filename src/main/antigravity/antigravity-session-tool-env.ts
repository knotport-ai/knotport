// Antigravity chats share one `agy acp` process per launch key, so no chat's caller identity lives
// in the server's environment. `agy` exports `ANTIGRAVITY_CONVERSATION_ID` and
// `ANTIGRAVITY_APP_DATA_DIR` to every tool shell, which `knotport` reads here to recover this session.
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  KNOTPORT_AGENT_SESSION_TOOL_TOKEN_ENV,
  SHARED_TOOL_PROCESS_BOT_FIELD,
  SHARED_TOOL_PROCESS_INSTANCE_FIELD,
  SHARED_TOOL_PROCESS_SESSION_FILES,
  SHARED_TOOL_PROCESS_SESSION_ID_PATTERN,
  sharedToolProcessInstanceKey,
  sharedToolProcessRuntimeInstanceId
} from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { ANTIGRAVITY_ACP_HOME } from '../../shared/agent-session/lifecycle/provider-handles/antigravity-session-origin'
import type { PublishSharedToolProcessSessionEnv } from '../runtime/agent-session/environment/shared-tool-process-session-env'
import { antigravityKnotportHomeFolder } from './antigravity-agy-knotport-home'
import { antigravityUserHome } from './antigravity-chat-user-skills'

const SESSION_ID_RE = new RegExp(`^${SHARED_TOOL_PROCESS_SESSION_ID_PATTERN}$`)
const SESSION_ENV_DIR =
  SHARED_TOOL_PROCESS_SESSION_FILES.find((place) => place.homeEnv === 'ANTIGRAVITY_APP_DATA_DIR')
    ?.dir ?? 'knotport-sessions'
const BOT_MARK = SHARED_TOOL_PROCESS_BOT_FIELD
const INSTANCE_MARK = SHARED_TOOL_PROCESS_INSTANCE_FIELD
const PROCESS_RUNTIME_INSTANCE_ID = randomBytes(12).toString('hex')

const owners = new Map<string, symbol>()
const turns = new Map<string, Promise<unknown>>()

async function inFileTurn<T>(file: string, work: () => Promise<T>): Promise<T> {
  const prior = turns.get(file) ?? Promise.resolve()
  const next = prior.then(work, work)
  turns.set(file, next)
  try {
    return await next
  } finally {
    if (turns.get(file) === next) {
      turns.delete(file)
    }
  }
}

async function writeStaged(file: string, values: Readonly<Record<string, string | null>>) {
  const staged = `${file}.${randomBytes(6).toString('hex')}.tmp`
  await writeFile(staged, JSON.stringify(values), { mode: 0o600 })
  await rename(staged, file)
}

function publicationInstanceId(env: Readonly<Record<string, string | undefined>>): string {
  return sharedToolProcessRuntimeInstanceId(env) ?? PROCESS_RUNTIME_INSTANCE_ID
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

async function fileOwnedByPublication(
  file: string,
  expectedToken: string | null,
  expectedInstance: string
): Promise<boolean> {
  let raw: string
  try {
    raw = await readFile(file, 'utf-8')
  } catch {
    return false
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return false
  }
  if (!isRecord(parsed)) {
    return false
  }
  if (expectedToken !== null && parsed[KNOTPORT_AGENT_SESSION_TOOL_TOKEN_ENV] !== expectedToken) {
    return false
  }
  return parsed[INSTANCE_MARK] === expectedInstance
}

/** Matches the `ANTIGRAVITY_APP_DATA_DIR` that `agy acp` exports into tool shells. */
export function antigravitySessionAppDataDir(env: Readonly<Record<string, string>>): string {
  const explicit = env.ANTIGRAVITY_APP_DATA_DIR?.trim()
  if (explicit) {
    return explicit
  }
  const pinned = env.GEMINI_HOME?.trim()
  if (pinned && antigravityKnotportHomeFolder({ variable: 'GEMINI_HOME', path: pinned }) !== null) {
    return join(pinned, ANTIGRAVITY_ACP_HOME)
  }
  return join(antigravityUserHome(env), '.gemini', 'antigravity-cli')
}

/** Instance-isolated session caller directory under `ANTIGRAVITY_APP_DATA_DIR`. */
export function antigravitySessionEnvDir(env: Readonly<Record<string, string>>): string {
  const base = join(antigravitySessionAppDataDir(env), SESSION_ENV_DIR)
  const instanceKey = sharedToolProcessInstanceKey(env)
  if (!instanceKey) {
    return base
  }
  const scope = createHash('sha256').update(instanceKey).digest('hex').slice(0, 16)
  return join(base, scope)
}

export const publishAntigravitySessionToolEnv: PublishSharedToolProcessSessionEnv = async ({
  env,
  providerSessionId,
  values,
  live,
  mustReach
}) => {
  if (!SESSION_ID_RE.test(providerSessionId)) {
    throw new Error(
      'Antigravity named its session with characters Knotport does not write to a file name'
    )
  }
  const dir = antigravitySessionEnvDir(env)
  const file = join(dir, `${providerSessionId}.json`)
  const publication = Symbol(providerSessionId)
  const rawToken = values[KNOTPORT_AGENT_SESSION_TOOL_TOKEN_ENV]
  const expectedToken = typeof rawToken === 'string' && rawToken.length > 0 ? rawToken : null
  const expectedInstance = publicationInstanceId(env)
  const payload: Record<string, string | null> = {
    ...values,
    [INSTANCE_MARK]: expectedInstance,
    ...(mustReach ? { [BOT_MARK]: '1' } : {})
  }
  await inFileTurn(file, async () => {
    if (!live()) {
      return
    }
    await mkdir(dir, { recursive: true, mode: 0o700 })
    await writeStaged(file, payload)
    owners.set(file, publication)
  })
  return () =>
    inFileTurn(file, async () => {
      if (owners.get(file) !== publication) {
        return
      }
      owners.delete(file)
      // Never unlink a file rewritten by another Knotport instance or a newer runtime incarnation.
      if (!(await fileOwnedByPublication(file, expectedToken, expectedInstance))) {
        return
      }
      // Shared Antigravity tools fail closed on ENOENT, so unlinking avoids accumulating closed bot files.
      await rm(file, { force: true })
    })
}
