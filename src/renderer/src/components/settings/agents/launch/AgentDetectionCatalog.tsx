import { useLayoutEffect, useRef, useState } from 'react'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { getAgentCatalog, type AgentCatalogEntry } from '@/lib/agent-catalog/agent-catalog'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '../../../ui/button'
import { NoticeSlot } from '../../../ui/notice-slot'
import type { AgentCatalogRowProps } from './AgentCatalogRow'
import { agentCatalogRowInitiallyExpanded } from './agent-catalog-row-expansion'
import { AgentCatalogRowHost } from './AgentCatalogRowHost'
import type { AgentCatalogRowHost as RowHost } from './agent-catalog-row-placement'
import type { TuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent'
import { Skeleton, SkeletonLine, SkeletonText } from '@/components/ui/skeleton'
import { StatusBadge } from '@/components/ui/status-badge'
import { SwapLabel } from '@/components/ui/swap-label'
import { SettingsGroup } from '../../section-layout/SettingsGroup'
import { useRememberedRowShapes } from '../../section-layout/use-remembered-row-count'
import { AGENTS_INSTALLED_SECTION_ID } from '../agents-search'

export function AgentDetectionCatalog({
  detectedAgents,
  undetectedAgents,
  detectionPending,
  detectionFailed,
  isRefreshing,
  activeServerEnvironmentId,
  activeServerName,
  onRefresh,
  getRowProps
}: {
  detectedAgents: AgentCatalogEntry[]
  undetectedAgents: AgentCatalogEntry[]
  detectionPending: boolean
  detectionFailed: boolean
  isRefreshing: boolean
  activeServerEnvironmentId: string | null
  activeServerName: string | null
  onRefresh: () => void
  getRowProps: (agent: AgentCatalogEntry, isDetected: boolean) => AgentCatalogRowProps
}): React.JSX.Element {
  const t = useTranslate()
  const installedBody = useRef<HTMLDivElement>(null)
  const availableBody = useRef<HTMLDivElement>(null)
  const [hosts] = useState(() => new Map<TuiAgent, RowHost>())
  const [expandedByAgent, setExpandedByAgent] = useState<Partial<Record<TuiAgent, boolean>>>({})
  // Until the host answers once, no row knows its group, so both groups hold last time's places.
  const pending = detectionPending && !detectionFailed
  const sections = pending
    ? []
    : [
        { agents: detectedAgents, installed: true },
        { agents: undetectedAgents, installed: false }
      ]
  const answered = !detectionPending && !detectionFailed
  const noAgents = answered && detectedAgents.length === 0
  // Rows with their own command or environment start open, so each place keeps its row's height.
  const installedHeights =
    useRememberedRowShapes(
      'agents:installed',
      answered,
      detectedAgents.length,
      installedBody,
      rowHeight
    ) ?? DEFAULT_INSTALLED_PLACES
  const availableHeights = useRememberedRowShapes(
    'agents:available',
    answered,
    undetectedAgents.length,
    availableBody,
    rowHeight
  )
  const installedPlaces = installedHeights.length
  const availablePlaces = Math.max(getAgentCatalog().length - installedPlaces, 0)
  const rows = sections.flatMap(({ agents, installed }) =>
    agents.map((agent) => ({ agent, row: getRowProps(agent, installed) }))
  )
  const arriving = rows.filter(({ agent }) => !Object.hasOwn(expandedByAgent, agent.id))
  if (arriving.length > 0) {
    setExpandedByAgent({
      ...expandedByAgent,
      ...Object.fromEntries(
        arriving.map(({ agent, row }) => [agent.id, agentCatalogRowInitiallyExpanded(row)])
      )
    })
  }
  useLayoutEffect(() => {
    for (const { agents, installed } of sections) {
      const parent = (installed ? installedBody : availableBody).current
      if (!parent) {
        continue
      }
      let before: HTMLElement | null = null
      for (const agent of agents.toReversed()) {
        const host = hosts.get(agent.id)
        if (!host) {
          continue
        }
        host.place(parent, before)
        before = host.element
      }
    }
  })
  return (
    <>
      {/* The first answer brings its notice along with the rows; only a later one slides in. */}
      {pending ? null : (
        <NoticeSlot open={noAgents}>
          {noAgents ? (
            <div className="flex items-center justify-between gap-3 py-3 text-sm text-muted-foreground">
              <span>
                {t(
                  'auto.components.settings.AgentsPane.noAgentsDetected',
                  'No agents detected. If one is installed, the probe may have timed out.'
                )}
              </span>
              <RefreshButton isRefreshing={isRefreshing} onRefresh={onRefresh} />
            </div>
          ) : null}
        </NoticeSlot>
      )}

      <section
        data-agent-inventory-state={
          detectionFailed ? 'failed' : detectionPending ? 'pending' : 'ready'
        }
        id={AGENTS_INSTALLED_SECTION_ID}
        tabIndex={-1}
        className="space-y-3 scroll-mt-8 outline-none"
      >
        {pending ? (
          <>
            <SettingsGroup
              title={
                <InstalledHeading activeServerName={activeServerName}>
                  <SkeletonText>
                    {`${installedPlaces} ${t('auto.components.settings.AgentsPane.ed3e110e61', 'detected')}`}
                  </SkeletonText>
                  <span role="status" className="sr-only">
                    {t(
                      'auto.components.settings.AgentsPane.d83834f5e6',
                      'Detecting installed agents…'
                    )}
                  </span>
                </InstalledHeading>
              }
              action={<RefreshButton isRefreshing onRefresh={onRefresh} />}
            >
              {skeletonRows(installedPlaces, installedHeights)}
            </SettingsGroup>
            <SettingsGroup
              title={
                <AvailableHeading>
                  <SkeletonText>
                    {`${availablePlaces} ${t('auto.components.settings.AgentsPane.024bd95089', 'agents')}`}
                  </SkeletonText>
                </AvailableHeading>
              }
            >
              {skeletonRows(availablePlaces, availableHeights)}
            </SettingsGroup>
          </>
        ) : null}
        {sections.map(({ agents, installed }) => (
          <SettingsGroup
            key={installed ? 'installed' : 'available'}
            bodyRef={installed ? installedBody : availableBody}
            className="has-[[data-settings-group-body]:empty]:hidden"
            title={
              installed ? (
                <InstalledHeading activeServerName={activeServerName}>
                  {agents.length} {t('auto.components.settings.AgentsPane.ed3e110e61', 'detected')}
                </InstalledHeading>
              ) : (
                <AvailableHeading>
                  {agents.length} {t('auto.components.settings.AgentsPane.024bd95089', 'agents')}
                </AvailableHeading>
              )
            }
            action={
              installed ? (
                <RefreshButton
                  isRefreshing={isRefreshing}
                  onRefresh={onRefresh}
                  title={
                    activeServerEnvironmentId
                      ? t(
                          'auto.components.settings.AgentsPane.25a41a9aad',
                          'Re-detect agents installed on this server'
                        )
                      : t(
                          'auto.components.settings.AgentsPane.13647f9f80',
                          'Re-read your shell PATH and re-detect installed agents'
                        )
                  }
                />
              ) : undefined
            }
          />
        ))}
        {/* A stable portal target preserves drafts and pending writes when a row changes cards. */}
        {rows.map(({ agent, row }) => (
          <AgentCatalogRowHost
            key={agent.id}
            registry={hosts}
            row={{
              ...row,
              expanded: expandedByAgent[agent.id] ?? false,
              onExpandedChange: (expanded) =>
                setExpandedByAgent((previous) => ({
                  ...previous,
                  [agent.id]: expanded
                }))
            }}
          />
        ))}
      </section>

      {pending ? null : (
        <NoticeSlot open={detectionFailed}>
          {detectionFailed ? (
            <div className="flex items-start justify-between gap-3 py-2 text-xs text-destructive">
              <span className="flex min-w-0 items-start gap-2">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                {t(
                  'auto.components.settings.AgentsPane.remoteDetectionFailed',
                  'Couldn’t detect installed agents. Check the host connection and try again.'
                )}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={onRefresh}
                className="h-6 shrink-0 gap-1.5 px-2 text-destructive hover:text-destructive"
              >
                <RefreshCw className="size-3" />
                {t('auto.components.settings.AgentsPane.retryDetection', 'Retry')}
              </Button>
            </div>
          ) : null}
        </NoticeSlot>
      )}
    </>
  )
}

function InstalledHeading({
  activeServerName,
  children
}: {
  activeServerName: string | null
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <span className="flex flex-wrap items-center gap-2">
      {t('auto.components.settings.AgentsPane.02e0143be5', 'Installed')}
      <StatusBadge variant="tag">{children}</StatusBadge>
      {activeServerName ? (
        <StatusBadge variant="tag">
          {t('auto.components.settings.AgentsPane.03e1a5081a', 'on {{value0}}', {
            value0: activeServerName
          })}
        </StatusBadge>
      ) : null}
    </span>
  )
}

function AvailableHeading({ children }: { children: React.ReactNode }): React.JSX.Element {
  const t = useTranslate()
  return (
    <span className="flex flex-wrap items-center gap-2 text-muted-foreground">
      {t('auto.components.settings.AgentsPane.e8da2af684', 'Available to install')}
      <StatusBadge variant="tag">{children}</StatusBadge>
    </span>
  )
}

// Until detection ran here once: a few closed rows.
const DEFAULT_INSTALLED_PLACES = [0, 0, 0]

function rowHeight(row: Element): number {
  return row.getBoundingClientRect().height
}

/** Agent rows still being detected, in AgentCatalogRow's own frame; `heights` as they were last time. */
function skeletonRows(count: number, heights: readonly number[] | null): React.JSX.Element[] {
  return Array.from({ length: count }, (_, index) => (
    <div key={index} data-settings-row="" style={{ paddingBlock: 0, minHeight: heights?.[index] }}>
      <div className="py-3">
        <div className="flex flex-wrap items-center gap-3 py-1">
          <Skeleton shape="control" className="size-5 shrink-0" />
          <div className="min-w-32 flex-1 sm:min-w-48">
            <div className="text-sm leading-none font-medium">
              <SkeletonLine width={index % 2 === 0 ? 104 : 80} />
            </div>
            <div className="mt-1 font-mono text-[11px] in-[.settings-view-shell]:text-settings-caption">
              <SkeletonLine width={index % 2 === 0 ? 144 : 184} />
            </div>
          </div>
          <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-3">
            <Skeleton shape="control" className="h-5 w-8" />
            <Skeleton shape="control" className="size-7" />
            <Skeleton shape="control" className="size-6" />
          </div>
        </div>
      </div>
    </div>
  ))
}

function RefreshButton({
  isRefreshing,
  onRefresh,
  title
}: {
  isRefreshing: boolean
  onRefresh: () => void
  title?: string
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Button
      type="button"
      variant="ghost-muted"
      size="xs"
      onClick={onRefresh}
      disabled={isRefreshing}
      title={title}
      className="h-7 shrink-0"
    >
      <RefreshCw className={cn('size-3', isRefreshing && 'animate-spin')} />
      <SwapLabel
        active={isRefreshing ? 'refreshing' : 'idle'}
        options={{
          idle: t('auto.components.settings.AgentsPane.0d9e293a02', 'Refresh'),
          refreshing: t('auto.components.settings.AgentsPane.c9b33eb5c0', 'Refreshing…')
        }}
      />
    </Button>
  )
}
