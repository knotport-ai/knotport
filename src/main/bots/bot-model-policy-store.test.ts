import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  BotModelPolicyStore,
  botModelPolicyFileIo,
  botModelPolicyStoreFile
} from './bot-model-policy-store'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function storeIn(): { file: string; open: () => BotModelPolicyStore } {
  const dir = mkdtempSync(join(tmpdir(), 'bot-model-policy-'))
  dirs.push(dir)
  const file = botModelPolicyStoreFile(dir)
  return { file, open: () => new BotModelPolicyStore(botModelPolicyFileIo(() => file)) }
}

const pin = {
  mode: 'pin' as const,
  setup: { agent: 'codex' as const, launch: { model: 'gpt-fixture', options: { effort: 'high' } } }
}

describe('BotModelPolicyStore', () => {
  it('keeps each conversation’s pick on this computer, across restarts, in an owner-only file', () => {
    const { file, open } = storeIn()
    const store = open()
    expect(store.get('bot_a', 'conv_1')).toEqual({ mode: 'inherit' })
    store.set('bot_a', 'conv_1', pin)
    store.set('bot_a', 'conv_2', {
      mode: 'allow',
      setups: [{ agent: 'claude' }, { agent: 'codex' }]
    })
    store.set('bot_b', 'conv_1', { mode: 'pin', setup: { agent: 'claude' }, allowFallback: true })

    const reopened = open()
    expect(reopened.get('bot_a', 'conv_1')).toEqual(pin)
    expect(reopened.list('bot_a')).toEqual({
      conv_1: pin,
      conv_2: { mode: 'allow', setups: [{ agent: 'claude' }, { agent: 'codex' }] }
    })
    expect(reopened.get('bot_b', 'conv_1')).toMatchObject({ allowFallback: true })
    expect(statSync(file).mode & 0o777).toBe(0o600)
  })

  it('forgets a pick set back to inherit, and every pick of a deleted bot', () => {
    const { file, open } = storeIn()
    const store = open()
    store.set('bot_a', 'conv_1', pin)
    store.set('bot_a', 'conv_2', pin)
    store.set('bot_a', 'conv_1', { mode: 'inherit' })
    expect(open().list('bot_a')).toEqual({ conv_2: pin })
    store.forget('bot_a')
    expect(open().list('bot_a')).toEqual({})
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, bots: {} })
  })

  it('drops an entry it cannot read and keeps the rest; an unreadable file follows each bot', () => {
    const { file, open } = storeIn()
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        bots: { bot_a: { conv_1: pin, conv_2: { mode: 'pin', setup: { agent: 'nope' } } } }
      })
    )
    expect(open().list('bot_a')).toEqual({ conv_1: pin })
    writeFileSync(file, '{not json')
    expect(open().get('bot_a', 'conv_1')).toEqual({ mode: 'inherit' })
  })
})
