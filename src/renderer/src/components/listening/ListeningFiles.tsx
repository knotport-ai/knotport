import { useTranslate } from '@/i18n/use-translate'
import { useEffect, useState } from 'react'
import { useAppStore } from '@/store'
import { selectFocusedChatTab } from '@/lib/focused-chat-workers'
import { structuredAgentSessionTargetForTab } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { useListening } from './listening-store'
import { ListeningTranscript } from './ListeningTranscript'

// A private entry alongside the explorer, outside its workspace, search and sharing model.
export function ListeningFiles(): React.JSX.Element | null {
  const t = useTranslate()
  const id = useAppStore((state) => {
    const tab = selectFocusedChatTab(state, state.activeWorktreeId)
    return tab && structuredAgentSessionTargetForTab(state, tab)?.kind === 'local'
      ? tab.entityId
      : null
  })
  const known = useListening((s) => !!id && !!s.threads[id])
  const [saved, setSaved] = useState<string>()
  const bridge = window.api?.speech?.listening
  useEffect(() => {
    if (!bridge || !id) {
      return
    }
    let current = true
    const reset = (): void => {
      current = false
      setSaved(undefined)
    }
    const off = bridge.onReset(reset)
    if (known) {
      return off
    }
    void bridge
      .transcript(id, 'check')
      .then((value) => {
        if (current && value !== null) {
          setSaved(id)
        }
      })
      .catch(() => undefined)
    return () => {
      current = false
      off()
    }
  }, [bridge, id, known])
  if (!id || !bridge || (!known && saved !== id)) {
    return null
  }
  return (
    <section className="shrink-0 border-b px-2 py-1.5">
      <div className="px-2 text-xs font-medium text-muted-foreground">
        {t('listeningCopilot.privateFiles', 'Private chat files')}
      </div>
      <ListeningTranscript key={id} id={id} file />
    </section>
  )
}
