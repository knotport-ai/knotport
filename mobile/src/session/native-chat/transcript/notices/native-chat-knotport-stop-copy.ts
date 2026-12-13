import type { NativeChatKnotportStopSay } from '../../../../../../src/shared/native-chat/transcript/continuation/native-chat-knotport-stop-words'
import type { Translate } from '../../../../i18n/mobile-i18n'

export function nativeChatKnotportStopSay(t: Translate): NativeChatKnotportStopSay {
  return (id, machine) => {
    const copy = {
      update: () =>
        t(
          'chat.knotportStop.update',
          'Knotport on {{machine}} restarted for an update while this response was in progress.',
          { machine }
        ),
      quit: () =>
        t(
          'chat.knotportStop.quit',
          'Knotport on {{machine}} was closed while this response was in progress.',
          { machine }
        ),
      crash: () =>
        t(
          'chat.knotportStop.crash',
          'Knotport on {{machine}} stopped unexpectedly while this response was in progress.',
          { machine }
        ),
      reboot: () =>
        t(
          'chat.knotportStop.reboot',
          '{{machine}} restarted while this response was in progress.',
          {
            machine
          }
        ),
      rebootUnnamed: () =>
        t(
          'chat.knotportStop.rebootUnnamed',
          'The remote server restarted while this response was in progress.'
        ),
      remote: () =>
        t(
          'chat.knotportStop.remote',
          'Knotport on {{machine}} stopped while this response was in progress.',
          { machine }
        ),
      canContinue: () =>
        t('chat.knotportStop.canContinue', 'You can continue in this conversation.'),
      unnamedServer: () => t('chat.knotportStop.unnamedServer', 'the remote server')
    }
    return copy[id]()
  }
}
