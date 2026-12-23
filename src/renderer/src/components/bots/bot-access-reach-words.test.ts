import { KeyRound, Lock, LockOpen } from 'lucide-react'
import { expect, it } from 'vitest'
import { translate } from '@/i18n/i18n'
import { stampBotHost } from '@/lib/bot-catalog-snapshot'
import type { Bot } from '../../../../shared/bot-types'
import { reachWords } from './bot-access-reach-words'

const BOT: Bot = stampBotHost('local', {
  id: 'bot-1',
  name: 'Atlas',
  hostId: 'local',
  folder: 'atlas',
  folderWorkspaceId: 'fw-atlas',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'session-1',
  createdAt: 1,
  updatedAt: 1
})

it.each([
  ['ask', 'Ask for approval', Lock],
  ['auto', 'Approve for me', KeyRound],
  ['full-access', 'Full access', LockOpen]
] as const)('describes a bot starting in %s with that mode icon', (mode, label, icon) => {
  const words = reachWords(
    translate,
    BOT,
    { kind: 'permission', permission: { mode, fellBackFrom: null }, notes: [] },
    { computer: 'Mac' }
  )
  expect(words.title).toContain(label)
  expect(words.Icon).toBe(icon)
})
