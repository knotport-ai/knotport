import { Switch } from '@/components/ui/switch'
import { TaskSourceStepRow } from './TaskSourceStepRow'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'

type TaskSourceShowInTasksStepProps = {
  index: number
  providerLabel: string
  visible: boolean
  canHide: boolean
  onToggleVisible: () => void
  description?: string
}

export function getShowInTasksLastProviderHint(t: Translate = translate): string {
  return t(
    'auto.components.settings.TaskSourceShowInTasksStep.lastProviderHint',
    'At least one provider must stay visible in Tasks.'
  )
}

export function getShowInTasksActionLabel(
  visible: boolean,
  canHide: boolean,
  providerLabel: string,
  t: Translate = translate
): string {
  if (visible && !canHide) {
    return t(
      'auto.components.settings.TaskSourceShowInTasksStep.lastProviderAction',
      '{{provider}} is shown in Tasks. At least one provider must stay visible.',
      { provider: providerLabel }
    )
  }
  return visible
    ? t(
        'auto.components.settings.TaskSourceShowInTasksStep.hideProviderAction',
        'Hide {{provider}} from Tasks',
        { provider: providerLabel }
      )
    : t(
        'auto.components.settings.TaskSourceShowInTasksStep.showProviderAction',
        'Show {{provider}} in Tasks',
        { provider: providerLabel }
      )
}

/** The switch names its next action and, when it is the last provider, why it cannot be turned off. */
export function ShowInTasksSwitch({
  providerLabel,
  visible,
  canHide,
  onToggleVisible
}: Pick<
  TaskSourceShowInTasksStepProps,
  'providerLabel' | 'visible' | 'canHide' | 'onToggleVisible'
>): React.JSX.Element {
  const t = useTranslate()
  const locked = visible && !canHide
  return (
    <Switch
      checked={visible}
      // Keep the last visible provider keyboard-focusable so its lock reason remains discoverable.
      aria-disabled={locked}
      aria-label={getShowInTasksActionLabel(visible, canHide, providerLabel, t)}
      title={locked ? getShowInTasksLastProviderHint(t) : undefined}
      onCheckedChange={locked ? undefined : onToggleVisible}
    />
  )
}

export function TaskSourceShowInTasksStep({
  index,
  providerLabel,
  visible,
  canHide,
  onToggleVisible,
  description
}: TaskSourceShowInTasksStepProps): React.JSX.Element {
  const t = useTranslate()
  const locked = visible && !canHide

  return (
    <TaskSourceStepRow
      index={index}
      state={visible ? 'done' : 'pending'}
      title={t('auto.components.settings.TaskSourceShowInTasksStep.8f0bb9edf3', 'Show in tasks')}
      description={
        description ??
        t(
          'auto.components.settings.TaskSourceShowInTasksStep.description',
          'Include this provider in the Tasks source picker and sidebar shortcuts.'
        )
      }
      action={
        <ShowInTasksSwitch
          providerLabel={providerLabel}
          visible={visible}
          canHide={canHide}
          onToggleVisible={onToggleVisible}
        />
      }
    >
      {locked ? (
        <p className="text-[11px] text-muted-foreground">{getShowInTasksLastProviderHint(t)}</p>
      ) : null}
    </TaskSourceStepRow>
  )
}
