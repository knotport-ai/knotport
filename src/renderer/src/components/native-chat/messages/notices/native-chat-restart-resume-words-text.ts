import { translate } from '@/i18n/i18n'
import {
  NATIVE_CHAT_RESTART_RESUME_COPY as COPY,
  type NativeChatRestartResumeCopyId,
  type NativeChatRestartResumeSay
} from '../../../../../../shared/native-chat/transcript/notices/native-chat-restart-resume-words'

const PIECES: Record<NativeChatRestartResumeCopyId, (machine: string | undefined) => string> = {
  updated: (machine) =>
    translate('components.native-chat.notices.restartResumeUpdated', COPY.updated, { machine }),
  updatedUnnamed: () =>
    translate('components.native-chat.notices.restartResumeUpdatedUnnamed', COPY.updatedUnnamed),
  updateRestart: (machine) =>
    translate('components.native-chat.notices.restartResumeUpdateRestart', COPY.updateRestart, {
      machine
    }),
  updateRestartUnnamed: () =>
    translate(
      'components.native-chat.notices.restartResumeUpdateRestartUnnamed',
      COPY.updateRestartUnnamed
    ),
  quit: (machine) =>
    translate('components.native-chat.notices.restartResumeQuit', COPY.quit, { machine }),
  quitUnnamed: () =>
    translate('components.native-chat.notices.restartResumeQuitUnnamed', COPY.quitUnnamed),
  stopped: (machine) =>
    translate('components.native-chat.notices.restartResumeStopped', COPY.stopped, { machine }),
  stoppedUnnamed: () =>
    translate('components.native-chat.notices.restartResumeStoppedUnnamed', COPY.stoppedUnnamed),
  crash: (machine) =>
    translate('components.native-chat.notices.restartResumeCrash', COPY.crash, { machine }),
  crashUnnamed: () =>
    translate('components.native-chat.notices.restartResumeCrashUnnamed', COPY.crashUnnamed),
  reboot: (machine) =>
    translate('components.native-chat.notices.restartResumeReboot', COPY.reboot, { machine }),
  rebootUnnamed: () =>
    translate('components.native-chat.notices.restartResumeRebootUnnamed', COPY.rebootUnnamed),
  restarted: (machine) =>
    translate('components.native-chat.notices.restartResumeRestarted', COPY.restarted, { machine }),
  restartedUnnamed: () =>
    translate(
      'components.native-chat.notices.restartResumeRestartedUnnamed',
      COPY.restartedUnnamed
    ),
  resuming: () => translate('components.native-chat.notices.restartResumeResuming', COPY.resuming),
  resumedAutomatically: () =>
    translate(
      'components.native-chat.notices.restartResumeResumedAutomatically',
      COPY.resumedAutomatically
    ),
  resumed: () => translate('components.native-chat.notices.restartResumeResumed', COPY.resumed),
  paused: () => translate('components.native-chat.notices.restartResumePaused', COPY.paused),
  failedUpdate: () =>
    translate('components.native-chat.notices.restartResumeFailedUpdate', COPY.failedUpdate),
  failedQuit: () =>
    translate('components.native-chat.notices.restartResumeFailedQuit', COPY.failedQuit),
  failedCrash: () =>
    translate('components.native-chat.notices.restartResumeFailedCrash', COPY.failedCrash),
  failedReboot: () =>
    translate('components.native-chat.notices.restartResumeFailedReboot', COPY.failedReboot),
  failedRestart: () =>
    translate('components.native-chat.notices.restartResumeFailedRestart', COPY.failedRestart),
  unconfirmed: () =>
    translate('components.native-chat.notices.restartResumeUnconfirmed', COPY.unconfirmed)
}

export const sayNativeChatRestartResumeTranslated: NativeChatRestartResumeSay = (id, machine) =>
  PIECES[id](machine)
