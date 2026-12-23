import type { EnvironmentDoctorCheck } from '../../shared/workspace-setup/environment-doctor/environment-doctor-types'
import {
  BUBBLEWRAP_MISSING,
  BUBBLEWRAP_TOO_OLD,
  USER_NAMESPACES_BLOCKED,
  type LinuxSandboxProblem
} from '../security/linux-sandbox-problem'
import {
  check,
  PROBE_TIMEOUT_MS,
  runSafely,
  type EnvironmentDoctorDeps
} from './environment-doctor-check'

/** Warns when agents that need the workspace sandbox would be refused on this Linux host. */
export async function checkLinuxSandbox(
  cwd: string,
  deps: EnvironmentDoctorDeps
): Promise<EnvironmentDoctorCheck[]> {
  if (deps.platform !== 'linux') {
    return []
  }
  const problem = await findProblem(cwd, deps)
  return [
    problem
      ? check('tools', 'sandbox.linux', 'warn', `Agent sandbox: ${problem.message}`, {
          remediation: problem.remediation
        })
      : check('tools', 'sandbox.linux', 'pass', 'Bubblewrap can sandbox agents.')
  ]
}

async function findProblem(
  cwd: string,
  deps: EnvironmentDoctorDeps
): Promise<LinuxSandboxProblem | null> {
  if (!(await deps.findCommands(['bwrap'])).has('bwrap')) {
    return BUBBLEWRAP_MISSING
  }
  const options = { cwd, timeoutMs: PROBE_TIMEOUT_MS }
  const version = /(\d+)\.(\d+)/.exec(
    (await runSafely(deps, 'bwrap', ['--version'], options)).stdout
  )
  if (version && Number(version[1]) === 0 && Number(version[2]) < 8) {
    return BUBBLEWRAP_TOO_OLD
  }
  const isolated = await runSafely(
    deps,
    'bwrap',
    ['--unshare-user', '--unshare-pid', '--ro-bind', '/', '/', '--proc', '/proc', 'true'],
    options
  )
  return isolated.code === 0 ? null : USER_NAMESPACES_BLOCKED
}
