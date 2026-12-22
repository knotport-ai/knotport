/** An MCP tool result, as every transport passes it on unchanged. */
export type HubToolResult = {
  content: { type: 'text'; text: string }[]
  structuredContent?: Record<string, unknown>
  isError?: true
}

export type HubListedTool = {
  name: string
  title?: string
  description?: string
  inputSchema: Record<string, unknown>
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean }
}

/** `unknownTool`: a protocol error rather than a result, so an MCP client reports it as its own mistake. */
export type HubCallAnswer =
  | { kind: 'result'; result: HubToolResult }
  | { kind: 'unknownTool'; message: string }
