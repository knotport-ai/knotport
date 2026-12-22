#!/usr/bin/env node
import './runtime/app-launch/packaged-cli-interpreter'

// The SSH bridge runs here, but KNOTPORT_CLI_CWD carries the remote caller's directory.
function resolveInvocationCwd(): string {
  const override = process.env.KNOTPORT_CLI_CWD
  return typeof override === 'string' && override.length > 0 ? override : process.cwd()
}

/** `knotport mcp` alone is the hub when an agent starts it, and its help when a person types it. */
function isMcpServe(argv: readonly string[]): boolean {
  return (
    argv[0] === 'mcp' &&
    ((argv[1] === 'serve' && !argv.includes('--help')) ||
      (argv.length === 1 && process.stdin.isTTY !== true))
  )
}

export async function main(
  argv = process.argv.slice(2),
  cwd = resolveInvocationCwd(),
  configureExecutable?: (commandPath: readonly string[]) => void
): Promise<void> {
  if (argv[0] === '__github-broker') {
    const { runGithubBrokerCli } = await import('./github-broker-cli.js')
    await runGithubBrokerCli(argv.slice(1), cwd)
    return
  }
  if (argv[0] === '__github-broker' || (argv[0] === 'mcp' && argv[1] === 'stdio-bridge')) {
    const { runMcpStdioBridge } = await import('./mcp/mcp-stdio-bridge.js')
    await runMcpStdioBridge(argv.slice(2), cwd)
    return
  }
  if (isMcpServe(argv)) {
    const { runMcpServe } = await import('./mcp/mcp-serve.js')
    await runMcpServe(argv.slice(2))
    return
  }
  const { runCliMain } = await import('./cli-main.js')
  await runCliMain(argv, cwd, configureExecutable)
}

if (require.main === module) {
  const argv = process.argv.slice(2)
  const cwd = resolveInvocationCwd()
  if ((argv[0] === 'mcp' && argv[1] === 'stdio-bridge') || isMcpServe(argv)) {
    void main(argv, cwd)
  } else {
    void import('./cli-main.js').then(({ runCliExecutable }) => runCliExecutable(argv, cwd))
  }
}
