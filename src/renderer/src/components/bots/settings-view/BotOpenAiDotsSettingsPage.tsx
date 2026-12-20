// Bot Settings editor for cloud-backed OpenAI Dots configuration and key management.
import React, { useContext, useEffect, useState } from 'react'
import { Cloud } from 'lucide-react'
import { toast } from 'sonner'
import { BusyButtonLabel } from '@/components/ui/BusyButtonLabel'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotUpdateParams } from '../../../../../shared/rpc-contract/bots-params'
import { useKnotportCloudSignedOut } from '../knotport-cloud-signed-out'
import { OpenAiDotsFields } from '../OpenAiDotsFields'
import {
  buildOpenAiDotsRemoteConfig,
  initialOpenAiDotsDraft,
  openAiDotsDraftDirty,
  validateOpenAiDotsDraft,
  type OpenAiDotsDraft
} from '../openai-dots-draft'
import type { BotSettingsPage } from './bot-settings-place'
import { SettingsControlsOffContext, SettingsInsetGroup, SettingsInsetRow } from './BotSettingsRows'

export function BotSettingsOpenAiDotRow({
  bot,
  open
}: {
  bot: Bot
  open: (page: BotSettingsPage) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (bot.agent !== 'openai-dots') {
    return null
  }
  return (
    <SettingsInsetRow
      icon={<Cloud />}
      title={t('bots.openaiDots.settingsTitle', 'OpenAI Dot')}
      value={bot.remoteBot?.remoteAgentId ?? bot.remoteBot?.model ?? null}
      page="openai-dots"
      onOpen={() => open('openai-dots')}
    />
  )
}

type Update = (updates: BotUpdateParams['updates']) => Promise<Bot | null>

export function BotOpenAiDotsSettingsPage({
  bot,
  update
}: {
  bot: Bot
  update: Update
}): React.JSX.Element {
  const t = useTranslate()
  const controlsOff = useContext(SettingsControlsOffContext)
  const signedInToCloud = !useKnotportCloudSignedOut(bot.hostId)
  const [draft, setDraft] = useState<OpenAiDotsDraft>(() =>
    initialOpenAiDotsDraft(bot.remoteBot, signedInToCloud)
  )
  const [hasCustomKey, setHasCustomKey] = useState(Boolean(bot.remoteBot?.hasCustomApiKey))
  const [saving, setSaving] = useState(false)
  const [submitted, setSubmitted] = useState(false)

  useEffect(() => {
    setDraft(initialOpenAiDotsDraft(bot.remoteBot, signedInToCloud))
    setHasCustomKey(Boolean(bot.remoteBot?.hasCustomApiKey))
    setSubmitted(false)
  }, [bot.id, bot.remoteBot, signedInToCloud])

  const dirty = openAiDotsDraftDirty(draft, bot.remoteBot, signedInToCloud)
  const { targetMissing, invalidBaseUrl } = validateOpenAiDotsDraft(draft)

  const handleSave = async (): Promise<void> => {
    setSubmitted(true)
    if (saving || targetMissing || invalidBaseUrl) {
      return
    }
    setSaving(true)
    try {
      let nextHasCustomKey = hasCustomKey
      const pendingKey = draft.pendingApiKey.trim()
      if (pendingKey && window.api?.openAiDotsCredentials) {
        const targetBotId = draft.keyScope === 'bot' ? bot.id : undefined
        await window.api.openAiDotsCredentials.saveApiKey(pendingKey, targetBotId)
        if (draft.keyScope === 'bot') {
          nextHasCustomKey = true
          setHasCustomKey(true)
        }
      }
      const remoteBot = buildOpenAiDotsRemoteConfig(draft, nextHasCustomKey)
      if (!remoteBot) {
        return
      }
      const updated = await update({ remoteBot })
      if (updated) {
        setDraft(initialOpenAiDotsDraft(updated.remoteBot, signedInToCloud))
        setSubmitted(false)
        toast.success(t('bots.openaiDots.settingsSaved', 'OpenAI Dot settings saved'))
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t('bots.openaiDots.settingsSaveFailed', 'Could not save OpenAI Dot settings.')
      )
    } finally {
      setSaving(false)
    }
  }

  const handleCustomKeyChange = (nextHasCustomKey: boolean): void => {
    setHasCustomKey(nextHasCustomKey)
    const remoteBot = buildOpenAiDotsRemoteConfig(draft, nextHasCustomKey)
    if (remoteBot) {
      void update({ remoteBot })
    }
  }

  return (
    <SettingsInsetGroup>
      <div className="space-y-3 p-3">
        <OpenAiDotsFields
          botId={bot.id}
          draft={draft}
          onChange={setDraft}
          disabled={controlsOff || saving}
          showValidation={submitted}
          onCustomApiKeyChange={handleCustomKeyChange}
        />
        <div className="flex items-center justify-end gap-2">
          <Button
            type="button"
            size="sm"
            variant="default"
            disabled={controlsOff || saving || !dirty}
            onClick={() => void handleSave()}
            className="h-7 px-3 text-xs"
          >
            <BusyButtonLabel busy={saving}>
              {t('bots.openaiDots.saveChanges', 'Save changes')}
            </BusyButtonLabel>
          </Button>
        </div>
      </div>
    </SettingsInsetGroup>
  )
}
