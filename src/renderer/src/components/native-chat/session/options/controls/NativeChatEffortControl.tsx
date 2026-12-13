import { useState } from 'react'
import { Toggle } from '@/components/ui/toggle'
import type { SessionOptionDescriptor } from '../../../../../../../shared/native-chat/input/native-chat-session-options'
import {
  nativeChatSessionChoiceLabel,
  nativeChatSessionChoiceShortLabel,
  nativeChatSessionOptionLabel
} from '../../../../../../../shared/native-chat/input/session-options/native-chat-session-option-labels'
import { sayNativeChatSessionOptionTranslated as say } from './native-chat-session-option-labels-text'
import { NativeChatSessionOptionWriteGroup } from './NativeChatSessionOptionWriteGroup'
import { NativeChatEffortSlider } from './NativeChatEffortSlider'
import { TEXT_ACTION_DEFAULT_MODEL } from '../../../../../../../shared/agent-launch/picker/agent-launch-picker-text-action'
import {
  effortLevelUnderUltracode,
  effortSliderLevels,
  hasSwitchableUltracodeDescriptor,
  isSwitchableEffortDescriptor,
  ULTRACODE_EFFORT
} from './native-chat-effort-levels'

/** Effort as a segmented pill switcher when >= 2 levels exist, with Ultracode as its own chip. */
export function NativeChatEffortControl({
  descriptor,
  gone,
  busy,
  part,
  onSet
}: {
  descriptor: SessionOptionDescriptor
  gone: boolean
  busy: boolean
  reason?: string | null
  /** Each part renders in its own slot, so focus order follows the footer left to right. */
  part: 'slider' | 'ultracode'
  onSet: (value: string) => void
}): React.JSX.Element | null {
  const choices = descriptor.kind.type === 'select' ? descriptor.kind.choices : []
  const current =
    descriptor.kind.type === 'select' && !gone ? descriptor.kind.currentValue : undefined
  const { stops, ultracode } = effortSliderLevels(choices)
  const ultracodeOn = current === ULTRACODE_EFFORT
  const [remembered, setRemembered] = useState(current)
  if (current !== undefined && !ultracodeOn && current !== remembered) {
    setRemembered(current)
  }

  if (part === 'slider') {
    if (!isSwitchableEffortDescriptor(descriptor, gone)) {
      return null
    }
    const level = ultracodeOn
      ? effortLevelUnderUltracode(stops, remembered)
      : (current ?? stops.find((stop) => stop.value === TEXT_ACTION_DEFAULT_MODEL)?.value)
    return (
      // Never narrower than its labels, so a full row wraps the chips rather than overlapping them.
      <NativeChatSessionOptionWriteGroup busy={busy} className="flex min-w-fit flex-1">
        <NativeChatEffortSlider
          stops={stops.map((choice) => ({
            value: choice.value,
            label: nativeChatSessionChoiceShortLabel(choice, say, descriptor.id),
            name: nativeChatSessionChoiceLabel(choice, say, descriptor.id)
          }))}
          value={level}
          onValueChange={onSet}
          ariaLabel={nativeChatSessionOptionLabel(descriptor, say)}
          dimmed={ultracodeOn}
          busy={busy}
        />
      </NativeChatSessionOptionWriteGroup>
    )
  }

  if (!hasSwitchableUltracodeDescriptor(descriptor, gone) || !ultracode) {
    return null
  }
  return (
    <NativeChatSessionOptionWriteGroup busy={busy}>
      <Toggle
        variant="chip"
        size="xs"
        pressed={ultracodeOn}
        onPressedChange={(pressed) => {
          if (busy) {
            return
          }
          const next = pressed ? ULTRACODE_EFFORT : effortLevelUnderUltracode(stops, remembered)
          if (next) {
            onSet(next)
          }
        }}
      >
        {nativeChatSessionChoiceLabel(ultracode, say, descriptor.id)}
      </Toggle>
    </NativeChatSessionOptionWriteGroup>
  )
}
