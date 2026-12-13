import { translate } from '@/i18n/i18n'
import {
  NATIVE_CHAT_KNOTPORT_STOP_COPY as COPY,
  type NativeChatKnotportStopCopyId,
  type NativeChatKnotportStopSay
} from '../../../../../../shared/native-chat/transcript/continuation/native-chat-knotport-stop-words'

const PIECES: Record<NativeChatKnotportStopCopyId, (machine: string | undefined) => string> = {
  update: (machine) =>
    translate('components.native-chat.notices.knotportStopUpdate', COPY.update, { machine }),
  quit: (machine) =>
    translate('components.native-chat.notices.knotportStopQuit', COPY.quit, { machine }),
  crash: (machine) =>
    translate('components.native-chat.notices.knotportStopCrash', COPY.crash, { machine }),
  reboot: (machine) =>
    translate('components.native-chat.notices.knotportStopReboot', COPY.reboot, { machine }),
  rebootUnnamed: () =>
    translate('components.native-chat.notices.knotportStopRebootUnnamed', COPY.rebootUnnamed),
  remote: (machine) =>
    translate('components.native-chat.notices.knotportStopRemote', COPY.remote, { machine }),
  canContinue: () =>
    translate('components.native-chat.notices.knotportStopCanContinue', COPY.canContinue),
  unnamedServer: () =>
    translate('components.native-chat.notices.knotportStopUnnamedServer', COPY.unnamedServer)
}

export const sayNativeChatKnotportStopTranslated: NativeChatKnotportStopSay = (id, machine) =>
  PIECES[id](machine)
