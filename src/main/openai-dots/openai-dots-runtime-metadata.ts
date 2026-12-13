import { join } from 'node:path'
import { agentSessionAccountHome } from '../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { isNativeLocalLocation } from '../../shared/execution-host/execution-host'
import type { DirectoryAccountAgentDefinition } from '../native-chat/agent-session-wire/providers/structured-agent-definition'
import type { StructuredAgentRuntimeMetadata } from '../runtime/agent-session/installation/structured-agent-runtime-registration-types'

export const OPENAI_DOTS_TRANSPORT_NAME = 'openai-dots'

export const OPENAI_DOTS_STRUCTURED_AGENT: DirectoryAccountAgentDefinition = {
  agent: 'openai-dots',
  handleTransport: OPENAI_DOTS_TRANSPORT_NAME,
  accountHomeVariable: 'OPENAI_DOTS_HOME',
  // Standing instructions (SOUL.md / Bot rules) are sent with each API request.
  instructionsEachStart: true,
  capabilities: {
    rewind: false,
    compact: false,
    compactInstructions: false,
    threadGoal: false,
    contextUsage: false,
    imagePrompts: false,
    steering: 'queue',
    approvalEnforcement: 'provider'
  },
  restingOptions: {
    acceptsKey: (key) => key === 'model',
    fallbackModels: () => null,
    effortDefaultsToModel: false
  }
}

export const OPENAI_DOTS_RUNTIME_METADATA: StructuredAgentRuntimeMetadata = {
  definition: OPENAI_DOTS_STRUCTURED_AGENT,
  modelCatalog: () => ({
    kind: 'unavailable',
    reason: 'OpenAI Dots uses the configured OpenAI Agent ID or model.'
  }),
  transcriptImport: null,
  sessionHistory: {
    rowAgents: [],
    rowSessionId: (link) => link.handle.nativeId,
    parseResumeArgs: () => null
  },
  supportsLocation: isNativeLocalLocation,
  resolveAccountHome: async (_request, { stateDirectory }) =>
    agentSessionAccountHome(OPENAI_DOTS_STRUCTURED_AGENT, join(stateDirectory, 'openai-dots'))
}
