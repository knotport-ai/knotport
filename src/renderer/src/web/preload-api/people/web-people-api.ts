import { translate } from '@/i18n/i18n'
import type { PreloadApi } from '../../../../../preload/api-types'
import { noopUnsubscribe } from '../web-storage'

// People and direct chat run in the desktop's main process only; the web client is never signed in to the sync service.
const OFF = { ok: false, error: { kind: 'off' } } as const

function desktopOnly() {
  return Promise.resolve({
    ok: false as const,
    error: translate('privateCopilot.desktopOnly', 'Private Copilot is only available on desktop.')
  })
}

export function createWebPeopleApi(): Partial<PreloadApi> {
  return {
    invites: {
      onPending: () => noopUnsubscribe,
      peekPending: () => Promise.resolve(null),
      clearPending: () => Promise.resolve(),
      resolve: () => Promise.resolve(OFF),
      redeem: () => Promise.resolve(OFF),
      prepareChat: () => Promise.resolve(OFF),
      createPersonal: () => Promise.resolve(OFF),
      listPersonal: () => Promise.resolve(OFF),
      revokePersonal: () => Promise.resolve(OFF)
    },
    people: {
      snapshot: () => Promise.resolve({ status: 'off' }),
      onChanged: () => noopUnsubscribe,
      refresh: () => Promise.resolve(),
      lookUp: () => Promise.resolve(OFF),
      contactProfile: () => Promise.resolve(OFF),
      setContactNote: () => Promise.resolve(OFF),
      sendRequest: () => Promise.resolve(OFF),
      accept: () => Promise.resolve(OFF),
      decline: () => Promise.resolve(OFF),
      remove: () => Promise.resolve(OFF),
      permissions: () => Promise.resolve(OFF),
      setPermissions: () => Promise.resolve(OFF),
      accountProfile: () => Promise.resolve(OFF),
      updateAccountProfile: () => Promise.resolve(OFF),
      accountSecurity: () => Promise.resolve(OFF),
      revokeAccountSession: () => Promise.resolve(OFF),
      confirmAccountDevice: () => Promise.resolve(OFF),
      requestDeviceConfirmationCode: () => Promise.resolve(OFF),
      confirmDeviceWithProof: () => Promise.resolve(OFF),
      searchImage: () => Promise.resolve(OFF)
    },
    chat: {
      refreshBotDirectory: () => Promise.resolve(false),
      rebindBots: () => Promise.resolve(false),
      snapshot: () => Promise.resolve({ status: 'off' }),
      onChanged: () => noopUnsubscribe,
      open: () => Promise.resolve(OFF),
      history: () => Promise.resolve(OFF),
      groupHistory: () => Promise.resolve(OFF),
      send: () => Promise.resolve(OFF),
      retry: () => Promise.resolve(OFF),
      discard: () => Promise.resolve(OFF),
      editMessage: () => Promise.resolve(OFF),
      deleteMessage: () => Promise.resolve(OFF),
      markRead: () => Promise.resolve(OFF),
      cancelAgentRun: () => Promise.resolve(OFF),
      createGroup: () => Promise.resolve(OFF),
      updateGroup: () => Promise.resolve(OFF),
      setConversationMuted: () => Promise.resolve(OFF),
      addGroupMembers: () => Promise.resolve(OFF),
      removeGroupMember: () => Promise.resolve(OFF),
      leaveGroup: () => Promise.resolve(OFF),
      transferGroupOwner: () => Promise.resolve(OFF),
      closeGroup: () => Promise.resolve(OFF),
      createGroupInvite: () => Promise.resolve(OFF),
      listGroupInvites: () => Promise.resolve(OFF),
      updateGroupInvite: () => Promise.resolve(OFF),
      listGroupJoinRequests: () => Promise.resolve(OFF),
      decideGroupJoinRequest: () => Promise.resolve(OFF),
      onJoinRequestsChanged: () => noopUnsubscribe,
      revokeGroupInvite: () => Promise.resolve(OFF),
      previewGroupInvite: () => Promise.resolve(OFF),
      acceptGroupInvite: () => Promise.resolve(OFF),
      inviteGroupBot: () => Promise.resolve(OFF),
      updateGroupBot: () => Promise.resolve(OFF),
      removeGroupBot: () => Promise.resolve(OFF),
      requestGroupBot: () => Promise.resolve(OFF),
      listMessageReaders: () => Promise.resolve(OFF),
      listDelegations: () => Promise.resolve(OFF),
      getDelegation: () => Promise.resolve(OFF),
      createDelegation: () => Promise.resolve(OFF),
      acceptDelegation: () => Promise.resolve(OFF),
      askBackDelegation: () => Promise.resolve(OFF),
      answerDelegation: () => Promise.resolve(OFF),
      commentDelegation: () => Promise.resolve(OFF),
      completeDelegation: () => Promise.resolve(OFF),
      declineDelegation: () => Promise.resolve(OFF),
      passToPersonDelegation: () => Promise.resolve(OFF),
      failDelegation: () => Promise.resolve(OFF),
      withdrawDelegation: () => Promise.resolve(OFF),
      pauseDiscussion: () => Promise.resolve(OFF),
      resumeDiscussion: () => Promise.resolve(OFF),
      extendDiscussion: () => Promise.resolve(OFF),
      approveDiscussion: () => Promise.resolve(OFF),
      closeDiscussion: () => Promise.resolve(OFF),
      listDiscussionEvents: () => Promise.resolve(OFF),
      continueDiscussion: () => Promise.resolve(OFF),
      takeOverDiscussion: () => Promise.resolve(OFF),
      handBackDiscussion: () => Promise.resolve(OFF),
      decideDiscussion: () => Promise.resolve(OFF),
      answerDiscussionQuestion: () => Promise.resolve(OFF),
      discussionTimeline: () => Promise.resolve(OFF),
      writeDiscussionTurn: () => Promise.resolve(OFF),
      retryDiscussion: () => Promise.resolve(OFF),
      discussionSignoff: () => Promise.resolve(OFF),
      setDiscussionSignoff: () => Promise.resolve(OFF),
      listSignoffPolicies: () => Promise.resolve(OFF),
      effectiveSignoff: () => Promise.resolve(OFF),
      putSignoffPolicy: () => Promise.resolve(OFF),
      deleteSignoffPolicy: () => Promise.resolve(OFF),
      ensureScope: () =>
        Promise.resolve({
          scopeKey: '',
          scopeDir: '',
          memoryFilePath: '',
          memoryDir: '',
          filesDir: ''
        }),
      summarizeConversation: () => Promise.resolve({ ok: false, error: 'failed' }),
      privateCopilotSnapshot: () => Promise.resolve({ status: 'off' }),
      onPrivateCopilotChanged: () => noopUnsubscribe,
      privateCopilotSetConfig: desktopOnly,
      privateCopilotDismissSuggestion: desktopOnly,
      privateCopilotDismissAllSuggestions: desktopOnly,
      privateCopilotSaveTask: desktopOnly,
      privateCopilotDelegateTask: desktopOnly,
      privateCopilotCancelTask: desktopOnly,
      privateCopilotMarkNotificationsRead: desktopOnly
    }
  }
}
