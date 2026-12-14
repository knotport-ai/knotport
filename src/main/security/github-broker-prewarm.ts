import { runProcess } from '@knotport/process-host'
import { readInjectedAgentRpcEndpoint } from '../../shared/security/agent-capability-env'
import {
  GITHUB_BROKER_TOKEN_ENV,
  GITHUB_BROKER_WARMUP_COMMAND
} from '../../shared/security/github-broker-contract'
import { githubBrokerPrincipal } from './github-broker-auth'
import { githubBrokerCredential } from './github-broker-credentials'
import { prewarmGithubBrokerConnection } from './github-broker-http2'
import { buildSandboxedSpawnArgs, type GuardSandboxPolicy } from './knotport-guard-bridge'
import { getActiveAgentBrokerEndpoint } from './owner-control-socket-slot'

export async function prewarmGithubBroker({
  binaryPath,
  policy,
  env
}: {
  binaryPath: string
  policy: GuardSandboxPolicy
  env: Record<string, string>
}): Promise<void> {
  const endpoint = readInjectedAgentRpcEndpoint(env)
  const principal = githubBrokerPrincipal(env[GITHUB_BROKER_TOKEN_ENV])
  if (
    process.platform !== 'darwin' ||
    !principal ||
    principal.principalKind === 'bot' ||
    !endpoint ||
    endpoint !== getActiveAgentBrokerEndpoint()
  ) {
    return
  }

  const launch = buildSandboxedSpawnArgs(
    binaryPath,
    ['github-cli', '--', ...GITHUB_BROKER_WARMUP_COMMAND.split(' ')],
    policy,
    { binaryPath }
  )
  await Promise.allSettled([
    Promise.resolve().then(prewarmGithubBrokerConnection),
    githubBrokerCredential(principal),
    runProcess({
      program: launch.program,
      args: launch.args,
      env,
      cwd: policy.cwd,
      timeoutMs: 5000
    })
  ])
}
