import type {
  StructuredAgentAdapterContext,
  StructuredAgentRuntimeAdapter,
  StructuredAgentRuntimeRegistration
} from '../runtime/agent-session/installation/structured-agent-runtime-registration-types'
import { OPENAI_DOTS_RUNTIME_METADATA } from './openai-dots-runtime-metadata'
import { OpenAiDotsStructuredSessionAdapter } from './openai-dots-structured-session-adapter'

function createOpenAiDotsAdapter(
  context: StructuredAgentAdapterContext
): StructuredAgentRuntimeAdapter {
  const { deps, store } = context
  return new OpenAiDotsStructuredSessionAdapter({
    readRecord: (sessionId) => store.getRecord(sessionId) ?? null,
    resolveSessionConfig: deps.resolveOpenAiDotsSessionConfig,
    ...(deps.resolveSessionInstructions
      ? {
          resolveInstructions: (record, launchDirectory) =>
            deps.resolveSessionInstructions!(record, launchDirectory, null, true)
        }
      : {}),
    persistResumePoint: async ({ sessionId, fence, handle }) => {
      await store.updateRecord(sessionId, {
        kind: 'resume-point',
        args: { fence, handle, now: Date.now() }
      })
    },
    onLifecycle: context.deliverLifecycle,
    logger: deps.logger
  })
}

export const OPENAI_DOTS_RUNTIME_REGISTRATION: StructuredAgentRuntimeRegistration = Object.assign(
  OPENAI_DOTS_RUNTIME_METADATA,
  { createAdapter: createOpenAiDotsAdapter }
)
