// The repo's MCP servers until they are read: as many rows as it had last time, as bars.
import React, { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { McpServerSkeletonRow } from '../../mcp-servers/McpServerRows'
import { rememberedRowCount } from '../../section-layout/settings-row-count-memory'
import { useRememberedRowCount } from '../../section-layout/use-remembered-row-count'

const REPO_SERVERS = 'mcp-servers:repo'

/** Remembers how many servers the repo listed; null until they are read. */
export function useRememberRepoServerCount(count: number | null): void {
  useRememberedRowCount(REPO_SERVERS, count !== null, count ?? 0)
}

export function McpRepoServersPlaceholder(): React.JSX.Element {
  const t = useTranslate()
  const [count] = useState(() => rememberedRowCount(REPO_SERVERS) ?? 1)
  return (
    <>
      {Array.from({ length: count }, (_, index) => (
        <McpServerSkeletonRow key={index} index={index} hasButton={false} />
      ))}
      <span role="status" className="sr-only">
        {t('settings.mcpServers.loading', 'Reading MCP servers…')}
      </span>
    </>
  )
}
