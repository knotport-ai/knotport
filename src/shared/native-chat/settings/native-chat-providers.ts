// Persist the default surface independently from per-agent overrides.

import type { GlobalSettings } from '../../settings/global-settings-types'
import type { TuiAgent } from '../../agent-launch/catalog/tui-agent'
import { isStructuredAgentId } from '../../agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import type { AgentDefaultSurface } from './native-chat-appearance-settings'
import type { NativeChatDefaultSettings } from '../../agent-launch/choices/structured-native-chat-launch-route'

export type NativeChatProviderChoices = Partial<Record<string, boolean>>

export type NativeChatProviderSettings = Pick<
  GlobalSettings,
  'nativeChatProviders' | 'agentDefaultSurface'
>

export function normalizeAgentDefaultSurface(value: unknown): AgentDefaultSurface {
  return value === 'terminal' ? 'terminal' : 'chat'
}

/** Profiles saved before chat became the default hold the old terminal default, which is not a
 *  choice; it moves to chat once unless the profile shows the surface was chosen, and the stamp
 *  keeps every later choice. */
export function normalizeAgentDefaultSurfaceDefaultChat(
  settings:
    | Pick<
        GlobalSettings,
        | 'agentDefaultSurface'
        | 'agentDefaultSurfaceChosen'
        | 'agentDefaultSurfaceDefaultedToChat'
        | 'nativeChatProviders'
      >
    | undefined
): Required<Pick<GlobalSettings, 'agentDefaultSurface' | 'agentDefaultSurfaceDefaultedToChat'>> {
  const saved = normalizeAgentDefaultSurface(settings?.agentDefaultSurface)
  // Before the stamp, only a paired client's write or per-agent choices record that Terminal was picked.
  const keptTerminal =
    saved === 'terminal' &&
    (settings?.agentDefaultSurfaceDefaultedToChat === true ||
      settings?.agentDefaultSurfaceChosen === true ||
      Object.keys(normalizeNativeChatProviderChoices(settings?.nativeChatProviders)).length > 0)
  return {
    agentDefaultSurface: keptTerminal ? 'terminal' : 'chat',
    agentDefaultSurfaceDefaultedToChat: true
  }
}

export function normalizeNativeChatProviderChoices(value: unknown): NativeChatProviderChoices {
  const choices: NativeChatProviderChoices = {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return choices
  }
  for (const [agent, on] of Object.entries(value)) {
    if (isStructuredAgentId(agent) && typeof on === 'boolean') {
      choices[agent] = on
    }
  }
  return choices
}

export function buildNativeChatProviderUpdate(
  settings: Partial<NativeChatProviderSettings> | null | undefined,
  agent: TuiAgent,
  on: boolean
): Pick<GlobalSettings, 'nativeChatProviders'> {
  const choices = normalizeNativeChatProviderChoices(settings?.nativeChatProviders)
  if (on === (normalizeAgentDefaultSurface(settings?.agentDefaultSurface) === 'chat')) {
    delete choices[agent]
  } else {
    choices[agent] = on
  }
  return { nativeChatProviders: choices }
}

/** Carry effective legacy intent without pinning an agent inventory to the old switch. The retired
 *  switch's off was its default, not a choice, so both follow the chat default. */
export function carriedChatUiLaunchSettings(
  savedChoices: unknown,
  chatUiOn: boolean
): NativeChatProviderSettings {
  return {
    agentDefaultSurface: 'chat',
    nativeChatProviders: chatUiOn
      ? Object.fromEntries(
          Object.entries(normalizeNativeChatProviderChoices(savedChoices)).filter(([, on]) => !on)
        )
      : {}
  }
}

// Phones start agents as chats on a headless host nobody chose for (Settings on a paired desktop can).
export function hostNativeChatDefaults(
  settings: NativeChatDefaultSettings & Pick<GlobalSettings, 'agentDefaultSurfaceChosen'>,
  headless: boolean
): NativeChatDefaultSettings | null {
  const nativeChatProviders = normalizeNativeChatProviderChoices(settings.nativeChatProviders)
  const agentDefaultSurface = normalizeAgentDefaultSurface(settings.agentDefaultSurface)
  if (
    headless &&
    settings.agentDefaultSurfaceChosen !== true &&
    agentDefaultSurface === 'terminal' &&
    Object.keys(nativeChatProviders).length === 0
  ) {
    return null
  }
  return { agentDefaultSurface, nativeChatProviders }
}
