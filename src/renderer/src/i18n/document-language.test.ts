// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { i18n, setRendererUiLanguage } from './i18n'

describe('document language', () => {
  afterEach(() => setRendererUiLanguage('en'))

  it('marks the document English once i18n initializes', () => {
    expect(i18n.language).toBe('en')
    expect(document.documentElement.lang).toBe('en')
  })

  it.each(['zh', 'zh-Hant', 'ja', 'ko', 'de'] as const)(
    'follows the UI language to %s and back',
    async (language) => {
      await setRendererUiLanguage(language)
      expect(document.documentElement.lang).toBe(language)

      await setRendererUiLanguage('en')
      expect(document.documentElement.lang).toBe('en')
    }
  )
})
