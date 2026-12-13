import { describe, expect, it } from 'vitest'
import { BotIdSchema, type MessageMentionView } from '../../../../shared/conversations/chat-view'
import { splitMessageBodyWithMentions } from './message-mention-segments'

describe('splitMessageBodyWithMentions', () => {
  it('highlights multi-word bot mentions from message.mentions', () => {
    const mentions: MessageMentionView[] = [
      { kind: 'bot', botId: BotIdSchema.parse('remember-anything'), label: 'Remember anything' }
    ]
    const segments = splitMessageBodyWithMentions('@Remember anything  hi', mentions)
    expect(segments).toEqual([
      { kind: 'mention', text: '@Remember anything', mentionKind: 'bot' },
      { kind: 'text', text: '  hi' }
    ])
  })

  it('prefers longest matching label and highlights multiple mentions', () => {
    const segments = splitMessageBodyWithMentions(
      'Hey @Remember anything and @Sam York, cc @everyone!',
      [
        { kind: 'bot', botId: BotIdSchema.parse('bot-1'), label: 'Remember' },
        { kind: 'bot', botId: BotIdSchema.parse('bot-2'), label: 'Remember anything' }
      ],
      [{ kind: 'person', label: 'Sam York' }]
    )
    expect(segments).toEqual([
      { kind: 'text', text: 'Hey ' },
      { kind: 'mention', text: '@Remember anything', mentionKind: 'bot' },
      { kind: 'text', text: ' and ' },
      { kind: 'mention', text: '@Sam York', mentionKind: 'person' },
      { kind: 'text', text: ', cc ' },
      { kind: 'mention', text: '@everyone', mentionKind: 'everyone' },
      { kind: 'text', text: '!' }
    ])
  })

  it('does not highlight email addresses or mid-word @ symbols', () => {
    const segments = splitMessageBodyWithMentions('Send to alice@everyone.com please', [])
    expect(segments).toEqual([{ kind: 'text', text: 'Send to alice@everyone.com please' }])
  })

  it('falls back to highlighting single-token handle when mention label was omitted', () => {
    const mentions: MessageMentionView[] = [{ kind: 'bot', botId: BotIdSchema.parse('helper-bot') }]
    const segments = splitMessageBodyWithMentions('Ask @helper-bot now', mentions)
    expect(segments).toEqual([
      { kind: 'text', text: 'Ask ' },
      { kind: 'mention', text: '@helper-bot', mentionKind: 'bot' },
      { kind: 'text', text: ' now' }
    ])
  })
})
