// The MCP servers settings page until a host's list is read once: the groups and rows it had last
// time, as bars.
import React, { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Skeleton, SkeletonLine } from '@/components/ui/skeleton'
import { useTranslate } from '@/i18n/use-translate'
import { rememberedRowCount } from '../section-layout/settings-row-count-memory'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { useRememberedRowCount } from '../section-layout/use-remembered-row-count'
import { McpAddServerRow, McpServerSkeletonRow } from './McpServerRows'
import { McpEmptyHostLayout } from './McpEmptyHost'

const LISTS = {
  own: 'mcp-servers:own',
  plugins: 'mcp-servers:plugins',
  found: 'mcp-servers:found'
}

export type McpServerCounts = { own: number; plugins: number; found: number }

/**
 * Remembers how many servers each group shows, once they are read; null until the list is. A group whose
 * own read failed with none of it known (`found: null`) keeps what it had, not zero.
 */
export function useRememberMcpServerCounts(
  counts: { own: number; plugins: number; found: number | null } | null
): void {
  useRememberedRowCount(LISTS.own, counts !== null, counts?.own ?? 0)
  useRememberedRowCount(LISTS.plugins, counts !== null, counts?.plugins ?? 0)
  useRememberedRowCount(LISTS.found, counts !== null && counts.found !== null, counts?.found ?? 0)
}

function rows(count: number, hasButton = false): React.JSX.Element[] {
  return Array.from({ length: count }, (_, index) => (
    <McpServerSkeletonRow key={index} index={index} hasButton={hasButton} />
  ))
}

/** A group's bars as the placeholder holds them: the agents' servers carry their Move button. */
export function McpPlaceholderRows({
  count,
  group
}: {
  count: number
  group: 'plugins' | 'found'
}): React.JSX.Element {
  return <>{rows(count, group === 'found')}</>
}

/** Yours as the placeholder holds it: a bar for each server it had, then the add row. */
export function McpYoursPlaceholderRows({ count }: { count: number }): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      {rows(count)}
      <McpAddServerRow
        label={t('settings.mcpServers.addServer', 'Add a server')}
        disabled
        onOpen={() => {}}
      />
    </>
  )
}

/** How many rows of each group the placeholder holds: what was read last time, else one of Yours. */
export function rememberedMcpServerCounts(): McpServerCounts {
  return {
    own: rememberedRowCount(LISTS.own) ?? 1,
    plugins: rememberedRowCount(LISTS.plugins) ?? 0,
    found: rememberedRowCount(LISTS.found) ?? 0
  }
}

export function McpServersPlaceholder({
  hostName,
  counts
}: {
  hostName: string
  /** The rows to hold, when they must match a placeholder already shown; read afresh otherwise. */
  counts?: McpServerCounts
}): React.JSX.Element {
  const t = useTranslate()
  const [{ own, plugins, found }] = useState(() => counts ?? rememberedMcpServerCounts())
  const loading = (
    <span role="status" className="sr-only">
      {t('settings.mcpServers.loading', 'Reading MCP servers…')}
    </span>
  )
  if (own === 0 && plugins === 0 && found === 0) {
    return (
      <McpEmptyHostLayout
        loading
        hostName={hostName}
        actions={
          <>
            {loading}
            <Button
              variant="ghost"
              size="icon-sm"
              disabled
              aria-label={t('settings.mcpServers.refresh', 'Refresh')}
            >
              <RefreshCw className="size-3.5 animate-spin" />
            </Button>
            <Button variant="secondary-pill" size="sm" disabled>
              {t('settings.mcpServers.addServer', 'Add a server')}
            </Button>
          </>
        }
      />
    )
  }
  const firstRun = own === 0 && found > 0
  const foundGroup =
    found > 0 ? (
      <SettingsGroup
        title={t('settings.mcpServers.found.title', 'In your agents')}
        description={firstRun ? <SkeletonLine width={224} /> : undefined}
        action={
          firstRun && found > 1 ? (
            <Button variant="secondary-pill" size="sm" disabled>
              {t('settings.mcpServers.found.moveAll', 'Move all to Knotport')}
            </Button>
          ) : undefined
        }
      >
        {rows(found, true)}
      </SettingsGroup>
    ) : null
  return (
    <>
      {firstRun ? foundGroup : null}
      <SettingsGroup
        title={
          <>
            {t('settings.mcpServers.yours', 'Yours')}
            {loading}
          </>
        }
        action={
          <Button variant="ghost" size="xs" disabled>
            <RefreshCw className="size-3.5 animate-spin" />
            {t('settings.mcpServers.refresh', 'Refresh')}
          </Button>
        }
      >
        <McpYoursPlaceholderRows count={own} />
      </SettingsGroup>
      {plugins > 0 ? (
        <SettingsGroup title={t('settings.mcpServers.fromPlugins', 'From plugins')}>
          {rows(plugins)}
        </SettingsGroup>
      ) : null}
      {firstRun ? null : foundGroup}
    </>
  )
}

/** One server's page until its host's list is read: the logo and address, then its status row. */
export function McpServerPagePlaceholder(): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      <div className="flex items-center gap-4 border-b border-settings-divider pb-5">
        <Skeleton shape="panel" className="size-12 shrink-0" />
        <div className="min-w-0 text-settings-detail">
          <SkeletonLine width={256} />
        </div>
        <span role="status" className="sr-only">
          {t('settings.mcpServers.loading', 'Reading MCP servers…')}
        </span>
      </div>
      <SettingsGroup>
        <div data-settings-row="" className="flex min-h-12 items-center gap-3 py-2">
          <div className="min-w-0 flex-1 text-sm">
            <SkeletonLine width={144} />
          </div>
          <Skeleton shape="control" className="h-8 w-32 shrink-0" />
        </div>
      </SettingsGroup>
    </>
  )
}
