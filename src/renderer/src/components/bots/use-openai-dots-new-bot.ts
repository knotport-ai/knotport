// State and create-time credential persistence helper for OpenAI Dots inside NewBotDialog.
import { useState } from 'react'
import type { Bot, BotAgent, BotRemoteConfig } from '../../../../shared/bot-types'
import type { BotProposal } from '../../../../shared/bots/bot-proposal'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { BotCreateParams } from '../../../../shared/rpc-contract/bots-params'
import type { BotOfferDialogAcceptance } from './use-bot-offer-host-choice'
import type { NewBotShareSource } from './sharing/new-bot-from-share'
import { useKnotportCloudSignedOut } from './knotport-cloud-signed-out'
import {
  buildOpenAiDotsRemoteConfig,
  initialOpenAiDotsDraft,
  openAiDotsDraftDirty,
  validateOpenAiDotsDraft,
  type OpenAiDotsDraft
} from './openai-dots-draft'

export type NewBotDialogProps = {
  open: boolean
  onOpenChange: (open: boolean, made?: Bot) => void
  onCreated?: (bot: Bot) => void
  initialName?: string
  initialPurpose?: string
  initialAgent?: BotAgent
  agentAskedBy?: string
  takingOver?: true
  proposal?: BotProposal
  origin?: string
  returnFocusTo?: React.RefObject<HTMLElement | null>
  onImport?: () => void
  hosts?: readonly ExecutionHostId[]
  offerHostId?: ExecutionHostId
  fromShare?: NewBotShareSource
  offerAcceptance?: BotOfferDialogAcceptance
}

export function useOpenAiDotsNewBotState(hostId: ExecutionHostId, agent: BotAgent) {
  const signedInToCloud = !useKnotportCloudSignedOut(hostId)
  const [draft, setDraft] = useState<OpenAiDotsDraft>(() =>
    initialOpenAiDotsDraft(undefined, signedInToCloud)
  )
  const active = agent === 'openai-dots'
  const validation = validateOpenAiDotsDraft(draft)
  const invalid = active && (validation.targetMissing || validation.invalidBaseUrl)
  const dirty = active && openAiDotsDraftDirty(draft, undefined, signedInToCloud)

  const createWithRemoteConfig = async (
    create: (params: BotCreateParams) => Promise<Bot | null>,
    baseParams: BotCreateParams,
    afterCreate: (bot: Bot) => Promise<Bot>
  ): Promise<Bot | null> => {
    let remoteBot: BotRemoteConfig | undefined
    let perBotPendingKey = ''
    if (active) {
      const pendingKey = draft.pendingApiKey.trim()
      perBotPendingKey = pendingKey && draft.keyScope === 'bot' ? pendingKey : ''
      if (pendingKey && draft.keyScope === 'shared') {
        await window.api?.openAiDotsCredentials?.saveApiKey(pendingKey)
      }
      remoteBot = buildOpenAiDotsRemoteConfig(draft, Boolean(perBotPendingKey)) ?? undefined
    }
    const created = await create({ ...baseParams, ...(remoteBot ? { remoteBot } : {}) })
    if (!created) {
      return null
    }
    if (perBotPendingKey) {
      await window.api?.openAiDotsCredentials?.saveApiKey(perBotPendingKey, created.id)
    }
    return afterCreate(created)
  }

  return {
    active,
    draft,
    setDraft,
    invalid,
    dirty,
    createWithRemoteConfig,
    reset: () => setDraft(initialOpenAiDotsDraft(undefined, signedInToCloud))
  }
}
