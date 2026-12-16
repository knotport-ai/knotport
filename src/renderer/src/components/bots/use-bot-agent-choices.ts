import { useAppStore } from '@/store'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { availableDefaultAgent } from '../../../../shared/bots/provider-failover'
import { useEffect, useMemo, useState } from 'react'
import { botHostTarget } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { AgentDetectionTarget } from '@/lib/agent-session/launch/inventory/useDetectedAgents'
import { isBotAgent, type BotAgent } from '../../../../shared/bot-types'
import { useAgentMenuObservation } from '../agent/launch-menu/use-new-tab-agent-menu-rows'
import type {
  AgentMenuRowsTarget,
  NewTabAgentMenuModel
} from '../agent/launch-menu/new-tab-agent-menu-model'
import {
  botAgentChoices,
  isCloudBackedBotAgent,
  newBotAgentOnHost
} from '../../../../shared/bots/bot-agent-choices'
import { useWslHostDistro } from '@/components/wsl-host-mark/WslHostMark'

export type BotAgentMenu = {
  model: NewTabAgentMenuModel
  choices: BotAgent[]
  /** The choices a bot can start on here now, not by installing its agent first. */
  ready: BotAgent[]
  /** The host's default agent while a bot can start it there without installing it first; while the
   *  menu loads, the host's default as known so far, so New bot doesn't open on another agent first. */
  defaultAgent: BotAgent | undefined
}

const NO_CLOUD_AGENTS: readonly BotAgent[] = []

/** The cloud-backed agents set up on the host (OpenAI Dots with a key there), read while the menu is
 *  open; none until it answers, or from a host too old to say. */
function useCloudReadyBotAgents(hostId: ExecutionHostId, open: boolean): readonly BotAgent[] {
  const [read, setRead] = useState<{ hostId: ExecutionHostId; agents: readonly BotAgent[] }>()
  useEffect(() => {
    if (!open) {
      return
    }
    let current = true
    void callRuntimeRpc<{ configured?: unknown }>(
      botHostTarget(hostId),
      'openaiDots.credentialsStatus',
      {}
    )
      .then(
        (status) => status.configured === true,
        () => false
      )
      .then((configured) => {
        if (current) {
          setRead({ hostId, agents: configured ? ['openai-dots'] : NO_CLOUD_AGENTS })
        }
      })
    return () => {
      current = false
    }
  }, [hostId, open])
  return read?.hostId === hostId ? read.agents : NO_CLOUD_AGENTS
}

/** The host's agent menu, for the bot agent picker, and the agents a bot can be set to there. */
export function useBotAgentMenu(
  hostId: ExecutionHostId,
  open: boolean,
  current?: BotAgent,
  installedOnly = false
): BotAgentMenu {
  // A bot lives in a folder workspace on its host.
  const home = useMemo<AgentMenuRowsTarget>(
    () => ({ workspace: { kind: 'folder', executionHostId: hostId } }),
    [hostId]
  )
  const detection = useMemo<AgentDetectionTarget>(() => {
    const target = botHostTarget(hostId)
    return target.kind === 'environment'
      ? { kind: 'runtime', environmentId: target.environmentId }
      : target
  }, [hostId])
  const { model: rowsModel, preferences } = useAgentMenuObservation(home, open, detection, {
    offerAgentSetup: true
  })
  const cloudReadyAgents = useCloudReadyBotAgents(hostId, open)
  const model = useMemo(
    () => (rowsModel.state === 'settled' ? { ...rowsModel, cloudReadyAgents } : rowsModel),
    [rowsModel, cloudReadyAgents]
  )
  const hostDefault = preferences.defaultTuiAgent
  const limits = useAppStore((state) =>
    open && hostId === LOCAL_EXECUTION_HOST_ID ? state.rateLimits : null
  )
  const enabled = useAppStore((state) => state.settings?.autoSwitchProviderOnLimit !== false)
  const ready = botAgentChoices(model, undefined, true)
  return {
    model,
    choices: botAgentChoices(model, current, installedOnly),
    ready,
    defaultAgent:
      model.state === 'settled'
        ? availableDefaultAgent(
            newBotAgentOnHost(model, model.defaultTuiAgent),
            ready,
            limits,
            enabled,
            cloudReadyAgents
          )
        : hostDefault && isBotAgent(hostDefault)
          ? hostDefault
          : undefined
  }
}

/** The agents a bot can be set to on the host; see `botAgentChoices`. */
export function useBotAgentChoices(
  hostId: ExecutionHostId,
  open: boolean,
  current?: BotAgent
): BotAgent[] {
  return useBotAgentMenu(hostId, open, current).choices
}

/** New bot's menu: on a WSL host, whose install chats offer agents only Windows has, only installed agents. */
export function useNewBotAgentMenu(
  hostId: ExecutionHostId,
  open: boolean,
  initialAgent?: BotAgent
): BotAgentMenu {
  return useBotAgentMenu(
    hostId,
    open,
    initialAgent && isCloudBackedBotAgent(initialAgent) ? initialAgent : undefined,
    useWslHostDistro(hostId) !== null
  )
}
