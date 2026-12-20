// After an update: whether the CLI still starts, the repair of a broken npm install, and what the run reports.

import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, dirname } from 'node:path'
import type {
  AgentCliUpdateAgent,
  AgentCliUpdateRunResult
} from '../../shared/agent-launch/installation/agent-cli-update'
import { compareAppVersions } from '../../shared/app-lifecycle/identity/app-version'
import type { OwnAgentCli } from './agent-cli-own-install'
import { isOmpForeignSymlinkRefusal, type npmGlobalInstall } from './agent-cli-update-agents'
import { ompForeignSymlinkRecoveryNote, versionReadNote } from './agent-cli-update-failure-notes'
import { agentCliUpdaterEnvironment } from './agent-cli-updater-environment'
import { plainUpdaterOutput } from './agent-cli-updater-output'
import type { runAgentCliUpdater, UpdaterRun } from './agent-cli-updater-process'

type NpmGlobalInstall = NonNullable<Awaited<ReturnType<typeof npmGlobalInstall>>>

// npm reads these to skip optional packages, which hold the platform binary npm-installed CLIs need.
const NPM_UNSAFE_ENV = /^(?:NODE_ENV|npm_config_(?:omit|only|optional|production))$/i

/** The updater's env, with the install's own npm and node first on PATH for a global npm install. */
export function agentCliUpdateEnvironment(
  agent: AgentCliUpdateAgent,
  cli: OwnAgentCli,
  npm: string | null
): Record<string, string> {
  const env = Object.fromEntries(
    Object.entries(agentCliUpdaterEnvironment(agent, cli.env)).filter(
      ([key]) => !NPM_UNSAFE_ENV.test(key)
    )
  )
  if (npm) {
    const key = Object.keys(env).find((name) => name.toUpperCase() === 'PATH') ?? 'PATH'
    env[key] = [dirname(npm), env[key]].filter(Boolean).join(delimiter)
  }
  return env
}

async function npmPackageVersion(dir: string): Promise<string | null> {
  try {
    const manifest: unknown = JSON.parse(await readFile(`${dir}/package.json`, 'utf8'))
    if (typeof manifest === 'object' && manifest !== null && 'version' in manifest) {
      return typeof manifest.version === 'string' ? manifest.version : null
    }
    return null
  } catch {
    return null
  }
}

export type AgentCliUpdateOutcomeInput = {
  agent: AgentCliUpdateAgent
  cli: OwnAgentCli
  /** The version read before the update; null when it was unreadable then too. */
  version: string | null
  result: UpdaterRun
  command: string
  npmInstall: NpmGlobalInstall | null
  env: Record<string, string>
  /** The CLI a new chat finds now, with its version read anew (null when it does not start). */
  readStarted: () => Promise<{ cli: OwnAgentCli; version: string | null }>
  latest: (installed: string, cli: OwnAgentCli) => Promise<string | null>
  install: (spec: Parameters<typeof runAgentCliUpdater>[0]) => Promise<unknown>
}

/** Reinstalls the version npm left broken, then the one that ran before, until the CLI starts again. */
async function reinstallBrokenNpmCli(
  input: AgentCliUpdateOutcomeInput,
  install: NpmGlobalInstall,
  previous: string
): Promise<{ started: { cli: OwnAgentCli; version: string | null } | null; note: string }> {
  const landed = await npmPackageVersion(install.dir)
  for (const target of new Set([landed ?? previous, previous])) {
    await input
      .install({
        program: install.npm,
        args: ['install', '-g', '--prefix', install.prefix, `${install.pkg}@${target}`],
        cwd: homedir(),
        env: input.env,
        idleStop: false
      })
      .catch(() => null)
    const started = await input.readStarted()
    if (started.version) {
      return {
        started,
        note:
          target === landed
            ? ''
            : `The update left ${input.agent} unable to start, so Knotport reinstalled ${install.pkg}@${previous}.`
      }
    }
  }
  return {
    started: null,
    note: `The update left ${input.agent} unable to start, and reinstalling it failed. Run: npm install -g ${install.pkg}@${previous}`
  }
}

export async function agentCliUpdateOutcome(
  input: AgentCliUpdateOutcomeInput
): Promise<AgentCliUpdateRunResult> {
  const { agent, version, result, command } = input
  let { cli: updated, version: after } = await input.readStarted()
  // A CLI that started before the update and cannot after it is broken, whatever the exit code said.
  const broken = Boolean(version) && !after
  let repairNote = ''
  if (broken && input.npmInstall && version) {
    const repair = await reinstallBrokenNpmCli(input, input.npmInstall, version)
    updated = repair.started?.cli ?? updated
    after = repair.started?.version ?? null
    repairNote = repair.note
  }
  // Spinners and colours mean nothing outside a terminal; every client shows this as plain text.
  const output = [result.stdout, result.stderr, result.stoppedBecause ?? '']
    .map((text) => plainUpdaterOutput(text))
    .filter(Boolean)
    .join('\n')
  const latest = after ? await input.latest(after, updated) : null
  // The version decides when readable: a failed run that leaves the CLI at the latest release is done
  // (e.g. a wrapper around a desktop app's CLI), and a clean exit still behind it is not.
  const current =
    after && latest
      ? compareAppVersions(after, latest) >= 0
      : !broken && result.code === 0 && result.stoppedBecause === null
  if (current && !repairNote) {
    return { ok: true }
  }
  // Names the copy Knotport reads, so an update that landed in another install (e.g. one shadowed by an
  // earlier PATH entry) is visible in the failure view.
  const location =
    updated.realPath === updated.program
      ? updated.program
      : `${updated.program} (${updated.realPath})`
  const reads = versionReadNote(agent, location, after, latest)
  const recovery =
    agent === 'omp' && isOmpForeignSymlinkRefusal(output)
      ? ompForeignSymlinkRecoveryNote(updated.program)
      : null
  return {
    ok: false,
    output: [output, recovery, repairNote, reads].filter(Boolean).join('\n\n'),
    command
  }
}
