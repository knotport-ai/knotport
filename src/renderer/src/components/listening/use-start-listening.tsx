import { useState } from 'react'
import { recordAllSource, type ListeningSource } from '../../../../shared/speech/listening'
import { translate } from '@/i18n/i18n'
import { toast } from 'sonner'
import { openVoiceSettings } from '@/components/dictation/dictation-toasts'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import {
  beginListening,
  changeListening,
  useListening,
  type ListeningSession
} from './listening-store'

function SourcePicker({
  sources,
  initialBundle,
  initialMic,
  onChange
}: {
  sources: ListeningSource[]
  initialBundle: string
  initialMic: boolean
  onChange: (source: string | undefined, mic: boolean) => void
}): React.JSX.Element {
  const [all, setAll] = useState(initialBundle === recordAllSource)
  const [includeMic, setIncludeMic] = useState(!all && initialMic)
  return (
    <>
      <label className="flex flex-col gap-1">
        {translate('listeningCopilot.source', 'Audio source')}
        <select
          className="rounded-md border bg-background p-1"
          defaultValue={initialBundle}
          onChange={(event) => {
            const next = event.target.value
            setAll(next === recordAllSource)
            onChange(next, next === recordAllSource || includeMic)
          }}
        >
          <option value="" disabled>
            {translate('listeningCopilot.select', 'Choose an audio source')}
          </option>
          <option value={recordAllSource}>{translate('listeningCopilot.all', 'Record all')}</option>
          {sources.map((s) => (
            <option key={s.bundle} value={s.bundle}>
              {s.name} ({s.bundle})
            </option>
          ))}
        </select>
      </label>
      <label className="flex gap-2">
        <input
          type="checkbox"
          checked={all || includeMic}
          disabled={all}
          onChange={(event) => {
            setIncludeMic(event.target.checked)
            onChange(undefined, event.target.checked)
          }}
        />
        {translate('listeningCopilot.mic', 'Include the microphone')}
      </label>
    </>
  )
}

