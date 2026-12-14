import { useContext, useState } from 'react'
import type { ComposerAutocomplete } from '../../../../../../shared/native-chat/input/composer/native-chat-composer-autocomplete'
import { NativeChatRoomContext } from '../../native-chat-room-context'
import type { NativeChatMentionFiles } from './use-native-chat-mention-files'

const CLOSED: ComposerAutocomplete = { mode: 'none' }

// Hide the menu and its ARIA target together. Never hide a loading/error row,
// a disabled member, a file-only search, or the nested list of chats.
export function useVisibleComposerPicker(
  picker: ComposerAutocomplete,
  mention: NativeChatMentionFiles
) {
  const room = useContext(NativeChatRoomContext)
  const [composing, setComposing] = useState(false)
  const hide =
    picker.mode === 'mention' &&
    (composing ||
      (room &&
        !room.chats?.drill.open &&
        picker.query.trim() &&
        !room.unavailable.length &&
        !mention.files.length &&
        !mention.loading &&
        !mention.failed))
  return { autocomplete: hide ? CLOSED : picker, setComposing }
}
