// Who uses one account, and what each may do there: bots first, then the agents outside Knotport.
import { useId } from 'react'
import { BotContextPermissionMenu } from '@/components/bots/context-access/BotContextPermissionMenu'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { isAppleSource } from '../../../../../shared/bots/apple-events'
import type { ConnectionPrincipal } from '../../../../../shared/connections/connection-views'
import { connectorsOfAccount } from '../../../../../shared/connections/connection-views'
import type { BotConnectorPermissionMode } from '../../../../../shared/context-adapters/types'
import {
  connectionServiceName,
  googleServiceName,
  permissionModeName,
  refusedModes
} from './connection-names'
import { usageNote, type UsageAccount, type UsageLine } from './connections-usage-rows'
import { useGitHubAccess } from './GitHubAccess'
import { ConnectionAgentIcon, ConnectionBotIcon, PrincipalTierLine } from './PrincipalTierLine'
import { accessKey, type AccessChange, type AccountUsageState } from './use-account-usage'

export type AttachableAgent = { agent: string; label: string }

type LineProps = {
  line: UsageLine
  accountCount: number
  signedOut: boolean
  pending: ReadonlySet<string>
  onChange: (change: AccessChange) => void
}

function UsageMatrixLine({
  line,
  accountCount,
  signedOut,
  pending,
  onChange
}: LineProps): React.JSX.Element {
  const t = useTranslate()
  const { principal, cells } = line
  const wide = cells.length > 1
  const isPending = (connectorId: string): boolean =>
    pending.has(accessKey({ principal, connectorId }))
  const github = cells.find(({ connectorId }) => connectorId === 'github')?.access ?? null
  const {
    pick: pickGitHub,
    limit,
    field
  } = useGitHubAccess({
    name: principal.label,
    grant: github,
    saving: isPending('github'),
    onChange: (mode, allowedRepos) =>
      onChange({
        principal,
        connectorId: 'github',
        mode,
        ...(allowedRepos ? { allowedRepos } : {})
      })
  })
  const pick = (connectorId: string, mode: BotConnectorPermissionMode): void => {
    if (connectorId === 'github') {
      pickGitHub(mode)
    } else {
      onChange({ principal, connectorId, mode })
    }
  }
  const menu = (connectorId: string, access: ConnectionPrincipal): React.JSX.Element => {
    const service = connectionServiceName(connectorId, t)
    return (
      <BotContextPermissionMenu
        quiet
        connectorName={service}
        label={t('settings.connections.usage.accessLabel', '{{name}} access to {{connector}}', {
          name: principal.label,
          connector: service
        })}
        value={access.mode}
        refused={refusedModes(connectorId, principal.type, t)}
        disabled={signedOut || access.yieldedTo !== undefined}
        saving={isPending(connectorId)}
        onChange={(mode) => pick(connectorId, mode)}
      />
    )
  }
  const modes = cells.flatMap(({ connectorId, access }) =>
    access
      ? [
          wide
            ? `${googleServiceName(connectorId, t)} ${permissionModeName(access.mode, t)}`
            : permissionModeName(access.mode, t)
        ]
      : []
  )
  const [only] = cells
  const text =
    usageNote(line, accountCount, signedOut, t) ??
    (only && isAppleSource(only.connectorId) && only.access?.mode !== 'off'
      ? t('settings.connections.apple.alwaysAsks', 'This Mac asks before each change')
      : null)
  return (
    <PrincipalTierLine
      label={[principal.label, ...modes].join(', ')}
      icon={
        principal.type === 'bot' ? (
          <ConnectionBotIcon botId={principal.id} />
        ) : (
          <ConnectionAgentIcon agent={principal.agent} />
        )
      }
      name={principal.label}
      wide={wide}
      note={
        limit ? (
          <span className="inline-flex flex-wrap items-center justify-end gap-1">
            {text}
            {limit}
          </span>
        ) : (
          text
        )
      }
      access={
        wide ? (
          <div className="pl-[30px] @xl/usage:grid @xl/usage:grid-cols-3 @xl/usage:gap-1 @xl/usage:pl-0">
            {cells.map(({ connectorId, access }) => (
              <div
                key={connectorId}
                data-usage-cell=""
                className="flex min-h-8 min-w-0 items-center justify-between gap-3 @xl/usage:justify-end"
              >
                <span aria-hidden className="text-xs text-muted-foreground @xl/usage:hidden">
                  {googleServiceName(connectorId, t)}
                </span>
                {access ? (
                  menu(connectorId, access)
                ) : (
                  <span className="py-1.5 text-right text-xs text-muted-foreground">
                    {t('settings.connections.usage.otherAccount', 'Another account')}
                  </span>
                )}
              </div>
            ))}
          </div>
        ) : only?.access ? (
          menu(only.connectorId, only.access)
        ) : null
      }
    >
      {field}
    </PrincipalTierLine>
  )
}

