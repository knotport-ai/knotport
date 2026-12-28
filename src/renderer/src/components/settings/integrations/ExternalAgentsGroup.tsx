// The agents outside Knotport that may use this computer's accounts, each with its own access.
import { Plus } from 'lucide-react'
import { DuotonePlug } from '@/components/icons/duotone-icons'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/EmptyState'
import { NoticeSlot } from '@/components/ui/notice-slot'
import { Skeleton } from '@/components/ui/skeleton'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { ConnectionsUnavailable } from './ConnectionsUnavailable'
import { ExternalAgentRow } from './ExternalAgentRow'
import { INTEGRATION_SETTING_TARGET_IDS } from './integration-setting-targets'
import type { ExternalAgentsState } from './use-external-agents'

export function ExternalAgentsGroup({
  agents,
  remote = false,
  onAttach,
  initiallyOpen
}: {
  agents: ExternalAgentsState
  /** Settings shows another computer, whose agents only its own Knotport attaches. */
  remote?: boolean
  onAttach: () => void
  initiallyOpen?: readonly string[]
}): React.JSX.Element {
  const t = useTranslate()
  const { clients, failed } = agents
  return (
    <SettingsGroup
      id={INTEGRATION_SETTING_TARGET_IDS.externalAgents}
      wrapAction
      title={t('settings.connections.agents.title', 'External agents')}
      description={t(
        'settings.connections.agents.empty',
        'Let Claude Code, Codex or Cursor use the accounts on this computer. Reads work at once; every change waits for your approval here or on your phone. They never see a token.'
      )}
      action={
        remote ? undefined : (
          <Button type="button" variant="ghost" size="xs" className="-mr-1.5" onClick={onAttach}>
            <Plus className="size-3.5" />
            {t('settings.connections.agents.attachAny', 'Attach an agent')}
          </Button>
        )
      }
    >
      {remote || (failed && clients === null) ? (
        <ConnectionsUnavailable remote={remote} />
      ) : clients === null ? (
        <div
          role="status"
          aria-label={t('emptyState.settings.loadingExternalAgents', 'Loading external agents')}
          className="space-y-2 py-2"
        >
          <Skeleton shape="control" className="h-10 w-full" />
          <Skeleton shape="control" className="h-10 w-full" />
        </div>
      ) : (
        <>
          {/* A refused refresh keeps the last list and says so once. */}
          <NoticeSlot open={failed}>
            <p data-settings-row="" role="status" className="py-2.5 text-xs text-muted-foreground">
              {t(
                'emptyState.settings.externalAgentsRefreshFailed',
                'Couldn’t refresh external agents. Showing the last read.'
              )}
            </p>
          </NoticeSlot>
          {clients.length === 0 ? (
            <div className="py-2">
              <EmptyState
                size="card"
                kind="first-use"
                picture={<DuotonePlug size={22} />}
                title={t('emptyState.settings.noExternalAgents', 'No external agents yet')}
              />
            </div>
          ) : (
            clients.map((client) => (
              <ExternalAgentRow
                key={client.id}
                client={client}
                agents={agents}
                initiallyOpen={initiallyOpen?.includes(client.id)}
              />
            ))
          )}
        </>
      )}
    </SettingsGroup>
  )
}
