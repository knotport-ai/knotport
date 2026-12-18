import { translate } from '@/i18n/i18n'
import {
  AGENT_SESSION_FAILURE_COPY as COPY,
  type AgentSessionFailureCopyId,
  type AgentSessionFailureCopyValues
} from '../../../../../../shared/agent-session/failures/agent-session-failure-copy'

export const ARGUMENT_FAILURE_PIECES = {
  argumentsUnsupportedOption: (values) =>
    translate(
      'components.native-chat.failureWords.argumentsUnsupportedOption',
      COPY.argumentsUnsupportedOption,
      values
    ),
  argumentsMissingValue: (values) =>
    translate(
      'components.native-chat.failureWords.argumentsMissingValue',
      COPY.argumentsMissingValue,
      values
    ),
  argumentsMultipleValues: (values) =>
    translate(
      'components.native-chat.failureWords.argumentsMultipleValues',
      COPY.argumentsMultipleValues,
      values
    ),
  argumentsPositionalPrompt: () =>
    translate(
      'components.native-chat.failureWords.argumentsPositionalPrompt',
      COPY.argumentsPositionalPrompt
    ),
  editSavedArguments: () =>
    translate('components.native-chat.failureWords.editSavedArguments', COPY.editSavedArguments)
} satisfies Partial<
  Record<AgentSessionFailureCopyId, (values: AgentSessionFailureCopyValues) => string>
>
