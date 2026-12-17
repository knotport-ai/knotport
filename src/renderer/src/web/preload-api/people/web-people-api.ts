import type { PreloadApi } from '../../../../../preload/api-types'
import { noopUnsubscribe } from '../web-storage'

// People and direct chat run in the desktop's main process only; the web client is never signed in to the sync service.
const OFF = { ok: false, error: { kind: 'off' } } as const

export function createWebPeopleApi(): Partial<PreloadApi> {
  return {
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
      confirmDeviceWithProof: () => Promise.resolve(OFF)
    },
    chat: {
      refreshBotDirectory: () => Promise.resolve(false),
      snapshot: () => Promise.resolve({ status: 'off' }),
      onChanged: () => noopUnsubscribe,
      open: () => Promise.resolve(OFF),
      history: () => Promise.resolve(OFF),
      groupHistory: () => Promise.resolve(OFF),
      send: () => Promise.resolve(OFF),
      retry: () => Promise.resolve(OFF),
      discard: () => Promise.resolve(OFF),
      deleteMessage: () => Promise.resolve(OFF),
      markRead: () => Promise.resolve(OFF),
      createGroup: () => Promise.resolve(OFF),
      updateGroup: () => Promise.resolve(OFF),
      addGroupMembers: () => Promise.resolve(OFF),
      removeGroupMember: () => Promise.resolve(OFF),
      leaveGroup: () => Promise.resolve(OFF),
      transferGroupOwner: () => Promise.resolve(OFF),
      closeGroup: () => Promise.resolve(OFF),
      createGroupInvite: () => Promise.resolve(OFF),
      listGroupInvites: () => Promise.resolve(OFF),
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
      completeDelegation: () => Promise.resolve(OFF),
      declineDelegation: () => Promise.resolve(OFF),
      passToPersonDelegation: () => Promise.resolve(OFF),
      failDelegation: () => Promise.resolve(OFF),
      withdrawDelegation: () => Promise.resolve(OFF),
      ensureScope: () =>
        Promise.resolve({
          scopeKey: '',
          scopeDir: '',
          memoryFilePath: '',
          memoryDir: '',
          filesDir: ''
        }),
      privateCopilotSnapshot: () => Promise.resolve({ status: 'off' }),
      onPrivateCopilotChanged: () => noopUnsubscribe,
      privateCopilotSetConfig: () =>
        Promise.resolve({ ok: false, error: 'Private Copilot is only available on desktop.' }),
      privateCopilotDismissSuggestion: () =>
        Promise.resolve({ ok: false, error: 'Private Copilot is only available on desktop.' }),
      privateCopilotDismissAllSuggestions: () =>
        Promise.resolve({ ok: false, error: 'Private Copilot is only available on desktop.' }),
      privateCopilotSaveTask: () =>
        Promise.resolve({ ok: false, error: 'Private Copilot is only available on desktop.' }),
      privateCopilotDelegateTask: () =>
        Promise.resolve({ ok: false, error: 'Private Copilot is only available on desktop.' }),
      privateCopilotCancelTask: () =>
        Promise.resolve({ ok: false, error: 'Private Copilot is only available on desktop.' }),
      privateCopilotMarkNotificationsRead: () =>
        Promise.resolve({ ok: false, error: 'Private Copilot is only available on desktop.' })
    }
  }
}
