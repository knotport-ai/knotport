#!/usr/bin/env node
import fs from 'node:fs'
import { getBooleanFlag, getStringFlag, parseArgs } from './cli-args.js'
import { createDefaultContext, type CommandContext } from './commands/context.js'
import { runInspectCommand } from './commands/inspect.js'
import { runLoginCommand } from './commands/login.js'
import { runLogoutCommand } from './commands/logout.js'
import { runMcpCommand } from './commands/mcp.js'
import { runPublishCommand } from './commands/publish.js'
import { runReportCommand } from './commands/report.js'
import { runSearchCommand } from './commands/search.js'
import { runTokensCommand } from './commands/tokens.js'
import { runUnpublishCommand } from './commands/unpublish.js'
import { runWhoamiCommand } from './commands/whoami.js'
import { NetworkApiError } from './types.js'

export const CLI_VERSION = '0.1.0'

const HELP_TEXT = `knotport-network v${CLI_VERSION} - Headless CLI & MCP server for the Knotport Network

Usage:
  knotport-network <command> [options]

Commands:
  login       Authenticate via RFC 8628 Device Flow (or --token <knp_...>)
  whoami      Show active credentials, scopes, and publisher attestation status
  logout      Remove local credentials (--revoke to revoke remotely)
  tokens      Manage Personal Access Tokens (tokens list | tokens revoke <id>)
  search      Search public or scoped resources on the Knotport Network
  inspect     Resolve a knotport:// URI or external /.well-known/ucp manifest
  publish     Publish a resource and optional static snapshot (--file | --dir)
  unpublish   Immediately unpublish a resource and purge its static snapshot
  report      Submit an abuse/takedown report (--reason <reason>)
  mcp         Start the stdio JSON-RPC 2.0 MCP server

Global Options:
  --server <url>      Override API server URL (default: KNOTPORT_NETWORK_URL or https://api.knotport.com)
  --config-dir <dir>  Override credentials directory (default: ~/.knotport-network)
  --json              Emit machine-readable JSON output
  -h, --help          Show this help message
  -v, --version       Show CLI version`

export async function runCli(
  argv: readonly string[],
  contextOverrides: Partial<CommandContext> = {}
): Promise<number> {
  const ctx = createDefaultContext(contextOverrides)

  let parsed
  try {
    parsed = parseArgs(argv)
  } catch (err) {
    ctx.stderr(err instanceof Error ? err.message : String(err))
    return 2
  }

  ctx.json = getBooleanFlag(parsed.flags, 'json') || ctx.json
  const serverOverride = getStringFlag(parsed.flags, 'server')
  if (serverOverride) {
    ctx.serverUrl = serverOverride
  }
  const configDirOverride = getStringFlag(parsed.flags, 'config-dir')
  if (configDirOverride) {
    ctx.configOptions = { ...ctx.configOptions, configDir: configDirOverride }
  }

  if (getBooleanFlag(parsed.flags, 'version')) {
    ctx.stdout(CLI_VERSION)
    return 0
  }

  const command = parsed.positionals[0]
  if (!command || getBooleanFlag(parsed.flags, 'help') || command === 'help') {
    ctx.stdout(HELP_TEXT)
    return 0
  }

  const subArgs = {
    positionals: parsed.positionals.slice(1),
    flags: parsed.flags
  }

  try {
    switch (command) {
      case 'login':
        return await runLoginCommand(subArgs, ctx)
      case 'whoami':
        return await runWhoamiCommand(ctx)
      case 'logout':
        return await runLogoutCommand(subArgs, ctx)
      case 'tokens':
        return await runTokensCommand(subArgs, ctx)
      case 'search':
        return await runSearchCommand(subArgs, ctx)
      case 'inspect':
        return await runInspectCommand(subArgs, ctx)
      case 'publish':
        return await runPublishCommand(subArgs, ctx)
      case 'unpublish':
        return await runUnpublishCommand(subArgs, ctx)
      case 'report':
        return await runReportCommand(subArgs, ctx)
      case 'mcp':
        return await runMcpCommand(ctx)
      default:
        ctx.stderr(`Unknown command "${command}". Run \`knotport-network --help\` for usage.`)
        return 2
    }
  } catch (err) {
    if (err instanceof NetworkApiError) {
      if (ctx.json) {
        ctx.stdout(
          JSON.stringify({
            error: {
              code: err.code,
              status: err.status,
              message: err.message
            }
          })
        )
      } else {
        ctx.stderr(`Error (${err.status} ${err.code}): ${err.message}`)
      }
      return 1
    }
    const message = err instanceof Error ? err.message : String(err)
    if (ctx.json) {
      ctx.stdout(JSON.stringify({ error: { message } }))
    } else {
      ctx.stderr(`Error: ${message}`)
    }
    return 1
  }
}

function isDirectExecution(): boolean {
  const invoked = process.argv[1]
  if (!invoked) {
    return false
  }
  try {
    return fs.realpathSync(invoked) === fs.realpathSync(import.meta.filename)
  } catch {
    return false
  }
}

if (isDirectExecution()) {
  runCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code
  })
}
