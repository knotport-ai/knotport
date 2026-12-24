import {
  BotAvatarDraw,
  BotAvatarDrawCancel
} from '../../../../shared/rpc-contract/bot-avatar-params'
import { cancelAvatarRun, runAvatarStudio } from '../../../bots/avatar-studio/avatar-studio-run'
import { defineMethod, notShared } from '../core'

/** Draws a bot's picture with an agent signed in on this computer; nothing is saved to a bot until its
 *  window uploads the one the person picks. */
export const BOT_AVATAR_STUDIO_METHODS = [
  defineMethod({
    name: 'bots.avatar.draw',
    ...notShared('workspace'),
    params: BotAvatarDraw,
    handler: (params, { runtime, signal }) => {
      runtime.bots.assertEnabled()
      return runAvatarStudio(
        params,
        {
          resolvers: runtime.getCommitMessageAgentEnvironmentResolvers(),
          command: runtime.requireStore().getSettings().agentCmdOverrides?.[params.agent]
        },
        signal
      )
    }
  }),
  defineMethod({
    name: 'bots.avatar.cancelDraw',
    ...notShared('workspace'),
    params: BotAvatarDrawCancel,
    handler: ({ requestId }) => ({ canceled: cancelAvatarRun(requestId) })
  })
]
