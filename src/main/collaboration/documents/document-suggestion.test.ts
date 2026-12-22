import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { listeningCatalog } from '../../speech/listening-catalog'
import { AccountIdSchema } from '../../../shared/conversations/people'
import {
  DOCUMENT_SUGGESTION_MAX_CHARS,
  DOCUMENT_SUGGESTION_TIMEOUT_MS,
  generateDocumentSuggestion
} from './document-suggestion'

type Request = {
  prompt: string
  operation: string
  target: { cwd: string; laneId: string }
  shouldExecute: () => boolean
}

const mocks = vi.hoisted(() => ({
  resolveModel: vi.fn(),
  run: vi.fn(),
  cancel: vi.fn()
}))

vi.mock('../../people/private-copilot/private-copilot-superagent', () => ({
  resolvePrivateCopilotEvaluationModel: mocks.resolveModel,
  resolvePrivateCopilotBot: (bots: readonly { id: string }[], id: string) =>
    bots.find((bot) => bot.id === id) ?? bots[0]
}))
vi.mock('../../text-generation/agent-generation-request', () => ({
  runGenerationRequest: mocks.run
}))
vi.mock('../../text-generation/execution/commit-message-agent-environment', () => ({
  prepareLocalCommitMessageAgentEnv: async () => ({ ok: true, env: {} })
}))
vi.mock('../../text-generation/execution/source-control-agent-launch', () => ({
  spawnSourceControlAgent: vi.fn()
}))
vi.mock('../../text-generation/execution/source-control-generation-lanes', () => ({
  cancelLocalGeneration: mocks.cancel
}))

const input = {
  accountId: AccountIdSchema.parse('acct_test_1'),
  spaceId: '00000000-0000-4000-8000-000000000001',
  documentId: '00000000-0000-4000-8000-000000000002',
  botId: 'bot-editor',
  instruction: 'Shorten this',
  excerpt: 'A long sentence.'
}
const params = { agentId: 'agent-from-settings', model: 'model-from-settings' }
const deps = {
  getSettings: () => null,
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only a bot's ID is read before the stubbed resolver.
  listLocalBots: () => [{ id: 'bot-editor' }, { id: 'bot-other' }] as unknown as Bot[]
}

function suggest(overrides: Partial<typeof input> = {}, signal = new AbortController().signal) {
  return generateDocumentSuggestion(
    { ...input, ...overrides },
    { deps, isCurrent: () => true, signal }
  )
}

function requested(): Request {
  return mocks.run.mock.calls[0]?.[0]
}

beforeEach(() => {
  mocks.resolveModel.mockResolvedValue(params)
  mocks.run.mockResolvedValue({ success: true, rawOutput: 'Short.\r\nSentence.' })
})

afterEach(() => {
  vi.clearAllMocks()
  vi.useRealTimers()
})

describe('generateDocumentSuggestion', () => {
  it('runs whatever the chosen bot is set up with and only returns text', async () => {
    let folderExisted = false
    mocks.run.mockImplementation(async ({ target }: Request) => {
      folderExisted = existsSync(target.cwd)
      return { success: true, rawOutput: 'Short.\r\nSentence.' }
    })
    expect(await suggest()).toEqual({ ok: true, value: { text: 'Short.\nSentence.' } })
    expect(mocks.resolveModel).toHaveBeenCalledWith(
      expect.objectContaining({ preferredBotId: 'bot-editor' })
    )
    expect(requested()).toMatchObject({ params, operation: 'document-suggestion' })
    expect(requested().prompt).toContain(JSON.stringify('A long sentence.'))
    expect(folderExisted).toBe(true)
    expect(existsSync(requested().target.cwd)).toBe(false)
  })

  it('never hands the text to a different bot than the one named', async () => {
    expect(await suggest({ botId: 'bot-gone' })).toMatchObject({
      ok: false,
      error: { code: 'DOCUMENT_SUGGESTION_NO_AGENT' }
    })
    expect(mocks.run).not.toHaveBeenCalled()
  })

  it('says when no agent is set up', async () => {
    mocks.resolveModel.mockResolvedValue(null)
    expect(await suggest()).toMatchObject({
      ok: false,
      error: { code: 'DOCUMENT_SUGGESTION_NO_AGENT' }
    })
  })

  it.each([
    ['too much text', { success: true, rawOutput: 'x'.repeat(DOCUMENT_SUGGESTION_MAX_CHARS + 1) }],
    ['a NUL byte', { success: true, rawOutput: 'a\0b' }],
    ['nothing', { success: true, rawOutput: '' }],
    ['a failure', { success: false, error: 'crashed' }]
  ])('refuses %s', async (_name, result) => {
    mocks.run.mockResolvedValue(result)
    expect(await suggest()).toMatchObject({
      ok: false,
      error: { code: 'DOCUMENT_SUGGESTION_UNAVAILABLE' }
    })
    expect(existsSync(requested().target.cwd)).toBe(false)
  })

  it('cancels the run when the person cancels, and when it takes too long', async () => {
    const pending = (): void => {
      mocks.run.mockImplementation(
        () =>
          new Promise((resolve) => {
            mocks.cancel.mockImplementation(() => resolve({ success: false, error: 'canceled' }))
          })
      )
    }
    pending()
    const controller = new AbortController()
    const canceled = suggest({}, controller.signal)
    await vi.waitFor(() => expect(mocks.run).toHaveBeenCalled())
    controller.abort()
    expect(await canceled).toMatchObject({ ok: false })
    expect(mocks.cancel).toHaveBeenCalledWith(
      'document-suggestion',
      requested().target.cwd,
      requested().target.laneId
    )

    vi.clearAllMocks()
    mocks.resolveModel.mockResolvedValue(params)
    const timeout = new AbortController()
    const limit = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal)
    pending()
    const slow = suggest()
    await vi.waitFor(() => expect(mocks.run).toHaveBeenCalled())
    timeout.abort()
    expect(await slow).toMatchObject({ error: { code: 'DOCUMENT_SUGGESTION_UNAVAILABLE' } })
    expect(limit).toHaveBeenCalledWith(DOCUMENT_SUGGESTION_TIMEOUT_MS)
    limit.mockRestore()
  })

  it('names no agent or model in the modules that ask for one', () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: default settings are enough to list the built-in agents.
    const settings = {} as Parameters<typeof listeningCatalog>[0]
    const known = [...listeningCatalog(settings).values()].flatMap(({ agentId, model }) => [
      agentId,
      model
    ])
    expect(known.length).toBeGreaterThan(0)
    for (const file of [
      'document-suggestion.ts',
      '../../text-generation/local-bot-generation.ts'
    ]) {
      const source = readFileSync(join(import.meta.dirname, file), 'utf8')
      for (const name of new Set(known)) {
        expect(source.toLowerCase()).not.toContain(`'${name.toLowerCase()}'`)
      }
      expect(source).not.toMatch(/claude|sonnet|opus|haiku|gpt|gemini|codex/i)
    }
  })
})
