import { useState } from 'react'
import { Toggle } from '@/components/ui/toggle'
import { useTranslate } from '@/i18n/use-translate'
import type { SessionOptionDescriptor } from '../../../../../../../shared/native-chat/input/native-chat-session-options'
import {
  nativeChatSessionChoiceLabel,
  nativeChatSessionChoiceShortLabel,
  nativeChatSessionOptionDisabledReason,
  nativeChatSessionOptionLabel
} from '../../../../../../../shared/native-chat/input/session-options/native-chat-session-option-labels'
import { sayNativeChatSessionOptionTranslated as say } from './native-chat-session-option-labels-text'
import { NativeChatSessionOptionWriteGroup } from './NativeChatSessionOptionWriteGroup'
import { NativeChatEffortSlider } from './NativeChatEffortSlider'
import { TEXT_ACTION_DEFAULT_MODEL } from '../../../../../../../shared/agent-launch/picker/agent-launch-picker-text-action'
import {
  ARGUMENTS_EFFORT,
  effortLevelUnderUltracode,
  effortSliderLevels,
  hasSwitchableUltracodeDescriptor,
  isSwitchableEffortDescriptor,
  ULTRACODE_EFFORT
} from './native-chat-effort-levels'

type EffortPartProps = {
  descriptor: SessionOptionDescriptor
  busy: boolean
  onSet: (value: string) => void
}

/** The effort choices, and the level Ultracode runs over: the last one picked while it was off. */
function useEffortLevels(descriptor: SessionOptionDescriptor | undefined) {
  const kind = descriptor?.kind.type === 'select' ? descriptor.kind : undefined
  const current = kind?.currentValue
  const { stops, ultracode } = effortSliderLevels(kind?.choices ?? [])
  const ultracodeOn = current === ULTRACODE_EFFORT
  const [remembered, setRemembered] = useState(current)
  if (current !== undefined && !ultracodeOn && current !== remembered) {
    setRemembered(current)
  }
  return {
    stops,
    ultracode,
    ultracodeOn,
    level: ultracodeOn ? effortLevelUnderUltracode(stops, remembered) : current
  }
}

/**
 * The effort slider's row. It keeps one height for every model: without levels to pick, the track stays
 * in place and says why.
 */
export function NativeChatEffortDock({
  descriptor,
  busy,
  inactive,
  loading,
  onSet
}: Omit<EffortPartProps, 'descriptor'> & {
  descriptor: SessionOptionDescriptor | undefined
  /** The picker shows something else for now (a search over every agent). */
  inactive?: boolean
  /** The model list, and so its levels, is still on the way. */
  loading?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const { stops, ultracodeOn, level } = useEffortLevels(descriptor)
  const switchable = descriptor !== undefined && isSwitchableEffortDescriptor(descriptor)
  const ownedByArguments =
    descriptor?.kind.type === 'select' && descriptor.kind.currentValue === ARGUMENTS_EFFORT
  const reason =
    descriptor && !descriptor.settable
      ? nativeChatSessionOptionDisabledReason(descriptor.disabledReason, say)
      : null
  const note = ownedByArguments
    ? t('agentPicker.setByArguments', 'Set by your Arguments')
    : (reason ??
      (loading || stops.length > 1
        ? undefined
        : t('agentPicker.effortNotConfigurable', 'Not configurable for this model')))
  return (
    <NativeChatSessionOptionWriteGroup busy={busy} className="flex min-w-0 flex-1">
      <div data-option-id={descriptor?.id} className="flex min-w-0 flex-1">
        <NativeChatEffortSlider
          stops={stops.map((choice) => ({
            value: choice.value,
            label: nativeChatSessionChoiceShortLabel(choice, say, descriptor?.id),
            name: nativeChatSessionChoiceLabel(choice, say, descriptor?.id)
          }))}
          value={level ?? stops.find((stop) => stop.value === TEXT_ACTION_DEFAULT_MODEL)?.value}
          onValueChange={onSet}
          ariaLabel={descriptor ? nativeChatSessionOptionLabel(descriptor, say) : say('effort')}
          disabled={!switchable || inactive}
          note={note}
          dimmed={ultracodeOn}
          busy={busy}
        />
      </div>
    </NativeChatSessionOptionWriteGroup>
  )
}

/** Ultracode as its own chip: a mode over the effort level, not a stop on the slider. */
export function NativeChatUltracodeToggle({
  descriptor,
  busy,
  onSet
}: EffortPartProps): React.JSX.Element | null {
  const { ultracode, ultracodeOn, level } = useEffortLevels(descriptor)
  if (!hasSwitchableUltracodeDescriptor(descriptor) || !ultracode) {
    return null
  }
  return (
    <NativeChatSessionOptionWriteGroup busy={busy}>
      <Toggle
        variant="chip-ink"
        size="pill"
        pressed={ultracodeOn}
        onPressedChange={(pressed) => {
          const next = pressed ? ULTRACODE_EFFORT : level
          if (next && !busy) {
            onSet(next)
          }
        }}
      >
        {nativeChatSessionChoiceLabel(ultracode, say, descriptor.id)}
      </Toggle>
    </NativeChatSessionOptionWriteGroup>
  )
}
