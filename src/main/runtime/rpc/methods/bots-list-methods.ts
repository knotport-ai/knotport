import { SHARE_SCOPED } from '../../../../shared/bots/bot-share-rpc-methods'
import { botCodeWork } from '../../../../shared/bots/bot-code-work'
import { BotRoster } from '../../../../shared/rpc-contract/bots-params'
import { readPairedBotRosters, withPairedBotRosters } from '../../../bots/paired-bot-rosters'
import { connectedClientRosters } from '../../orchestration/federation/client-asks/client-ask-listeners'
import { botOfSession } from '../../../bots/bot-session-tabs'
import { botChatsSummary, readBotChats } from './bots-chats'
import { defineMethod } from '../core'
import { listedBotsFacts, listedNeedsYouFacts, needsLegacyBotCounts } from './bots-list-facts'
import { normalizeBotSidebarView } from '../../../../shared/bots/bot-sidebar-view'
import { knotportSignInServer } from '../../../bots/knotport-sign-in-server'
import { botShareScopeOf } from '../../../bots/team-share/bot-share-chats'
import { botShareScopedView } from '../../../bots/team-share/bot-share-scoped-view'
import { sharedPeerBotsField } from '../../../bots/shared-peer-bots'

export const BOT_LIST_METHODS = [
  defineMethod({
    name: 'bots.list',
    permission: 'workspace',
    share: SHARE_SCOPED,
    params: null,
    // webhooks: whether this host's Knotport Cloud takes them, so a bot can be offered webhook.call;
    // threadReplies: whether it binds an event's run to its thread, for --results-to thread.
    // githubEvents2: whether it sends GitHub's newer events and label=, for trigger-options.
    // githubWorkflows: whether it sends github.workflow_finished, for trigger-options.
    // githubCiFinished: whether it sends github.ci_finished, for trigger-options and watch-pr.
    // waits: each bot's active waits; needsYou: its visible Needs you items for this caller.
    // connectorNeedsSignIn: Knotport Cloud refused this host's sign-in, so nothing reaches its bots.
    // connectorStatus: signed out, needs sign-in (the app is signed in but the connector refuses it),
    // can't reach Knotport Cloud, refused (connectorMessage says why), or ok; absent without Knotport Cloud.
    // signInServer: this host's name when it is a headless server, whose signed-out copy names it;
    // null with a window (an older host omits it, so the CLI can't tell which).
    handler: async (_params, context) => {
      const { runtime } = context
      const listing = runtime.bots.listing()
      const share = botShareScopedView(context)
      const scope = botShareScopeOf(context)
      const legacy = needsLegacyBotCounts(context)
      if (share && scope) {
        // None of this host's own state; the teammate's own Needs you count.
        return {
          bots: share['bots.list'](listing.bots),
          botsEnabled: listing.botsEnabled,
          ...(await listedNeedsYouFacts(runtime, { legacy, teammate: scope }))
        }
      }
      const webhooks = runtime.getWebhooks()
      const signInServer = knotportSignInServer(runtime)
      const codeWorkDefault = botCodeWork(null, runtime.requireStore().getSettings())
      return {
        ...listing,
        // An empty map, not an absent one, says this host keeps item marks: clients tell it from an older host.
        bots: listing.bots.map((bot) => ({
          ...bot,
          codeWorkDefault,
          itemActivityMarks: bot.itemActivityMarks ?? {}
        })),
        // The host's Bot options, so a phone lists its bots as this sidebar does.
        botSidebarView: normalizeBotSidebarView(runtime.getUIState().botSidebarView),
        ...(listing.bots.length > 0 ? await listedBotsFacts(runtime, legacy) : {}),
        ...(await sharedPeerBotsField()),
        ...(webhooks ? { webhooks: webhooks.advertised() } : {}),
        ...(runtime.getConnectorCloud()?.botListFacts() ?? {
          threadReplies: false,
          githubEvents2: false,
          githubWorkflows: false,
          githubCiFinished: false
        }),
        signInServer
      }
    }
  }),
  defineMethod({
    name: 'bots.roster',
    permission: 'workspace',
    share: SHARE_SCOPED,
    params: BotRoster,
    handler: async (params, context) => {
      const { runtime } = context
      const share = botShareScopedView(context)
      if (share) {
        return { bots: share['bots.roster']() }
      }
      // A session id names a chat only on its own host, so a paired client's claim names none.
      const caller =
        context.pairedDeviceId === undefined && params.callerSessionId
          ? botOfSession(runtime.bots, params.callerSessionId)
          : null
      const callerSessionId = caller ? params.callerSessionId : undefined
      const records = runtime.bots.list()
      // A paired client reads each server itself, so only a host's own callers fan out.
      const paired =
        params.allComputers && context.pairedDeviceId === undefined
          ? readPairedBotRosters(runtime).then((rosters) => {
              runtime.pairedBotRosters.remember(rosters, { complete: true })
              return rosters
            })
          : null
      const own = await Promise.all(
        (await runtime.bots.roster()).map(async (rosterEntry) => {
          const bot = records.find((record) => record.id === rosterEntry.id)
          // Unreadable chats leave the list printing, without that line.
          const chats =
            bot && !params.withoutChats
              ? await Promise.resolve()
                  .then(() => readBotChats(runtime, bot, callerSessionId ?? null))
                  .then(botChatsSummary)
                  .catch(() => null)
              : null
          const entry = chats ? { ...rosterEntry, chats } : rosterEntry
          return entry.id === caller?.id ? { ...entry, self: true as const } : entry
        })
      )
      const listed = paired ? withPairedBotRosters(own, await paired) : { bots: own }
      // Computers paired to this one, connected now, and the bots each lets this Knotport's agents ask:
      // only for this host's own callers, so a paired computer reading it never lists itself.
      const clients = paired ? connectedClientRosters(runtime) : []
      const peers = context.pairedDeviceId === undefined ? await sharedPeerBotsField() : {}
      return { ...listed, ...(clients.length > 0 ? { clients } : {}), ...peers }
    }
  })
]
