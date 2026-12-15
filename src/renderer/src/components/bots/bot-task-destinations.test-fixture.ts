import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeWorker } from '../../../../shared/bots/bot-chat-tree'

export const BOT: Bot = {
  id: 'bot-1',
  name: 'Builder',
  hostId: 'local',
  folder: 'builder',
  folderWorkspaceId: 'fw-builder',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'builder-home',
  sidebarOrder: 0,
  createdAt: 1,
  updatedAt: 1
}

export const HEADLESS_WORKER: BotChatTreeWorker = {
  key: 'worker-headless',
  title: 'Run server health check',
  branch: 'main',
  state: 'running',
  startedAt: 100,
  agent: 'codex',
  dispatchId: 'disp-1'
}
