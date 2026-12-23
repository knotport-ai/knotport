import { describe, expect, it } from 'vitest'
import type { Translate } from '../../../../i18n/use-translate'
import { nativeChatComposerPlaceholder } from './native-chat-composer-placeholder'

const english: Translate = (_key: string, words: string) => words

describe('nativeChatComposerPlaceholder', () => {
  it('offers the queue only while the agent works and the box can send', () => {
    const say = (hasPty: boolean, canSend: boolean, isWorking: boolean, afterStop?: 'queue') =>
      nativeChatComposerPlaceholder(hasPty, canSend, afterStop, english, isWorking)
    expect(say(true, true, true)).toBe('Add to the queue')
    expect(say(true, true, false)).not.toBe('Add to the queue')
    expect(say(true, true, true, 'queue')).toBe('Queue a message to run after the stop')
    expect(say(true, false, true)).toBe('Input is held by another device.')
    expect(say(false, true, true)).toMatch(/^No live terminal/)
  })
})
