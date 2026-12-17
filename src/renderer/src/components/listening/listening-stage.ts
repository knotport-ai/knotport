import { translate } from '@/i18n/i18n'
import type { ListeningStage } from '../../../../shared/speech/listening'

export function stoppedStage(stage?: ListeningStage): ListeningStage | undefined {
  if (
    stage === 'provisional' ||
    stage === 'heard' ||
    stage === 'evaluating' ||
    stage === 'delayed'
  ) {
    return 'canceled'
  }
  if (stage === 'timeout' || stage === 'unavailable' || stage === 'canceled') {
    return stage
  }
  return undefined
}

export function evaluationLabel(stage?: ListeningStage): string | undefined {
  switch (stage) {
    case 'provisional':
      return translate('listeningCopilot.preview', 'Previewing')
    case 'heard':
      return translate('listeningCopilot.heard', 'Heard')
    case 'evaluating':
    case 'delayed':
      return translate('listeningCopilot.evaluating', 'Evaluating')
    case 'accepted':
      return translate('listeningCopilot.reply', 'Reply')
    case 'canceled':
    case 'superseded':
      return translate('listeningCopilot.canceled', 'Canceled')
    case 'timeout':
      return translate('listeningCopilot.timeout', 'Evaluation timed out')
    case 'unavailable':
      return translate('listeningCopilot.unavailable', 'Evaluation unavailable')
    case 'skip':
    case undefined:
      return undefined
  }
}

export function evaluationControlLabel(stage?: ListeningStage): string | undefined {
  if (stage === 'delayed') {
    return translate('listeningCopilot.cancel', 'Cancel')
  }
  if (stage === 'timeout' || stage === 'unavailable') {
    return translate('listeningCopilot.retryEvaluation', 'Retry')
  }
  return undefined
}
