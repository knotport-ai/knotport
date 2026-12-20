import { botToolTitle, isBotUrlTool } from '../../../../../shared/bots/bot-tool-labels'
import type { BotInheritedTool } from '../../../../../shared/bot-tools'
import type { Bot } from '../../../../../shared/bot-types'
import { botConnectorRowKey } from '@/components/bots/bot-connector-page'
import type { useBotConnectorInventory } from '@/components/bots/bot-connector-entries'
import type { ComposioProviderProblem } from '@/components/bots/composio/BotComposioAppRow'
import { botConnectorTitleText } from '@/components/bots/bot-connector-titles'

type Inventory = ReturnType<typeof useBotConnectorInventory>
type InventoryEntry = Inventory['entries'][number]
type ProviderEntry = {
  kind: 'composio-provider'
  key: string
  needsOwner: true
  problem: ComposioProviderProblem
  affected: { label: string; rowKey: string }[]
}
export type DesktopConnectorEntry =
  | InventoryEntry
  | ProviderEntry
  | { kind: 'inherited-mcp'; key: string; needsOwner: false; tool?: BotInheritedTool }

export function desktopConnectorEntries(
  bot: Bot,
  inventory: Inventory,
  webhooksAdded: boolean
): DesktopConnectorEntry[] {
  const entries: DesktopConnectorEntry[] = []
  const affected: ProviderEntry['affected'] = []
  let providerProblem: ComposioProviderProblem | null = inventory.composioLimited ? 'limit' : null
  for (const entry of inventory.entries) {
    if (entry.kind === 'webhooks' && !webhooksAdded) {
      continue
    }
    if (entry.kind === 'composio-problem') {
      providerProblem = entry.problem
      continue
    }
    if (entry.kind === 'composio' && (entry.problem || inventory.composioLimited)) {
      providerProblem = entry.problem ?? providerProblem
      affected.push({
        label: botConnectorTitleText(entry.title),
        rowKey: botConnectorRowKey(bot, entry.key)
      })
      entries.push({ ...entry, needsOwner: false })
      continue
    }
    entries.push(entry)
  }
  if (providerProblem) {
    entries.push({
      kind: 'composio-provider',
      key: 'composio',
      needsOwner: true,
      problem: providerProblem,
      affected
    })
  }
  if (inventory.tools?.status !== 'ready' || !('own' in inventory.tools.tools)) {
    return entries
  }
  const { tools, problems } = inventory.tools
  for (const tool of tools.own.filter((entry) => !isBotUrlTool(entry))) {
    const problem = problems[tool.name] ?? { kind: 'unconfirmed' as const }
    entries.push({
      kind: 'app',
      key: `app:${tool.name}`,
      tool,
      app: null,
      problem,
      needsOwner: problem.kind === 'failed',
      title: { service: botToolTitle(tool.name), name: null }
    })
  }
  if (tools.hostMcpServers) {
    entries.push({ kind: 'inherited-mcp', key: 'inherited-mcp:host', needsOwner: false })
  }
  const ownNames = new Set(tools.own.map((tool) => tool.name))
  for (const tool of tools.inherited) {
    if (tool.plugin || !ownNames.has(tool.name)) {
      entries.push({
        kind: 'inherited-mcp',
        key: `inherited-mcp:${tool.plugin ? 'plugin:' : 'agent:'}${tool.name}`,
        tool,
        needsOwner: false
      })
    }
  }
  return entries
}
