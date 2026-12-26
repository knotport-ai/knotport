// The only list of the hub's tools. What a client is offered, what policy judges, what the approval
// card says and what the docs and Settings show are all read from here.
import { HUB_APPLE_TOOLS } from './hub-apple-tools'
import { HUB_GITHUB_TOOLS } from './hub-github-tools'
import { HUB_GOOGLE_TOOLS } from './hub-google-tools'
import { HUB_KNOTPORT_TOOLS } from './hub-knotport-tools'
import { HUB_LINEAR_TOOLS } from './hub-linear-tools'
import { HUB_NETWORK_TOOLS } from './hub-network-tools'
import type { HubToolGroup } from './hub-tool-groups'
import type { HubToolSpec } from './hub-tool-spec'

export const HUB_TOOL_CATALOG: readonly HubToolSpec[] = [
  ...HUB_GOOGLE_TOOLS,
  ...HUB_GITHUB_TOOLS,
  ...HUB_LINEAR_TOOLS,
  ...HUB_APPLE_TOOLS,
  ...HUB_KNOTPORT_TOOLS,
  ...HUB_NETWORK_TOOLS
]

const BY_NAME: ReadonlyMap<string, HubToolSpec> = new Map(
  HUB_TOOL_CATALOG.map((tool) => [tool.name, tool])
)

export function hubTool(name: string): HubToolSpec | undefined {
  return BY_NAME.get(name)
}

/** The groups a client can use today: those with tools, and the host's own MCP servers. */
export function hubGroupHasTools(group: HubToolGroup): boolean {
  return group === 'host_mcp' || HUB_TOOL_CATALOG.some((tool) => tool.group === group)
}
