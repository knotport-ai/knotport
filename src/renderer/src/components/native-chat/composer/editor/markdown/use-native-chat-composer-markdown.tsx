import { useLayoutEffect, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { useAppStore } from '@/store'
import {
  configureComposerMarkdown,
  setComposerCodeLanguage,
  type ComposerCodeLanguageRequest
} from './native-chat-composer-markdown'
import { configureComposerMentionHints } from '../native-chat-inline-mention-highlight'
import type { MentionLabelHint } from '../../../../people/message-mention-segments'
import { NativeChatCodeLanguagePicker } from './NativeChatCodeLanguagePicker'

/** Applies the Markdown setting to the composer's editor and renders its code language picker. */
export function useNativeChatComposerMarkdown(
  editor: Editor | null,
  mentionHints?: readonly MentionLabelHint[]
): React.JSX.Element {
  const enabled = useAppStore((s) => s.settings?.nativeChatComposerMarkdown !== false)
  const [request, setRequest] = useState<ComposerCodeLanguageRequest | null>(null)
  // A request belongs to the editor it was opened in.
  useLayoutEffect(() => setRequest(null), [editor])
  useLayoutEffect(() => {
    if (editor) {
      configureComposerMarkdown(editor, { enabled, onPickLanguage: setRequest })
    }
    configureComposerMentionHints(editor, mentionHints)
  }, [editor, enabled, mentionHints])
  return (
    <NativeChatCodeLanguagePicker
      request={request}
      onClose={() => setRequest(null)}
      onPick={(language) => {
        if (editor && request) {
          setComposerCodeLanguage(editor, request, language)
          editor.commands.focus()
        }
        setRequest(null)
      }}
    />
  )
}
