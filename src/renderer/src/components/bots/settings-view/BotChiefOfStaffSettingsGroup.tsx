import React from 'react'
import { Crown } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot, BotChiefOfStaffConfig } from '../../../../../shared/bot-types'
import {
  DEFAULT_CHIEF_OF_STAFF_CONFIG,
  DISABLED_CHIEF_OF_STAFF_CONFIG,
  type ChiefOfStaffScope
} from '../../../../../shared/bots/chief-of-staff-policy'
import type { BotUpdateParams } from '../../../../../shared/rpc-contract/bots-params'
import { SettingsInsetGroup, SettingsInsetRow } from './BotSettingsRows'

type Update = (updates: BotUpdateParams['updates']) => Promise<Bot | null>

function CompactSwitch(props: React.ComponentProps<typeof Switch>): React.JSX.Element {
  return <Switch {...props} size="compact" className="after:absolute after:-inset-2" />
}

export function BotChiefOfStaffSettingsGroup({
  bot,
  update
}: {
  bot: Bot
  update: Update
}): React.JSX.Element {
  const t = useTranslate()
  const config: BotChiefOfStaffConfig = bot.chiefOfStaff ?? DISABLED_CHIEF_OF_STAFF_CONFIG
  const enabled = config.enabled === true

  const toggleEnabled = (): void => {
    const next: BotChiefOfStaffConfig = enabled
      ? { ...config, enabled: false }
      : {
          ...DEFAULT_CHIEF_OF_STAFF_CONFIG,
          ...(bot.chiefOfStaff ? { scopes: { ...bot.chiefOfStaff.scopes } } : {}),
          enabled: true,
          proactiveReadOnly: bot.chiefOfStaff?.proactiveReadOnly ?? true
        }
    void update({ chiefOfStaff: next })
  }

  const toggleScope = (scope: ChiefOfStaffScope): void => {
    const next: BotChiefOfStaffConfig = {
      ...config,
      enabled: true,
      proactiveReadOnly: config.proactiveReadOnly ?? true,
      scopes: {
        ...config.scopes,
        [scope]: !config.scopes[scope]
      }
    }
    void update({ chiefOfStaff: next })
  }

  const scopeRows: { key: ChiefOfStaffScope; title: string; detail: string }[] = [
    {
      key: 'bots',
      title: t('settings.bots.chiefOfStaff.scopes.bots', 'All bots & items'),
      detail: t(
        'settings.bots.chiefOfStaff.scopes.botsDetail',
        'Read bot statuses, open items, questions, and worker runs.'
      )
    },
    {
      key: 'sessions',
      title: t('settings.bots.chiefOfStaff.scopes.sessions', 'All sessions'),
      detail: t(
        'settings.bots.chiefOfStaff.scopes.sessionsDetail',
        'Search and inspect recent session summaries across bots, workspaces, and chats.'
      )
    },
    {
      key: 'activity',
      title: t('settings.bots.chiefOfStaff.scopes.activity', 'Activity & approvals'),
      detail: t(
        'settings.bots.chiefOfStaff.scopes.activityDetail',
        'Read unified activity, pending write approvals, and automation failures.'
      )
    },
    {
      key: 'connectors',
      title: t('settings.bots.chiefOfStaff.scopes.connectors', 'Connectors (read-only)'),
      detail: t(
        'settings.bots.chiefOfStaff.scopes.connectorsDetail',
        'Read delta updates from connected services without performing external writes.'
      )
    },
    {
      key: 'delegate',
      title: t('settings.bots.chiefOfStaff.scopes.delegate', 'Delegate to bots'),
      detail: t(
        'settings.bots.chiefOfStaff.scopes.delegateDetail',
        'Dispatch tracked handoffs and questions to specialist bots.'
      )
    }
  ]

  const enableLabel = t('settings.bots.chiefOfStaff.enable', 'Enable Chief of Staff')

  return (
    <SettingsInsetGroup
      title={t('settings.bots.chiefOfStaff.title', 'Chief of Staff access')}
      foot={t(
        'settings.bots.chiefOfStaff.footer',
        'Owner-only access. External peers, shared groups, and webhooks are always denied, and external writes require approval.'
      )}
    >
      <SettingsInsetRow
        icon={<Crown />}
        title={enableLabel}
        detail={t(
          'settings.bots.chiefOfStaff.enableDetail',
          'Grant cross-bot visibility and executive coordination for owner turns.'
        )}
        wrapDetail
        end={
          <CompactSwitch
            checked={enabled}
            aria-label={enableLabel}
            onCheckedChange={toggleEnabled}
          />
        }
      />
      {enabled
        ? scopeRows.map((row) => (
            <SettingsInsetRow
              key={row.key}
              title={row.title}
              detail={row.detail}
              wrapDetail
              end={
                <CompactSwitch
                  checked={config.scopes[row.key]}
                  aria-label={row.title}
                  onCheckedChange={() => toggleScope(row.key)}
                />
              }
            />
          ))
        : null}
    </SettingsInsetGroup>
  )
}
