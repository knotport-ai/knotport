import { isAppleSource } from '../bots/apple-events'
import type { BotConnectorPermissionMode } from '../context-adapters/types'

/** The groups a Knotport MCP client is granted, each judged by the grant row of the same name. The
 *  account groups reuse the connector ids bots are granted. */
export const HUB_TOOL_GROUPS = [
  'gmail',
  'google_calendar',
  'google_drive',
  'github',
  'linear',
  'slack',
  'apple-calendar',
  'apple-reminders',
  'apple-contacts',
  'knotport_chat',
  'knotport_tasks',
  'knotport_collab',
  'knotport_network',
  'host_mcp'
] as const

export type HubToolGroup = (typeof HUB_TOOL_GROUPS)[number]

const GROUPS: ReadonlySet<string> = new Set(HUB_TOOL_GROUPS)

export function isHubToolGroup(value: string): value is HubToolGroup {
  return GROUPS.has(value)
}

const GROUP_NAMES: Readonly<Record<HubToolGroup, string>> = {
  gmail: 'Gmail',
  google_calendar: 'Google Calendar',
  google_drive: 'Google Drive',
  github: 'GitHub',
  linear: 'Linear',
  slack: 'Slack',
  'apple-calendar': 'Apple Calendar',
  'apple-reminders': 'Apple Reminders',
  'apple-contacts': 'Apple Contacts',
  knotport_chat: 'Knotport chats',
  knotport_tasks: 'Knotport tasks',
  knotport_collab: 'Knotport Projects',
  knotport_network: 'Knotport Network',
  host_mcp: 'Other MCP servers'
}

/** The name a person knows the group by; product names, so the same in every language. */
export const hubToolGroupName = (group: HubToolGroup): string => GROUP_NAMES[group]

/** Whether this lets an agent act unasked, or reach this Mac's own Apple data: the owner's to give
 *  in person. */
export function widensHubAccess(group: HubToolGroup, mode: BotConnectorPermissionMode): boolean {
  return mode === 'auto_write' || (mode !== 'off' && isAppleSource(group))
}
