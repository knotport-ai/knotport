// The `network_publish` Bot Tool: publish anything as a machine artifact. It runs through the
// `network.artifacts.publish` RPC as the calling bot, so the same gates hold as everywhere else:
// the bot's `network` connector grant, the team's sharing switch, the device switch for public
// links, and the preflight that stops credentials and private paths.
import { NetworkArtifactPublishParams } from '../../shared/rpc-contract/ucp/ucp-artifact-params'

export const NETWORK_PUBLISH_TOOL_DEFINITION = {
  name: 'network_publish' as const,
  description:
    'Publish a local file or folder, an https:// document or pasted text to the Knotport Network as a machine artifact. Kinds, operations, schemas, SHA-256 blobs and a risk tier are read from the bytes; title and summary are optional. Pass dryRun first to see the envelope and preflight. Defaults to private.',
  inputSchema: NetworkArtifactPublishParams
}

export type NetworkPublishToolResult =
  | ({ ok: true } & Record<string, unknown>)
  | { ok: false; code: string; message: string }

/** Validates the bot's arguments and calls the publish RPC under the bot's own caller. */
export async function networkPublishFromAgent(
  invoke: (method: string, params: unknown) => Promise<unknown>,
  rawArgs: unknown
): Promise<NetworkPublishToolResult> {
  const parsed = NetworkArtifactPublishParams.safeParse(rawArgs)
  if (!parsed.success) {
    return {
      ok: false,
      code: 'INVALID_ARGUMENTS',
      message: parsed.error.issues
        .map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`)
        .join('; ')
    }
  }
  try {
    const result = await invoke('network.artifacts.publish', parsed.data)
    return {
      ok: true,
      ...(result && typeof result === 'object' ? Object.fromEntries(Object.entries(result)) : {})
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      ok: false,
      code: message.startsWith('Publishing stopped')
        ? 'PREFLIGHT_BLOCKED'
        : 'NETWORK_PUBLISH_ERROR',
      message
    }
  }
}
