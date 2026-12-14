import { useCallback, useEffect, useRef, useState } from 'react'
import type { AgentPickerEdit } from '../../../../../../../shared/agent-launch/picker/agent-launch-picker-edits'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { isTuiAgent } from '../../../../../../../shared/agent-launch/catalog/tui-agent-config'
import type { AgentDedicatedChoices } from '../../../../../../../shared/agent-launch/choices/agent-launch-choices'
import type {
  AgentPickerDraft,
  AgentPickerEntry
} from '../../../../../../../shared/agent-launch/picker/agent-launch-picker'
import type { AgentSessionPendingProviderSwitchSummary } from '../../../../../../../shared/agent-session/agent-session-wire'
import type { SessionOptionDescriptor } from '../../../../../../../shared/native-chat/input/native-chat-session-options'
import {
  nativeChatSessionChoiceShortLabel,
  type NativeChatSessionOptionSay
} from '../../../../../../../shared/native-chat/input/session-options/native-chat-session-option-labels'

export function switchOptionsFromChoices(
  choices: AgentDedicatedChoices
): Record<string, string> | undefined {
  const result: Record<string, string> = {}
  if (typeof choices.model === 'string' && choices.model.length > 0) {
    result.model = choices.model
  }
  if (choices.options) {
    for (const [key, value] of Object.entries(choices.options)) {
      if (typeof value === 'string' && value.length > 0) {
        result[key] = value
      }
    }
  }
  return Object.keys(result).length > 0 ? result : undefined
}

export function pendingDraftForEntry(
  entry: AgentPickerEntry,
  pendingSwitch: AgentSessionPendingProviderSwitchSummary | undefined
): AgentPickerDraft | undefined {
  if (!pendingSwitch) {
    return undefined
  }
  const options: Record<string, string> = {}
  if (pendingSwitch.effort) {
    options.effort = pendingSwitch.effort
  }
  if (pendingSwitch.fastMode) {
    options.fastMode = pendingSwitch.fastMode
  }
  if (pendingSwitch.serviceTier) {
    options.serviceTier = pendingSwitch.serviceTier
  }
  return {
    agent: entry.agent,
    surface: 'chat',
    choices: {
      ...(pendingSwitch.model ? { model: pendingSwitch.model } : {}),
      ...(Object.keys(options).length > 0 ? { options } : {})
    }
  }
}

export function isInlineHarnessOptionRow(descriptor: SessionOptionDescriptor): boolean {
  return (
    (descriptor.category === 'thought_level' && descriptor.kind.type === 'select') ||
    descriptor.id === 'fastMode' ||
    descriptor.id === 'serviceTier'
  )
}

export function buildHarnessSwitcherChatEntries(
  entries: AgentPickerEntry[],
  activeAgent: string,
  selectedAgent: string
): AgentPickerEntry[] {
  const filtered = entries.filter(
    (entry) =>
      entry.surfaces.includes('chat') ||
      entry.agent === activeAgent ||
      entry.agent === selectedAgent
  )
  if (isTuiAgent(activeAgent) && !filtered.some((entry) => entry.agent === activeAgent)) {
    return [
      {
        agent: activeAgent,
        label: structuredAgentLabel(activeAgent),
        rows: [],
        surfaces: ['chat'],
        defaultSurface: 'chat',
        terminal: {},
        structured: {},
        catalog: { origin: 'unknown' },
        catalogRead: 'settled'
      },
      ...filtered
    ]
  }
  return filtered
}

/**
 * Whether a draft edit in another agent's pane is committed, and whether that closes the picker.
 * Effort is a slider stepped by arrow keys, so no edit here closes it; a model pick or Use does.
 */
export function harnessDraftEditCommit(edit: AgentPickerEdit['kind']): { close: boolean } | null {
  return edit === 'choice' || edit === 'speed' ? { close: false } : null
}

/** The pill's options label; a pick of another agent shows through pendingSwitch, localized. */
export function harnessSwitchOptionsLabel(
  pendingSwitch: AgentSessionPendingProviderSwitchSummary | null,
  liveOptionsLabel: string,
  say: NativeChatSessionOptionSay
): string {
  if (!pendingSwitch) {
    return liveOptionsLabel
  }
  return pendingSwitch.effort
    ? nativeChatSessionChoiceShortLabel(
        { value: pendingSwitch.effort, label: pendingSwitch.effort },
        say,
        'effort'
      )
    : ''
}

export function switchModelLabel(
  entry: AgentPickerEntry,
  choices: AgentDedicatedChoices
): string | undefined {
  if (typeof choices.model !== 'string' || !entry.catalog || !('models' in entry.catalog)) {
    return undefined
  }
  return entry.catalog.models.find((item) => item.id === choices.model)?.label
}

const HOVER_PREWARM_COOLDOWN_MS = 10_000

export function useSessionOptionHoverPrewarm(input: {
  open: boolean
  canOpen: boolean
  canPrewarmHarness: boolean
  demandModelCatalog?: (ifStale?: true, foreground?: AbortSignal) => void
}): { prewarming: boolean; triggerPrewarm: () => void; stopPrewarm: () => void } {
  const { open, canOpen, canPrewarmHarness, demandModelCatalog } = input
  const wasOpen = useRef(false)
  const [prewarming, setPrewarming] = useState(false)
  const lastPrewarmAt = useRef(0)
  const prewarmedClosed = useRef(false)
  useEffect(() => {
    let foreground: AbortController | undefined
    if (open && !wasOpen.current) {
      foreground = new AbortController()
      demandModelCatalog?.(true, foreground.signal)
    }
    if (!open && wasOpen.current) {
      setPrewarming(false)
      prewarmedClosed.current = false
    }
    wasOpen.current = open
    return () => foreground?.abort()
  }, [open, demandModelCatalog])
  const stopPrewarm = useCallback(() => setPrewarming(false), [])
  const triggerPrewarm = (): void => {
    if (open || !canOpen) {
      return
    }
    if (!prewarmedClosed.current) {
      prewarmedClosed.current = true
      demandModelCatalog?.(true)
    }
    if (canPrewarmHarness && !prewarming) {
      const now = Date.now()
      if (now - lastPrewarmAt.current >= HOVER_PREWARM_COOLDOWN_MS) {
        lastPrewarmAt.current = now
        setPrewarming(true)
      }
    }
  }
  return { prewarming, triggerPrewarm, stopPrewarm }
}
