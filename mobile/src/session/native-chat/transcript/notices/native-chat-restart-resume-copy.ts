import {
  NATIVE_CHAT_RESTART_RESUME_COPY as COPY,
  type NativeChatRestartResumeSay
} from '../../../../../../src/shared/native-chat/transcript/notices/native-chat-restart-resume-words'
import type { Translate } from '../../../../i18n/mobile-i18n'

export function nativeChatRestartResumeSay(t: Translate): NativeChatRestartResumeSay {
  return (id, machine) => {
    const copy = {
      updated: () => t('chat.restartResume.updated', COPY.updated, { machine }),
      updatedUnnamed: () => t('chat.restartResume.updatedUnnamed', COPY.updatedUnnamed),
      updateRestart: () => t('chat.restartResume.updateRestart', COPY.updateRestart, { machine }),
      updateRestartUnnamed: () =>
        t('chat.restartResume.updateRestartUnnamed', COPY.updateRestartUnnamed),
      quit: () => t('chat.restartResume.quit', COPY.quit, { machine }),
      quitUnnamed: () => t('chat.restartResume.quitUnnamed', COPY.quitUnnamed),
      stopped: () => t('chat.restartResume.stopped', COPY.stopped, { machine }),
      stoppedUnnamed: () => t('chat.restartResume.stoppedUnnamed', COPY.stoppedUnnamed),
      crash: () => t('chat.restartResume.crash', COPY.crash, { machine }),
      crashUnnamed: () => t('chat.restartResume.crashUnnamed', COPY.crashUnnamed),
      reboot: () => t('chat.restartResume.reboot', COPY.reboot, { machine }),
      rebootUnnamed: () => t('chat.restartResume.rebootUnnamed', COPY.rebootUnnamed),
      restarted: () => t('chat.restartResume.restarted', COPY.restarted, { machine }),
      restartedUnnamed: () => t('chat.restartResume.restartedUnnamed', COPY.restartedUnnamed),
      resuming: () => t('chat.restartResume.resuming', COPY.resuming),
      resumedAutomatically: () =>
        t('chat.restartResume.resumedAutomatically', COPY.resumedAutomatically),
      resumed: () => t('chat.restartResume.resumed', COPY.resumed),
      paused: () => t('chat.restartResume.paused', COPY.paused),
      failedUpdate: () => t('chat.restartResume.failedUpdate', COPY.failedUpdate),
      failedQuit: () => t('chat.restartResume.failedQuit', COPY.failedQuit),
      failedCrash: () => t('chat.restartResume.failedCrash', COPY.failedCrash),
      failedReboot: () => t('chat.restartResume.failedReboot', COPY.failedReboot),
      failedRestart: () => t('chat.restartResume.failedRestart', COPY.failedRestart),
      unconfirmed: () => t('chat.restartResume.unconfirmed', COPY.unconfirmed)
    }
    return copy[id]()
  }
}
