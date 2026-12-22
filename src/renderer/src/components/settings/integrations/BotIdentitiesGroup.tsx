// Sign-ins that belong to one bot. They are managed on the bot's own page; this only lists them.
import { openBotConnectorsTab } from '@/components/bots/bot-settings-open'
import { Button } from '@/components/ui/button'
import { StatusBadge } from '@/components/ui/status-badge'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import type {
  AccountUsage,
  BotIdentities,
  BotIdentity
} from '../../../../../shared/connections/connection-views'
import { IntegrationIconBadge } from '../../integrations/presentation/IntegrationIconBadge'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { ConnectionRow } from './ConnectionRow'
import { INTEGRATION_SETTING_TARGET_IDS } from './integration-setting-targets'
import { ConnectionBotIcon } from './PrincipalTierLine'

/** How many signed-in accounts of this computer the bot also uses. */
export function sharedAccountCount(usage: readonly AccountUsage[], botId: string): number {
  const accounts = usage
    .filter(
      ({ accountId, principals }) =>
        accountId !== '' &&
        principals.some(({ id, type, mode }) => type === 'bot' && id === botId && mode !== 'off')
    )
    .map(({ accountId, connectorId }) =>
      // Google's three services are one account.
      connectorId.startsWith('google_') ? `gmail:${accountId}` : `${connectorId}:${accountId}`
    )
  return new Set(accounts).size
}

function IdentityLine({
  botId,
  botName,
  identity
}: {
  botId: string
  botName: string
  identity: BotIdentity
}): React.JSX.Element {
  const t = useTranslate()
  const bot = useBots().find((entry) => entry.id === botId)
  const name = [identity.app, identity.label].filter(Boolean).join(' · ')
  return (
    <li className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1 py-1">
      <IntegrationIconBadge
        bare
        id={identity.kind === 'app' ? identity.key.slice(4) : identity.kind}
      />
      <span className="min-w-0 flex-1 basis-40 truncate text-sm text-foreground" title={name}>
        {name}
      </span>
      <StatusBadge tone={identity.status === 'connected' ? 'success' : 'error'}>
        {identity.status === 'connected'
          ? t('settings.contextConnectors.status.connected', 'Connected')
          : t('settings.connections.identities.signIn', 'Needs sign-in')}
      </StatusBadge>
      {bot ? (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-label={t(
            'settings.connections.identities.manageNamed',
            'Manage {{app}} of {{bot}}',
            {
              app: identity.app,
              bot: botName
            }
          )}
          onClick={() => openBotConnectorsTab(bot, identity.key)}
        >
          {t('settings.connections.identities.manage', 'Manage')}
        </Button>
      ) : null}
    </li>
  )
}

export function BotIdentitiesGroup({
  bots,
  usage,
  hint
}: {
  /** Null until the host answers. */
  bots: readonly BotIdentities[] | null
  usage: readonly AccountUsage[]
  hint?: React.ReactNode
}): React.JSX.Element | null {
  const t = useTranslate()
  if (bots === null) {
    return null
  }
  const own = bots.filter(({ identities }) => identities.length > 0)
  return (
    <SettingsGroup
      id={INTEGRATION_SETTING_TARGET_IDS.botIdentities}
      title={t('settings.connections.identities.title', 'Bot identities')}
      description={t(
        'settings.connections.identities.description',
        'Belongs to one bot. Not shared with other bots, agents or your terminal.'
      )}
    >
      {hint}
      {own.length === 0 ? (
        <p data-settings-row="" className="py-3.5 text-sm text-badge-neutral">
          {t(
            'settings.connections.identities.empty',
            'Every bot uses the accounts shared from this computer.'
          )}
        </p>
      ) : (
        own.map(({ botId, name, identities }) => {
          const shared = sharedAccountCount(usage, botId)
          return (
            <ConnectionRow
              key={botId}
              icon={<ConnectionBotIcon botId={botId} />}
              name={name}
              detail={
                shared > 0
                  ? t(
                      'settings.connections.identities.alsoShared',
                      'Also uses {{count}} shared accounts',
                      { count: shared, defaultValue_one: 'Also uses {{count}} shared account' }
                    )
                  : null
              }
              footer={
                <ul role="list" className="pt-1 pl-8">
                  {identities.map((identity) => (
                    <IdentityLine
                      key={identity.key}
                      botId={botId}
                      botName={name}
                      identity={identity}
                    />
                  ))}
                </ul>
              }
            />
          )
        })
      )}
    </SettingsGroup>
  )
}
