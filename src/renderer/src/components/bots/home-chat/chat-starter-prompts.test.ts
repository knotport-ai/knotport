import { describe, expect, it } from 'vitest'
import { SUPPORTED_UI_LOCALES } from '../../../../../shared/i18n/ui-locale'
import { chatStarterPrompts } from './chat-starter-prompts'

describe('starter prompts', () => {
  it('has three distinct, localized examples on first startup without any history', () => {
    const first = chatStarterPrompts('en', []).prompts
    expect(first.map(({ kind }) => kind)).toEqual(['plan', 'explain', 'check'])
    for (const locale of SUPPORTED_UI_LOCALES) {
      const result = chatStarterPrompts(locale, [])
      expect(result.prompts).toHaveLength(3)
      expect(new Set(result.prompts.map(({ draft }) => draft)).size).toBe(3)
      if (locale !== 'en') {
        expect(result.prompts.map(({ draft }) => draft)).not.toEqual(
          first.map(({ draft }) => draft)
        )
      }
    }
    expect(chatStarterPrompts('zh-TW', [])).toEqual(chatStarterPrompts('zh-Hant', []))
    expect(chatStarterPrompts('pt-BR', [])).toEqual(chatStarterPrompts('pt', []))
    expect(chatStarterPrompts('bad locale', [])).toEqual(chatStarterPrompts('en', []))
  })

  it('keeps same-scope work first and fills only empty slots', () => {
    const history = [
      { kind: 'continue' as const, title: 'the login investigation' },
      { kind: 'continue' as const, title: 'the login investigation' },
      { kind: 'review' as const, title: 'the release checklist' }
    ]
    expect(chatStarterPrompts('en', history).prompts).toEqual([
      { kind: 'continue', draft: 'Continue the login investigation' },
      { kind: 'review', draft: 'Review the release checklist' },
      { kind: 'plan', draft: 'Help me plan the next steps for a task' }
    ])
    const localized = chatStarterPrompts('zh', history).prompts[0]
    expect(localized).toEqual({ kind: 'continue', draft: '继续处理the login investigation' })
  })

  it('never exceeds three when history is available', () => {
    expect(
      chatStarterPrompts(
        'en',
        ['one', 'two', 'three', 'four'].map((title) => ({ kind: 'continue', title }))
      ).prompts.map(({ draft }) => draft)
    ).toEqual(['Continue one', 'Continue two', 'Continue three'])
  })
})
