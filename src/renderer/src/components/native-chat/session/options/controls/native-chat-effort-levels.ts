import {
  isReadOnlySessionOptionValue,
  type SessionOptionDescriptor,
  type SessionOptionSelectChoice
} from '../../../../../../../shared/native-chat/input/native-chat-session-options'
import { speedButtonTiers } from '../../../../../../../shared/native-chat/input/session-options/native-chat-session-speed-tiers'
import { TEXT_ACTION_DEFAULT_MODEL } from '../../../../../../../shared/agent-launch/picker/agent-launch-picker-text-action'
import { orderEffortLevels } from '../../../../../../../shared/agent-session/options/view/effort-level-order'

/** A workflow mode stored as an effort value; it is a toggle beside the levels, not a stop. */
export const ULTRACODE_EFFORT = 'ultracode'

/** Effort set by a recipe's own Arguments: a state to show, never a level to pick. */
export const ARGUMENTS_EFFORT = 'arguments'

/** The agent's own default level: no effort chosen means this stop. */
export const isDefaultEffortLevel = (choice: SessionOptionSelectChoice): boolean =>
  choice.value === TEXT_ACTION_DEFAULT_MODEL || choice.value.toLowerCase() === 'default'

/** The control's levels weakest first, with the agent's own default leading, and Ultracode apart. */
export function effortSliderLevels(choices: readonly SessionOptionSelectChoice[]): {
  stops: SessionOptionSelectChoice[]
  ultracode: SessionOptionSelectChoice | undefined
} {
  const ordered = orderEffortLevels(
    choices.filter(
      (choice) => choice.value !== ULTRACODE_EFFORT && choice.value !== ARGUMENTS_EFFORT
    )
  )
  return {
    stops: [
      ...ordered.filter(isDefaultEffortLevel),
      ...ordered.filter((choice) => !isDefaultEffortLevel(choice))
    ],
    ultracode: choices.find((choice) => choice.value === ULTRACODE_EFFORT)
  }
}

export function isEffortLevelsDescriptor(descriptor: SessionOptionDescriptor): boolean {
  return (
    descriptor.category === 'thought_level' &&
    descriptor.kind.type === 'select' &&
    !descriptor.action
  )
}

/** True only when the model offers at least 2 selectable effort choices. */
export function isSwitchableEffortDescriptor(
  descriptor: SessionOptionDescriptor,
  gone = false
): boolean {
  if (
    gone ||
    !descriptor.settable ||
    isReadOnlySessionOptionValue(descriptor) ||
    !isEffortLevelsDescriptor(descriptor) ||
    descriptor.kind.type !== 'select'
  ) {
    return false
  }
  return effortSliderLevels(descriptor.kind.choices).stops.length >= 2
}

export function hasSwitchableUltracodeDescriptor(
  descriptor: SessionOptionDescriptor,
  gone = false
): boolean {
  if (
    gone ||
    !descriptor.settable ||
    isReadOnlySessionOptionValue(descriptor) ||
    !isEffortLevelsDescriptor(descriptor) ||
    descriptor.kind.type !== 'select'
  ) {
    return false
  }
  const { stops, ultracode } = effortSliderLevels(descriptor.kind.choices)
  return Boolean(ultracode) && stops.length >= 1
}

export function isVisibleSessionOptionRow(row: SessionOptionDescriptor): boolean {
  if (isEffortLevelsDescriptor(row)) {
    return isSwitchableEffortDescriptor(row) || hasSwitchableUltracodeDescriptor(row)
  }
  if (row.id === 'serviceTier') {
    return row.settable && speedButtonTiers(row) !== null
  }
  if (row.id === 'fastMode' && row.kind.type === 'boolean') {
    return row.settable
  }
  return true
}

export function hasVisibleSessionOptionRows(options: readonly SessionOptionDescriptor[]): boolean {
  return options.some(isVisibleSessionOptionRow)
}

/** The level Ultracode returns to when turned off: the last one picked, else the one it runs at. */
export function effortLevelUnderUltracode(
  stops: readonly SessionOptionSelectChoice[],
  remembered: string | undefined
): string | undefined {
  const has = (value: string | undefined): value is string =>
    value !== undefined && stops.some((stop) => stop.value === value)
  if (has(remembered)) {
    return remembered
  }
  return has('xhigh') ? 'xhigh' : stops[0]?.value
}
