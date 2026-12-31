import { primaryModifierKey } from '../../../../platform/keyboard/primary-modifier-key'

export type MobileNativeChatComposerChord = 'submit' | 'steer-head'

/** What Enter with Cmd (Ctrl off Apple keyboards) asks of the composer on a hardware keyboard: to
 *  submit, or with Shift to send the queue's first message and leave the draft alone. */
export function mobileNativeChatComposerChord(key: {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
}): MobileNativeChatComposerChord | null {
  const primary =
    primaryModifierKey() === 'Meta' ? key.metaKey && !key.ctrlKey : key.ctrlKey && !key.metaKey
  if (key.key !== 'Enter' || key.altKey || !primary) {
    return null
  }
  return key.shiftKey ? 'steer-head' : 'submit'
}