function UsageHeading({
  id,
  children,
  connectors
}: {
  id: string
  children: string
  connectors: readonly string[]
}): React.JSX.Element {
  const t = useTranslate()
  const wide = connectors.length > 1
  return (
    <div
      className={cn(
        'mt-2 mb-1 text-xs text-muted-foreground',
        wide &&
          '@xl/usage:grid @xl/usage:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] @xl/usage:gap-x-3'
      )}
    >
      <h5 id={id} className="font-medium">
        {children}
      </h5>
      {wide ? (
        <div aria-hidden className="hidden grid-cols-3 gap-1 @xl/usage:grid">
          {connectors.map((connectorId) => (
            <span key={connectorId} className="text-right">
              {googleServiceName(connectorId, t)}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  )
}

export function AccountUsageMatrix({
  account,
  lines,
  accountCount,
  signedOut = false,
  attachable,
  usage,
  onAttach
}: {
  account: UsageAccount
  lines: readonly UsageLine[]
  /** How many accounts of this service are signed in here. */
  accountCount: number
  signedOut?: boolean
  attachable: readonly AttachableAgent[]
  usage: Pick<AccountUsageState, 'pending' | 'change'>
  onAttach: (agent: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const connectors = connectorsOfAccount(account.connectorId)
  const bots = lines.filter(({ principal }) => principal.type === 'bot')
  const agents = lines.filter(({ principal }) => principal.type === 'external_client')
  if (lines.length === 0 && attachable.length === 0) {
    return (
      <p className="py-1.5 text-xs text-muted-foreground">
        {t('settings.connections.usage.none', 'No bot or agent uses this account yet.')}
      </p>
    )
  }
  const lineOf = (line: UsageLine): React.JSX.Element => (
    <UsageMatrixLine
      key={line.key}
      line={line}
      accountCount={accountCount}
      signedOut={signedOut}
      pending={usage.pending}
      onChange={(change) => void usage.change(change)}
    />
  )
  return (
    <div className="@container/usage">
      {bots.length > 0 ? (
        <>
          <UsageHeading id={`${id}-bots`} connectors={connectors}>
            {t('settings.connections.usage.botsHeading', 'Bots')}
          </UsageHeading>
          <ul role="list" aria-labelledby={`${id}-bots`}>
            {bots.map(lineOf)}
          </ul>
        </>
      ) : null}
      {agents.length > 0 || attachable.length > 0 ? (
        <>
          <UsageHeading id={`${id}-agents`} connectors={bots.length > 0 ? ['agents'] : connectors}>
            {t('settings.connections.usage.agentsHeading', 'Agents')}
          </UsageHeading>
          <ul role="list" aria-labelledby={`${id}-agents`}>
            {agents.map(lineOf)}
            {attachable.map(({ agent, label }) => {
              const absent = t('settings.connections.usage.notAttached', 'Not attached')
              return (
                <PrincipalTierLine
                  key={agent}
                  label={`${label}, ${absent}`}
                  icon={<ConnectionAgentIcon agent={agent} />}
                  name={label}
                  access={
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      className="-mr-2"
                      aria-label={t('settings.connections.agents.attachNamed', 'Attach {{name}}', {
                        name: label
                      })}
                      onClick={() => onAttach(agent)}
                    >
                      {t('settings.connections.agents.attach', 'Attach')}
                    </Button>
                  }
                />
              )
            })}
          </ul>
        </>
      ) : null}
    </div>
  )
}
