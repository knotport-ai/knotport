import {
  isKeybindingAllowedInTerminal,
  isKeybindingPotentialTerminalConflict,
  normalizeTerminalShortcutPolicy
} from '../../../../../shared/keybindings/effective'
import type {
  KeybindingDefinition,
  TerminalShortcutPolicy
} from '../../../../../shared/keybindings/types'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'

export type ShortcutTerminalStatus = {
  label: string
  description: string
}

// Only surface row-level terminal pills when a binding deviates from the global policy or its group default.
export function getShortcutTerminalStatus(
  definition: KeybindingDefinition,
  terminalShortcutPolicy: TerminalShortcutPolicy,
  hasEffectiveBinding: boolean,
  t: Translate = translate
): ShortcutTerminalStatus | undefined {
  if (!hasEffectiveBinding) {
    return undefined
  }
  if (normalizeTerminalShortcutPolicy(terminalShortcutPolicy) !== 'terminal-first') {
    return undefined
  }
  if (definition.scope !== 'terminal' && isKeybindingAllowedInTerminal(definition)) {
    return {
      label: t('auto.components.settings.ShortcutsPane.25b0004fbf', 'Terminal active'),
      description: t(
        'auto.components.settings.ShortcutsPane.3c0fac059a',
        'Still runs while a terminal has keyboard focus.'
      )
    }
  }
  if (definition.scope === 'terminal' && isKeybindingPotentialTerminalConflict(definition)) {
    return {
      label: t('auto.components.settings.ShortcutsPane.5c65d5db9d', 'Terminal first'),
      description: t(
        'auto.components.settings.ShortcutsPane.f0b35b0b2e',
        'Disabled while a terminal or TUI has keyboard focus.'
      )
    }
  }
  return undefined
}
