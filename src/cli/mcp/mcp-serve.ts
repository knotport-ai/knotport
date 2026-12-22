// `knotport mcp serve`: the entry `knotport mcp attach` adds to an agent's MCP config. It speaks MCP
// on stdio and passes every call to the running Knotport; it holds no account's credential, only the
// client token its entry names. Nothing but the protocol goes to stdout; a failure is one stderr line.
import type { HubEndpoint } from '../../main/mcp-hub/hub-mcp-server'
import { serveHubOverStdio } from '../../main/mcp-hub/hub-stdio-server'
import { HUB_APPROVAL_WAIT_MS, HUB_CLIENT_TOKEN_ENV } from '../../shared/mcp-hub/hub-defaults'
import type { HubCallAnswer, HubListedTool } from '../../shared/mcp-hub/hub-tool-result'
import { isAgentBrokerEnv } from '../../shared/security/agent-capability-env'
import { redactCredentialTokens } from '../../shared/security/credential-redaction'
import { getOptionalStringFlag } from '../arguments/flags'
import { readKnotportCliVersion } from '../cli-version'
import type { CommandHandler } from '../dispatch/dispatch'
import { RuntimeClient } from '../runtime/client'

/** Room for the call itself after the longest wait for the owner. */
const CALL_TIMEOUT_MS = 60_000
/** An agent asks for the tools once, so a Knotport opened later is announced to it. */
const REOPENED_CHECK_MS = 5_000
const REOPENED_CHECK_MAX_MS = 60_000

const NOT_RUNNING: HubCallAnswer = {
  kind: 'result',
  result: {
    content: [
      { type: 'text', text: "Knotport isn't running on this computer. Open it, then retry." }
    ],
    isError: true
  }
}

function waitMsOf(args: readonly string[]): number {
  const at = args.indexOf('--wait-ms')
  const value = at === -1 ? Number.NaN : Number(args[at + 1])
  return Number.isInteger(value) && value >= 0 ? value : HUB_APPROVAL_WAIT_MS
}

/** A new client each time: a restarted Knotport has a new socket. */
const knotport = () => new RuntimeClient(undefined, undefined, null, null)

function complain(error: unknown): void {
  const reason = redactCredentialTokens(error instanceof Error ? error.message : String(error))
  process.stderr.write(`knotport mcp serve: ${reason.replace(/\s+/g, ' ')}\n`)
}

export async function runMcpServe(args: readonly string[]): Promise<void> {
  // A bot or worker that loads its agent's own config has its own, often narrower, access already.
  const inKnotportSession = isAgentBrokerEnv()
  const clientToken = inKnotportSession ? undefined : process.env[HUB_CLIENT_TOKEN_ENV]
  const waitMs = waitMsOf(args)
  if (inKnotportSession) {
    complain(new Error('A Knotport session uses the access Knotport gave it, not this entry.'))
  } else if (!clientToken) {
    complain(new Error('This entry has no client token. Run knotport mcp attach again.'))
  }
  let reached = !clientToken
  const listTools = async (): Promise<HubListedTool[]> => {
    if (!clientToken) {
      return []
    }
    const { result } = await knotport().call<{ tools: HubListedTool[] }>('mcpHub.listTools', {
      clientToken,
      cwd: process.cwd()
    })
    reached = true
    return result.tools
  }
  const endpoint: HubEndpoint = {
    listTools: () =>
      listTools().catch((error: unknown) => {
        complain(error)
        return []
      }),
    callTool: async (name, toolArguments, signal) => {
      try {
        const { result } = await knotport().call<HubCallAnswer>(
          'mcpHub.callTool',
          {
            clientToken: clientToken ?? '',
            name,
            arguments: toolArguments,
            waitMs,
            cwd: process.cwd()
          },
          { timeoutMs: waitMs + CALL_TIMEOUT_MS, signal }
        )
        return result
      } catch (error) {
        complain(error)
        return NOT_RUNNING
      }
    }
  }
  await serveHubOverStdio(endpoint, readKnotportCliVersion() ?? '0.0.0', (toolsChanged) => {
    let watch: NodeJS.Timeout | undefined
    const checkIn = (ms: number): void => {
      watch = setTimeout(async () => {
        const opened =
          reached ||
          (await listTools()
            .then(toolsChanged)
            .then(() => true)
            .catch(() => false))
        if (!opened && watch) {
          checkIn(Math.min(ms * 1.5, REOPENED_CHECK_MAX_MS))
        }
      }, ms)
    }
    checkIn(REOPENED_CHECK_MS)
    return () => {
      clearTimeout(watch)
      watch = undefined
    }
  })
}

/** `cli/index.ts` serves before the CLI loads; this is the same entry reached the long way round. */
export const MCP_SERVE_HANDLERS: Record<string, CommandHandler> = {
  'mcp serve': ({ flags }) => {
    const waitMs = getOptionalStringFlag(flags, 'wait-ms')
    return runMcpServe(waitMs ? ['--wait-ms', waitMs] : [])
  }
}
