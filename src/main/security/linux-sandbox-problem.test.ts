import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  runEnvironmentDoctor,
  type EnvironmentDoctorCommandResult
} from '../environment-doctor/environment-doctor'
import { launchPreparationDiagnosticOf } from '../native-chat/agent-session-wire/startup/structured-agent-session-failure-text'
import { prepareWorkspaceSandbox, resolveWorkspaceSandboxGuard } from './workspace-sandbox-guard'

const guard = vi.hoisted(() => ({ path: '' }))
vi.mock('./knotport-guard-binary', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  resolveKnotportGuardBinaryAsync: async () => guard.path
}))

let directory: string
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'knotport-linux-sandbox-'))
  guard.path = join(directory, 'knotport-guard')
})
afterEach(() => rmSync(directory, { recursive: true, force: true }))

function writeGuard(error: string | null): void {
  const failure = `echo '${JSON.stringify({ error, ok: false })}' >&2; exit 1`
  writeFileSync(guard.path, `#!/bin/sh\n${error ? failure : 'exit 0'}\n`)
  chmodSync(guard.path, 0o755)
}

async function refusal(): Promise<string | undefined> {
  await prepareWorkspaceSandbox('linux', join(directory, 'shims'))
  try {
    resolveWorkspaceSandboxGuard('linux', undefined)
    return undefined
  } catch (error) {
    return launchPreparationDiagnosticOf(error)?.text
  }
}

it.skipIf(process.platform === 'win32')(
  'names the Linux sandbox problem and clears it once the next launch passes',
  async () => {
    writeGuard('the Linux sandbox requires Bubblewrap (bwrap). Install the bubblewrap package')
    expect(await refusal()).toContain('sudo apt install bubblewrap')
    writeGuard('the Linux sandbox requires unprivileged user, mount, and PID namespaces')
    expect(await refusal()).toContain('bwrap-userns-restrict')
    writeGuard('something new')
    expect(await refusal()).toContain('something new')
    writeGuard(null)
    expect(await refusal()).toBeUndefined()
  }
)

async function doctorCheck(
  platform: NodeJS.Platform,
  installed: boolean,
  run: (args: readonly string[]) => Partial<EnvironmentDoctorCommandResult>
) {
  const report = await runEnvironmentDoctor(
    { worktreePath: '/fixture' },
    {
      platform,
      isDirectory: async () => true,
      prepare: async () => {},
      findCommands: async (commands) =>
        new Set(installed ? commands.filter((name) => name === 'bwrap') : []),
      detectAgents: async () => [],
      readFile: async () => null,
      exists: async () => false,
      freeBytes: async () => null,
      run: async (_command, args) => ({
        code: 0,
        stdout: '',
        stderr: '',
        timedOut: false,
        ...run(args)
      }),
      runSetupScript: async () => {
        throw new Error('Fixture should not run setup')
      }
    }
  )
  return report.checks.find(({ id }) => id === 'sandbox.linux')
}

it('reports on Linux whether Bubblewrap can sandbox agents', async () => {
  const version = (text: string) => (args: readonly string[]) =>
    args[0] === '--version' ? { stdout: text } : { code: 1 }
  expect(await doctorCheck('darwin', false, () => ({}))).toBeUndefined()
  expect((await doctorCheck('linux', false, () => ({})))?.message).toContain('not installed')
  expect((await doctorCheck('linux', true, version('bubblewrap 0.6.1')))?.message).toContain(
    'older than 0.8'
  )
  expect(await doctorCheck('linux', true, version('bubblewrap 0.9.0'))).toMatchObject({
    status: 'warn',
    remediation: expect.stringContaining('bwrap-userns-restrict')
  })
  expect(await doctorCheck('linux', true, () => ({ stdout: 'bubblewrap 0.9.0' }))).toMatchObject({
    status: 'pass'
  })
})
