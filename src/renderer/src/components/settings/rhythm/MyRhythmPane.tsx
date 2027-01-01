import { useState } from 'react'
import { toast } from 'sonner'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/EmptyState'
import { SkeletonLine } from '@/components/ui/skeleton'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import {
  readAttentionSettings,
  type AttentionSettings
} from '../../../../../shared/attention/attention-settings'
import type { AttentionView } from '../../../../../shared/attention/attention-view'
import { isColdStart } from '../../../../../shared/attention/rhythm-profile'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { SettingsRow, SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import { SettingsConditional } from '../section-layout/SettingsConditional'
import { SettingsAsyncRows } from '../section-layout/SettingsAsyncRows'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { learnedFrom, clockLabel, previewLine } from './rhythm-copy'
import { RhythmDoNotDisturb } from './RhythmDoNotDisturb'
import { RhythmHours, RhythmNights } from './RhythmFindings'
import { RhythmLetThrough } from './RhythmLetThrough'
import { useAttentionView } from './use-attention-view'

type MyRhythmPaneProps = {
  settings: Pick<GlobalSettings, 'attention'>
  updateSettings: (updates: Partial<GlobalSettings>) => void | Promise<void>
}

/** What waits now, with the way to have it at once. */
function WaitingAlerts({ waiting }: Pick<AttentionView, 'waiting'>): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const [busy, setBusy] = useState(false)
  const latest = waiting.reduce((last, { releaseAt }) => Math.max(last, releaseAt), 0)
  return (
    <SettingsRow
      label={t('settings.rhythm.waiting', '{{count}} alerts are waiting', {
        count: waiting.length,
        defaultValue_one: '{{count}} alert is waiting'
      })}
      description={t('settings.rhythm.waitingDetail', 'They arrive by {{time}} at the latest.', {
        time: clockLabel(latest, locale)
      })}
      control={
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => {
            setBusy(true)
            void window.api.attention
              .deliverNow()
              .catch(() =>
                toast.error(
                  t('settings.rhythm.deliverFailed', 'Could not show what waits. Try again.')
                )
              )
              .finally(() => setBusy(false))
          }}
        >
          {t('settings.rhythm.deliverNow', 'Deliver now')}
        </Button>
      }
    />
  )
}

