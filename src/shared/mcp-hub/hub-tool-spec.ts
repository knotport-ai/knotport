import type { z } from 'zod'
import type { ContextOperation } from '../context-adapters/types'
import { writeActionSummary } from '../context-adapters/write-action-summary'
import type { HubToolGroup } from './hub-tool-groups'

export type HubToolArgs = Readonly<Record<string, unknown>>

/** How a GitHub method is told which repository it acts on. `issueSource` methods take only the
 *  checkout, whose issue source must then be the repository named. */
export type HubRepoTarget = 'ownerRepo' | 'prRepo' | 'issueSource'

export type HubToolSpec = {
  /** The MCP tool name: snake_case, starting with its group's prefix. */
  name: string
  group: HubToolGroup
  operation: ContextOperation
  /** The existing RPC method the tool runs. */
  method: string
  /** The method's own params without the fields only Knotport fills in. */
  params: () => z.ZodObject
  title: string
  description: string
  /** Params the method always gets, which the tool doesn't offer. */
  fixed?: HubToolArgs
  /** The argument that names the acting account, for grants narrowed to some accounts. */
  accountArg?: string
  /** Set on tools whose `repo` argument is an `owner/name`. */
  repoTarget?: HubRepoTarget
  /** The argument that is said to a person or an agent here, so it ends with who sent it. */
  signedArg?: string
  /** The one line the owner reads on the approval card. */
  summarize: (args: HubToolArgs) => string
  /** The owner is asked even under Auto write: it can't be undone, or shows something to others. */
  alwaysAsk?: true
}

type ToolInput = Omit<HubToolSpec, 'group' | 'operation' | 'summarize' | 'accountArg'> & {
  summarize?: HubToolSpec['summarize']
}

/** Makes one group's tools; a write reads on its card as the same method does for a bot. */
export function hubTools(group: HubToolGroup, shared: Pick<HubToolSpec, 'accountArg'> = {}) {
  const make =
    (operation: ContextOperation) =>
    (tool: ToolInput): HubToolSpec => ({
      ...shared,
      ...tool,
      group,
      operation,
      summarize: tool.summarize ?? ((args) => writeActionSummary(tool.method, args) ?? tool.title)
    })
  return { read: make('read'), write: make('write') }
}
