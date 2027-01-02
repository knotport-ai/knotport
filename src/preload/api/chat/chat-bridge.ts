import { ipcRenderer } from 'electron'
import { CONVERSATION_SUMMARY_CHANNEL } from '../../../shared/conversations/conversation-summary'
import {
  CHAT_CHANGED_CHANNEL,
  CHAT_IPC_CHANNELS,
  JOIN_REQUESTS_CHANGED_CHANNEL,
  type ChatChangedEvent,
  type GroupJoinRequestsChangedEvent
} from '../../../shared/conversations/chat-view'
import {
  PRIVATE_COPILOT_CHANGED_CHANNEL,
  PRIVATE_COPILOT_IPC_CHANNELS,
  type PrivateCopilotChangedEvent
} from '../../../shared/conversations/private-copilot'
import type { PreloadApi } from '../../api-types'

export const chatApi = {
  snapshot: () => ipcRenderer.invoke(CHAT_IPC_CHANNELS.snapshot),
  refreshBotDirectory: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.refreshBotDirectory, args),
  rebindBots: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.rebindBots, args),
  onChanged: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, event: ChatChangedEvent) => callback(event)
    ipcRenderer.on(CHAT_CHANGED_CHANNEL, listener)
    return () => ipcRenderer.removeListener(CHAT_CHANGED_CHANNEL, listener)
  },
  open: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.open, args),
  history: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.history, args),
  groupHistory: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.groupHistory, args),
  send: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.send, args),
  retry: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.retry, args),
  discard: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.discard, args),
  editMessage: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.editMessage, args),
  deleteMessage: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.deleteMessage, args),
  markRead: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.markRead, args),
  cancelAgentRun: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.cancelAgentRun, args),
  createGroup: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.createGroup, args),
  updateGroup: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.updateGroup, args),
  setConversationMuted: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.setConversationMuted, args),
  addGroupMembers: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.addGroupMembers, args),
  removeGroupMember: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.removeGroupMember, args),
  leaveGroup: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.leaveGroup, args),
  transferGroupOwner: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.transferGroupOwner, args),
  closeGroup: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.closeGroup, args),
  createGroupInvite: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.createGroupInvite, args),
  listGroupInvites: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.listGroupInvites, args),
  updateGroupInvite: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.updateGroupInvite, args),
  listGroupJoinRequests: (args) =>
    ipcRenderer.invoke(CHAT_IPC_CHANNELS.listGroupJoinRequests, args),
  decideGroupJoinRequest: (args) =>
    ipcRenderer.invoke(CHAT_IPC_CHANNELS.decideGroupJoinRequest, args),
  onJoinRequestsChanged: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, event: GroupJoinRequestsChangedEvent) =>
      callback(event)
    ipcRenderer.on(JOIN_REQUESTS_CHANGED_CHANNEL, listener)
    return () => ipcRenderer.removeListener(JOIN_REQUESTS_CHANGED_CHANNEL, listener)
  },
  revokeGroupInvite: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.revokeGroupInvite, args),
  previewGroupInvite: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.previewGroupInvite, args),
  acceptGroupInvite: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.acceptGroupInvite, args),
  inviteGroupBot: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.inviteGroupBot, args),
  updateGroupBot: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.updateGroupBot, args),
  removeGroupBot: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.removeGroupBot, args),
  requestGroupBot: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.requestGroupBot, args),
  listMessageReaders: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.listMessageReaders, args),
  listDelegations: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.listDelegations, args),
  getDelegation: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.getDelegation, args),
  createDelegation: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.createDelegation, args),
  acceptDelegation: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.acceptDelegation, args),
  askBackDelegation: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.askBackDelegation, args),
  answerDelegation: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.answerDelegation, args),
  commentDelegation: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.commentDelegation, args),
  completeDelegation: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.completeDelegation, args),
  declineDelegation: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.declineDelegation, args),
  passToPersonDelegation: (args) =>
    ipcRenderer.invoke(CHAT_IPC_CHANNELS.passToPersonDelegation, args),
  failDelegation: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.failDelegation, args),
  withdrawDelegation: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.withdrawDelegation, args),
  pauseDiscussion: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.pauseDiscussion, args),
  resumeDiscussion: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.resumeDiscussion, args),
  extendDiscussion: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.extendDiscussion, args),
  approveDiscussion: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.approveDiscussion, args),
  closeDiscussion: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.closeDiscussion, args),
  listDiscussionEvents: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.listDiscussionEvents, args),
  continueDiscussion: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.continueDiscussion, args),
  takeOverDiscussion: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.takeOverDiscussion, args),
  handBackDiscussion: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.handBackDiscussion, args),
  decideDiscussion: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.decideDiscussion, args),
  answerDiscussionQuestion: (args) =>
    ipcRenderer.invoke(CHAT_IPC_CHANNELS.answerDiscussionQuestion, args),
  discussionTimeline: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.discussionTimeline, args),
  writeDiscussionTurn: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.writeDiscussionTurn, args),
  retryDiscussion: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.retryDiscussion, args),
  discussionSignoff: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.discussionSignoff, args),
  setDiscussionSignoff: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.setDiscussionSignoff, args),
  listSignoffPolicies: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.listSignoffPolicies, args),
  effectiveSignoff: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.effectiveSignoff, args),
  putSignoffPolicy: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.putSignoffPolicy, args),
  deleteSignoffPolicy: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.deleteSignoffPolicy, args),
  ensureScope: (args) => ipcRenderer.invoke(CHAT_IPC_CHANNELS.ensureScope, args),
  summarizeConversation: (args) => ipcRenderer.invoke(CONVERSATION_SUMMARY_CHANNEL, args),
  privateCopilotSnapshot: () => ipcRenderer.invoke(PRIVATE_COPILOT_IPC_CHANNELS.snapshot),
  onPrivateCopilotChanged: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, event: PrivateCopilotChangedEvent) =>
      callback(event)
    ipcRenderer.on(PRIVATE_COPILOT_CHANGED_CHANNEL, listener)
    return () => ipcRenderer.removeListener(PRIVATE_COPILOT_CHANGED_CHANNEL, listener)
  },
  privateCopilotSetConfig: (args) =>
    ipcRenderer.invoke(PRIVATE_COPILOT_IPC_CHANNELS.setConfig, args),
  privateCopilotDismissSuggestion: (args) =>
    ipcRenderer.invoke(PRIVATE_COPILOT_IPC_CHANNELS.dismissSuggestion, args),
  privateCopilotDismissAllSuggestions: (args) =>
    ipcRenderer.invoke(PRIVATE_COPILOT_IPC_CHANNELS.dismissAllSuggestions, args),
  privateCopilotSaveTask: (args) => ipcRenderer.invoke(PRIVATE_COPILOT_IPC_CHANNELS.saveTask, args),
  privateCopilotDelegateTask: (args) =>
    ipcRenderer.invoke(PRIVATE_COPILOT_IPC_CHANNELS.delegateTask, args),
  privateCopilotCancelTask: (args) =>
    ipcRenderer.invoke(PRIVATE_COPILOT_IPC_CHANNELS.cancelTask, args),
  privateCopilotMarkNotificationsRead: (args) =>
    ipcRenderer.invoke(PRIVATE_COPILOT_IPC_CHANNELS.markNotificationsRead, args)
} satisfies PreloadApi['chat']