/** Settings › My rhythm: what was learned, what it would change, and every choice about it. */
export function MyRhythmPane({ settings, updateSettings }: MyRhythmPaneProps): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const confirm = useConfirmationDialog()
  const choices = readAttentionSettings(settings.attention)
  const { data: view, loaded, error, refreshing, refresh } = useAttentionView(choices)
  const change = (changed: Partial<AttentionSettings>): void => {
    void updateSettings({ attention: { ...choices, ...changed } })
  }
  const failed = !loaded && error !== null
  const profile = view && !isColdStart(view.profile) ? view.profile : null

  const forget = async (): Promise<void> => {
    const accepted = await confirm({
      title: t('settings.rhythm.forgetTitle', 'Forget everything learned?'),
      description: t(
        'settings.rhythm.forgetConfirm',
        'Your nights, your hours and the count of past alerts are deleted from this computer. Learning starts over from now, and alerts that wait still reach you.'
      ),
      confirmLabel: t('settings.rhythm.forgetAction', 'Forget'),
      confirmVariant: 'destructive'
    })
    if (!accepted) {
      return
    }
    try {
      await window.api.attention.forget()
      toast.success(t('settings.rhythm.forgotten', 'Everything learned was deleted.'))
    } catch {
      toast.error(t('settings.rhythm.forgetFailed', 'Could not delete it. Try again.'))
    }
  }

  return (
    <>
      <SettingsGroup title={t('settings.rhythm.alertsTitle', 'When alerts wait')}>
        <SettingsSwitchRow
          label={t('settings.rhythm.holding', 'Hold alerts while I sleep')}
          description={t(
            'settings.rhythm.holdingDetail',
            'They arrive as one card when you are back. Requests for approval never wait, and an alert with a deadline still comes an hour before it. Nothing waits while you use this computer.'
          )}
          checked={choices.holding}
          onChange={() => change({ holding: !choices.holding })}
        />
        <SettingsRow
          label={
            choices.holding
              ? t('settings.rhythm.previewOn', 'What this changes')
              : t('settings.rhythm.previewOff', 'What this would have changed')
          }
          description={
            view ? (
              previewLine(view, t)
            ) : failed ? (
              t('settings.rhythm.previewFailed', 'Past alerts could not be read.')
            ) : (
              <SkeletonLine width={256} />
            )
          }
          control={null}
        />
        <RhythmDoNotDisturb
          until={choices.doNotDisturbUntil}
          onChange={(doNotDisturbUntil) => change({ doNotDisturbUntil })}
        />
        <SettingsConditional open={Boolean(view?.waiting.length)}>
          {view?.waiting.length ? <WaitingAlerts waiting={view.waiting} /> : null}
        </SettingsConditional>
        <RhythmLetThrough
          chosen={choices.letThrough}
          onChange={(letThrough) => change({ letThrough })}
        />
      </SettingsGroup>

      <SettingsGroup
        title={t('settings.rhythm.nightsTitle', 'Your nights')}
        description={
          view ? learnedFrom(view, locale, t) : failed ? undefined : <SkeletonLine width={224} />
        }
      >
        {failed ? (
          <EmptyState
            size="row"
            kind="failed"
            flush
            title={t('settings.rhythm.loadFailed', 'Could not read what was learned')}
            primaryAction={{ retry: true, busy: refreshing, onClick: () => void refresh() }}
          />
        ) : (
          <SettingsAsyncRows
            list="my-rhythm"
            loaded={loaded}
            rowCount={profile ? 2 : 0}
            defaultRowCount={2}
            loadingLabel={t('settings.rhythm.loading', 'Reading what was learned')}
          >
            {profile ? <RhythmNights sleep={profile.sleep} /> : null}
          </SettingsAsyncRows>
        )}
      </SettingsGroup>

      {profile ? (
        <SettingsGroup
          title={t('settings.rhythm.hoursTitle', 'Your hours')}
          description={t('settings.rhythm.hoursDetail', 'Only shown. No alert waits for these.')}
        >
          <RhythmHours {...profile} />
        </SettingsGroup>
      ) : null}

      <SettingsGroup title={t('settings.rhythm.sourcesTitle', 'What it learns from')}>
        <SettingsSwitchRow
          label={t('settings.rhythm.learning', 'Learn my rhythm')}
          description={t(
            'settings.rhythm.learningDetail',
            'Uses the times you wrote, answered and decided on this computer, never the words. Nothing it learns leaves this computer. When off, it keeps what it knows and learns nothing new; turned on again, it catches up on the time between.'
          )}
          checked={choices.learning}
          onChange={() => change({ learning: !choices.learning })}
        />
        <SettingsSwitchRow
          label={t('settings.rhythm.presence', 'Record when this computer is in use')}
          description={t(
            'settings.rhythm.presenceDetail',
            'Notes each quarter hour you used it, and whether you were away when an alert came. Turning this off deletes both.'
          )}
          checked={choices.presenceHistory}
          disabled={!choices.learning}
          onChange={() => change({ presenceHistory: !choices.presenceHistory })}
        />
        <SettingsRow
          label={t('settings.rhythm.forget', 'Forget everything learned')}
          description={t(
            'settings.rhythm.forgetDetail',
            'Deletes it from this computer and starts over from now.'
          )}
          control={
            <Button type="button" variant="outline" size="sm" onClick={() => void forget()}>
              {t('settings.rhythm.forgetAction', 'Forget')}
            </Button>
          }
        />
      </SettingsGroup>
    </>
  )
}
