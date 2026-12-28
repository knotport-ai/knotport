import { join } from 'node:path'

/** One inbox per profile, beside its other stores. */
export function mcpEventStoreFile(userDataPath: string): string {
  return join(userDataPath, 'mcp-events.sqlite')
}
