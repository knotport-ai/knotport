/** Environment variables for transport-authenticated agent session capability tokens and broker socket. */

export const AGENT_CAPABILITY_TOKEN_ENV = 'KNOTPORT_AGENT_CAPABILITY_TOKEN'

/** Dedicated agent broker RPC socket/pipe endpoint; never accepts the raw owner runtime authToken. */
export const AGENT_RPC_ENDPOINT_ENV = 'KNOTPORT_AGENT_RPC_ENDPOINT'

export function readInjectedAgentCapabilityToken(
  env: Readonly<Record<string, string | undefined>> = process.env
): string | undefined {
  const value = env[AGENT_CAPABILITY_TOKEN_ENV]?.trim()
  return value ? value : undefined
}

export function readInjectedAgentRpcEndpoint(
  env: Readonly<Record<string, string | undefined>> = process.env
): string | undefined {
  const value = env[AGENT_RPC_ENDPOINT_ENV]?.trim()
  return value ? value : undefined
}

export function isAgentBrokerEnv(
  env: Readonly<Record<string, string | undefined>> = process.env
): boolean {
  return (
    readInjectedAgentCapabilityToken(env) !== undefined ||
    readInjectedAgentRpcEndpoint(env) !== undefined
  )
}
