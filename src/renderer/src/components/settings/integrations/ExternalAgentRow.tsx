// One attached agent: when it last asked for something, and its access to each group of tools.
import { useState } from 'react'
import { FileCode2, Pencil, Unlink } from 'lucide-react'
import { toast } from 'sonner'
import { BotContextPermissionMenu } from '@/components/bots/context-access/BotContextPermissionMenu'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { errorMessage } from '../../../../../shared/errors/error-message'
import type {
  HubClientEntry,
  HubClientGroupView,
  HubClientView
} from '../../../../../shared/mcp-hub/hub-client-views'
import { mcpAgentLabel } from '../mcp-servers/mcp-server-words'
import { ConnectionRow } from './ConnectionRow'
import { connectionServiceName, permissionModeName, refusedModes } from './connection-names'
import { useGitHubAccess } from './GitHubAccess'
import { ConnectionAgentIcon, PrincipalTierLine } from './PrincipalTierLine'
import { AgentSetupEntryDialog } from './SetupEntry'
import { timeAgo } from './time-ago'
import { groupKey, type ExternalAgentsState } from './use-external-agents'

function GroupLine({
  client,
  view,
  agents
}: {
  client: HubClientView
  view: HubClientGroupView
  agents: ExternalAgentsState
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const confirm = useConfirmationDialog()
  const { group, own } = view
  const yielding = own !== undefined && !own.managed
  const service =
    group === 'host_mcp'
      ? t('settings.connections.agents.sharedServers', 'Shared MCP servers')
      : connectionServiceName(group, t)
  const agentName = mcpAgentLabel(client.agent)
  const saving = agents.pending.has(groupKey(client.id, group))
  const { pick, field } = useGitHubAccess({
    name: client.label,
    grant: group === 'github' ? view : null,
    saving,
    onChange: (mode, allowedRepos) =>
      agents.setAccess(client, group, { mode, ...(allowedRepos ? { allowedRepos } : {}) })
  })

  const serve = async (): Promise<void> => {
    const agreed = await confirm({
      title: t('settings.connections.agents.serveTitle', 'Serve {{group}} through Knotport?', {
        group: service
      }),
      description: t(
        'settings.connections.agents.serveNote',
        '{{agent}} will see two sets of {{group}} tools unless you turn its own server off there. Knotport won’t change it.',
        { agent: agentName, group: service }
      ),
      confirmLabel: t('settings.connections.agents.serve', 'Serve through Knotport')
    })
    if (agreed) {
      agents.setManaged(client, group, true)
    }
  }

  const note = (): React.ReactNode => {
    if (own) {
      return (
        <span className="inline-flex max-w-full flex-wrap items-center gap-x-1 @md/usage:justify-end">
          <span className="min-w-0 wrap-anywhere">
            {yielding
              ? t('settings.connections.usage.yielding', 'Yielding to its own “{{name}}”', {
                  name: own.to.name
                })
              : t('settings.connections.agents.served', 'Served through Knotport')}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={saving}
            onClick={() => (yielding ? void serve() : agents.setManaged(client, group, false))}
          >
            {yielding
              ? t('settings.connections.agents.serve', 'Serve through Knotport')
              : t('settings.connections.agents.yieldAgain', 'Yield again')}
          </Button>
        </span>
      )
    }
    if (group === 'host_mcp') {
      const names = view.mcpServers ?? []
      if (view.mode !== 'off' && view.mcpServers === undefined) {
        return t('settings.connections.agents.everyServer', 'Every server on Knotport’s list')
      }
      return names.length > 0
        ? new Intl.ListFormat(locale, { type: 'conjunction' }).format(names)
        : t('settings.connections.agents.noServers', 'None')
    }
    if (view.allowedRepos?.length) {
      return t('settings.connections.usage.repositories', '{{count}} repositories', {
        count: view.allowedRepos.length,
        defaultValue_one: '{{count}} repository'
      })
    }
    return view.isDefault ? t('settings.connections.usage.default', 'Default') : null
  }

  return (
    <PrincipalTierLine
      label={`${service}, ${permissionModeName(view.mode, t)}`}
      name={service}
      note={note()}
      access={
        <div className="min-w-0">
          <BotContextPermissionMenu
            quiet
            connectorName={service}
            label={t('settings.connections.usage.accessLabel', '{{name}} access to {{connector}}', {
              name: client.label,
              connector: service
            })}
            value={view.mode}
            refused={refusedModes(group, 'external_client', t)}
            disabled={yielding}
            saving={saving}
            onChange={(mode) =>
              group === 'github' ? pick(mode) : agents.setAccess(client, group, { mode })
            }
          />
        </div>
      }
    >
      {field}
    </PrincipalTierLine>
  )
}

export function ExternalAgentRow({
  client,
  agents,
  initiallyOpen = false
}: {
  client: HubClientView
  agents: ExternalAgentsState
  initiallyOpen?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const confirm = useConfirmationDialog()
  const [open, setOpen] = useState(initiallyOpen)
  const [entry, setEntry] = useState<HubClientEntry | null>(null)

  const rename = (): void => {
    void confirm({
      title: t('settings.connections.agents.renameTitle', 'Rename {{name}}', {
        name: client.label
      }),
      confirmLabel: t('settings.connections.agents.renameConfirm', 'Rename'),
      fields: {
        inputs: [
          {
            id: 'label',
            label: t('settings.connections.agents.name', 'Name'),
            defaultValue: client.label
          }
        ],
        onConfirmed: ({ label }) => {
          const name = label?.trim()
          if (name && name !== client.label) {
            agents.rename(client, name)
          }
        }
      }
    })
  }

  const showEntry = (): void => {
    agents.entry(client.id).then(setEntry, (error: unknown) => toast.error(errorMessage(error)))
  }

  const detach = async (): Promise<void> => {
    const file = client.file ?? t('settings.connections.agents.itsFile', 'its MCP file')
    const agreed = await confirm({
      title: t('settings.connections.agents.detachTitle', 'Detach {{name}}?', {
        name: client.label
      }),
      description: t(
        'settings.connections.agents.detachNote',
        'Removes Knotport’s entry from {{file}} and stops {{name}} from using your accounts. Nothing else in that file changes.',
        { file, name: client.label }
      ),
      confirmLabel: t('settings.connections.agents.detachConfirm', 'Detach'),
      confirmVariant: 'destructive'
    })
    if (!agreed) {
      return
    }
    const answer = await agents.detach(client.id)
    if (answer.entry !== 'edited') {
      return
    }
    // Its access has ended either way; only the owner decides about text they changed.
    const removes = await confirm({
      title: t('settings.connections.agents.editedTitle', 'Remove the entry you changed?'),
      description: t(
        'settings.connections.agents.editedNote',
        '{{name}} can no longer use your accounts. You changed Knotport’s entry in {{file}}, so it was left as it is.',
        { file, name: client.label }
      ),
      confirmLabel: t('settings.connections.agents.editedRemove', 'Remove it anyway'),
      cancelLabel: t('settings.connections.agents.editedLeave', 'Leave the file')
    })
    if (removes) {
      await agents.detach(client.id, true)
    }
  }

  return (
    <>
      <ConnectionRow
        icon={<ConnectionAgentIcon agent={client.agent} />}
        name={client.label}
        detail={
          client.transport === 'http'
            ? t('settings.connections.agents.http', 'Local HTTP')
            : t('settings.connections.agents.stdio', 'Command line')
        }
        summary={
          client.lastSeenAt === null
            ? t('settings.connections.agents.neverUsed', 'Not used yet')
            : t('settings.connections.agents.lastUsed', 'Last used: {{when}}', {
                when: timeAgo(client.lastSeenAt, t)
              })
        }
        menuItems={
          <>
            <DropdownMenuItem onSelect={rename}>
              <Pencil />
              {t('settings.connections.agents.rename', 'Rename…')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={showEntry}>
              <FileCode2 />
              {t('settings.connections.agents.showEntry', 'Show setup entry')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              onSelect={() =>
                void detach().catch((error: unknown) => toast.error(errorMessage(error)))
              }
            >
              <Unlink />
              {t('settings.connections.agents.detach', 'Detach…')}
            </DropdownMenuItem>
          </>
        }
        open={open}
        onOpenChange={setOpen}
      >
        <ul role="list" className="@container/usage" aria-label={client.label}>
          {client.groups.map((view) => (
            <GroupLine key={view.group} client={client} view={view} agents={agents} />
          ))}
        </ul>
      </ConnectionRow>
      {entry ? (
        <AgentSetupEntryDialog label={client.label} entry={entry} onClose={() => setEntry(null)} />
      ) : null}
    </>
  )
}