function ModelPicker({
  models,
  initialModel,
  initialEnabled,
  onPreview,
  onChange
}: {
  models: string[]
  initialModel: string
  initialEnabled: boolean
  onPreview: (enabled: boolean) => void
  onChange: (model: string | null) => void
}): React.JSX.Element {
  const [model, setModel] = useState(initialModel)
  const [enabled, setEnabled] = useState(initialEnabled)
  return (
    <>
      {models.length > 0 && (
        <>
          <label className="flex flex-col gap-1">
            {translate('listeningCopilot.model', 'Suggestion model')}
            <select
              className="rounded-md border bg-background p-1"
              value={model}
              onChange={(event) => {
                const next = event.target.value
                onPreview(false)
                setModel(next)
                onChange(enabled ? next : null)
              }}
            >
              {!model && (
                <option value="" disabled>
                  {translate('listeningCopilot.chooseModel', 'Choose a suggestion model')}
                </option>
              )}
              {models.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex gap-2 font-medium [overflow-wrap:anywhere]">
            <input
              type="checkbox"
              className="mt-1 self-start"
              disabled={!model}
              checked={enabled}
              onChange={(event) => {
                onPreview(false)
                setEnabled(event.target.checked)
                onChange(event.target.checked ? model : null)
              }}
            />
            {translate(
              'listeningCopilot.modelConsent',
              'Send recent transcript text to {{model}}',
              {
                model: model || translate('listeningCopilot.selectedModel', 'the selected model')
              }
            )}
          </label>
          {enabled && (
            <label key={model} className="flex gap-2">
              <input type="checkbox" onChange={(event) => onPreview(event.target.checked)} />
              {translate(
                'listeningCopilot.previewConsent',
                'Also send unfinished speech as text for faster replies'
              )}
            </label>
          )}
        </>
      )}
      <p>
        {enabled
          ? translate(
              'listeningCopilot.modelData',
              'This includes room speech, even when voices overlap. The model also receives suggestions, messages you send here, and this Bot’s instructions, memory, relevant notes, skill and tool listings, live work and recent chat summaries. Text may be processed remotely. Audio stays on this Mac. Uncheck for On device only.'
            )
          : translate(
              'listeningCopilot.local',
              'On device uses local rules for suggestions. No transcript or Bot context is sent to a model.'
            )}
      </p>
    </>
  )
}

let opening = false

type Target = { bot: Bot; createChat: () => Promise<string> } | { session: ListeningSession }

export function useStartListening(): (target: Target) => Promise<void> {
  const confirm = useConfirmationDialog()
  return async (target) => {
    if (opening) {
      return
    }
    const current = useListening.getState().active
    const previous = 'session' in target ? target.session : undefined
    const owner = 'session' in target ? target.session.bot : target.bot
    opening = true
    try {
      const speech = window.api.speech
      const { settings, dictationState } = useAppStore.getState()
      if (dictationState !== 'idle') {
        toast.info(translate('listeningCopilot.dictation', 'Finish dictation first.'))
        return
      }
      if (!settings?.voice?.enabled) {
        toast.info(translate('listeningCopilot.voice', 'Enable Voice to use Listening Copilot.'), {
          action: {
            label: translate('listeningCopilot.settings', 'Voice settings'),
            onClick: openVoiceSettings
          }
        })
        return
      }
      const identity = useAppStore.getState().knotportProfileAuthStatus?.cloud?.userId
      const bridge = speech.listening!
      const [{ sources, generation }, { models, selected: initialModel }] = await Promise.all([
        bridge.sources(),
        bridge.models(owner.id).catch(() => ({ models: [], selected: null }))
      ])
      const available =
        previous &&
        (previous.bundle === recordAllSource ||
          sources.some((source) => source.bundle === previous.bundle))
      let bundle = available ? previous.bundle : ''
      let mic = available ? previous.mic : false
      const preferred = initialModel ? (previous?.ai ?? initialModel) : null
      const model = models.find((name) => name === preferred) ?? ''
      let provisional = false
      let ai = model && previous?.ai !== null ? model : null
      const replacement = current
        ? 'Starting a new session stops the current one and keeps its chat. '
        : ''
      const ok = await confirm({
        title: translate('listeningCopilot.confirm', 'Start Listening Copilot?'),
        subtitle: owner.name,
        description:
          replacement +
          translate(
            'listeningCopilot.disclosure',
            'Get everyone’s consent first. Listening waits for audio from the selected app, including all its tabs. Record all includes every app and the room microphone. When the default mic is Bluetooth, Listening uses a built-in or wired mic if available to preserve headphone sound. First use downloads about 250 MB for on-device transcription. A private transcript is saved with this chat on this Mac, including speech that produces no suggestions. Suggestions stay in this window until closed. Expanded suggestions may be visible during screen sharing.'
          ),
        details: (
          <div className="flex flex-col gap-2 text-xs leading-5">
            <SourcePicker
              sources={sources}
              initialBundle={bundle}
              initialMic={mic}
              onChange={(next, enabled) => {
                if (next !== undefined) {
                  bundle = next
                }
                mic = enabled
              }}
            />
            <ModelPicker
              models={models}
              initialModel={model}
              initialEnabled={!!ai}
              onPreview={(enabled) => {
                provisional = enabled
              }}
              onChange={(next) => {
                ai = next
              }}
            />
          </div>
        ),
        confirmLabel: current
          ? previous
            ? translate('listeningCopilot.switch', 'Stop and restart listening')
            : translate('listeningCopilot.restart', 'Stop and start new')
          : translate('listeningCopilot.start', 'Start listening'),
        initialFocus: 'cancel',
        ignoresOpeningGesture: true
      })
      if (!ok) {
        return
      }
      const selected =
        bundle === recordAllSource
          ? { name: translate('listeningCopilot.all', 'Record all') }
          : sources.find((s) => s.bundle === bundle)
      if (!selected) {
        toast.info(
          translate(
            'listeningCopilot.choose',
            'Select a running app or Record all before starting.'
          )
        )
        return
      }
      const state = useAppStore.getState()
      if (
        state.dictationState !== 'idle' ||
        !state.settings?.voice?.enabled ||
        state.knotportProfileAuthStatus?.cloud?.userId !== identity
      ) {
        throw new Error('Unable to start Listening')
      }
      const id = 'createChat' in target ? await target.createChat() : target.session.id
      if (previous && useListening.getState().threads[id]?.session !== previous) {
        return
      }
      if (useListening.getState().active?.run !== current?.run) {
        return
      }
      if (current) {
        changeListening(current.id, 'stop')
      }
      beginListening({
        id,
        bot: owner,
        bundle,
        mic,
        generation,
        ai,
        provisional: !!ai && provisional,
        source:
          selected.name.slice(0, 150) + (mic && bundle !== recordAllSource ? ' + microphone' : '')
      })
    } catch {
      toast.error(
        translate(
          'listeningCopilot.failed',
          'Could not start Listening. Check the local chat and macOS 14.2 or later capture helper.'
        )
      )
    } finally {
      opening = false
    }
  }
}
