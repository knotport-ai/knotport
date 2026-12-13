import { describe, expect, it } from 'vitest'
import { parseBotPackage } from './bot-package'

function sharedAvatar(avatar: Record<string, unknown>) {
  const { bot, droppedKeys } = parseBotPackage({
    schemaVersion: 1,
    name: 'Release notes',
    avatar,
    purpose: 'Drafts release notes.',
    agentHint: 'claude',
    skills: [],
    tools: [],
    connectors: [],
    schedules: [],
    eventSuggestions: [],
    memory: []
  })
  return { avatar: bot.avatar, droppedKeys }
}

describe('a shared picture', () => {
  it('keeps the archive image', () => {
    expect(sharedAvatar({ image: 'avatar.png' })).toEqual({
      avatar: { image: 'avatar.png' },
      droppedKeys: []
    })
  })

  it("opens an older Knotport's package that names a mascot, with no picture", () => {
    expect(sharedAvatar({ mascot: 'H1', color: '#f4c4cf', outfit: 'tie' }).avatar).toBeUndefined()
  })
})
