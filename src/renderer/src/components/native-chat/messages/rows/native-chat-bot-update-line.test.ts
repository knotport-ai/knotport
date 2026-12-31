import { expect, it } from 'vitest'
import { translate } from '@/i18n/i18n'
import type {
  NativeChatMessage,
  NativeChatSubagentEntry,
  NativeChatTextBlock
} from '../../../../../../shared/native-chat/native-chat-types'
import { nativeChatSubagentHeadUpdate } from '../../subagents/native-chat-subagent-update'
import { nativeChatBotUpdateLine } from './native-chat-bot-update-line'

const row = (blocks: NativeChatMessage['blocks']): NativeChatMessage => ({
  id: 'r',
  role: 'system',
  source: 'transcript',
  timestamp: 1,
  blocks
})
const line = (message: NativeChatMessage) => nativeChatBotUpdateLine(message, translate).line
const notice = (fields: Partial<NativeChatTextBlock>) =>
  row([{ type: 'text', text: 'A line for older clients.', tone: 'notice', ...fields }])
const agent = (id: string, label: string): NativeChatSubagentEntry => ({
  id,
  label,
  state: 'completed'
})

it('words an edited soul or memory as its own row does', () => {
  expect(line(notice({ botContext: { botId: 'b', changed: ['soul'] } }))).toBe(
    'Updated soul applied'
  )
  expect(line(notice({ botContext: { botId: 'b', changed: ['soul', 'memory'] } }))).toBe(
    'Updated soul applied · Memory edited outside this chat'
  )
})

it('words a finished import and what was asked of whom', () => {
  expect(
    line(
      notice({
        botImportDone: {
          botId: 'b',
          app: 'Fernlog',
          name: 'Moss',
          created: [],
          stayed: [],
          paused: 0
        }
      })
    )
  ).toBe('Import finished')
  const request = { toBotId: 'p', toBotName: 'Pip', subject: 'Which list?', messageId: 'mail-1' }
  expect(line(notice({ botRequest: { ...request, purpose: 'question' } }))).toBe(
    'Asked Pip · Which list?'
  )
  expect(
    line(
      notice({
        sentSessionRequest: { purpose: 'handoff', recipient: 'Greenhouse', subject: 'Sort seeds' }
      })
    )
  ).toBe('Handed to Greenhouse · Sort seeds')
})

it('names one subagent and counts several', () => {
  const roster = (agents: NativeChatSubagentEntry[]) =>
    row([{ type: 'subagent-group', groupId: 'g', agents }])
  expect(line(roster([agent('a', 'Seed check')]))).toBe('Seed check')
  expect(line(roster([agent('a', 'Seed check'), agent('b', 'Soil check')]))).toBe('Ran 2 subagents')
  expect(
    line(nativeChatSubagentHeadUpdate({ agentId: 'a', entry: agent('a', 'Seed check') }))
  ).toBe('Seed check')
  expect(line(nativeChatSubagentHeadUpdate({ agentId: 'a', entry: undefined }))).toBe('Subagent')
})
