// Every number, name and default the Knotport MCP hub runs on, in one place.
import type { BotConnectorPermissionMode } from '../context-adapters/types'
import type { HubToolGroup } from './hub-tool-groups'

/** Hosts whose grant table has this epoch give a bot made since `BOT_DEFAULT_MODES`. */
export const GRANT_DEFAULTS_EPOCH = '2'

/** What a new bot starts with: it reads, and asks before each write. */
export const BOT_DEFAULT_MODES = {
  github: 'ask_on_write',
  linear: 'ask_on_write',
  slack: 'ask_on_write',
  network: 'ask_on_write',
  gmail: 'ask_on_write',
  google_calendar: 'ask_on_write',
  google_drive: 'ask_on_write',
  timneh: 'ask_on_write'
} as const satisfies Readonly<Record<string, BotConnectorPermissionMode>>

/** What a newly attached external agent starts with. This Mac's Apple data and the host's other MCP
 *  servers are shared only by the owner's own choice. */
export const EXTERNAL_CLIENT_DEFAULT_MODES: Readonly<
  Record<HubToolGroup, BotConnectorPermissionMode>
> = {
  gmail: 'ask_on_write',
  google_calendar: 'ask_on_write',
  google_drive: 'ask_on_write',
  github: 'ask_on_write',
  linear: 'ask_on_write',
  slack: 'ask_on_write',
  'apple-calendar': 'off',
  'apple-reminders': 'off',
  'apple-contacts': 'off',
  knotport_chat: 'ask_on_write',
  knotport_tasks: 'ask_on_write',
  knotport_collab: 'ask_on_write',
  knotport_network: 'ask_on_write',
  host_mcp: 'off'
}

/** The entry's name in an agent's own config file, when free. */
export const HUB_SERVER_NAME = 'knotport'
export const HUB_CLIENT_TOKEN_PREFIX = 'kp_mcp_v1.'
export const HUB_CLIENT_TOKEN_ENV = 'KNOTPORT_MCP_CLIENT_TOKEN'

/** How long a write call waits for the owner before it answers "waiting"; agents give a tool call
 *  about a minute. */
export const HUB_APPROVAL_WAIT_MS = 45_000
export const HUB_APPROVAL_WAIT_MAX_MS = 110_000
export const HUB_RESULT_MAX_BYTES = 256 * 1024
export const HUB_LAST_SEEN_WRITE_INTERVAL_MS = 60_000

/** `npx -y` fetches a server's package on its first run. */
export const HUB_UPSTREAM_START_TIMEOUT_MS = 60_000
export const HUB_UPSTREAM_CALL_TIMEOUT_MS = 5 * 60_000
/** A shared server's connection closes once no agent has used it for this long. */
export const HUB_UPSTREAM_IDLE_MS = 5 * 60_000
