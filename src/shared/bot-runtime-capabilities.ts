// Host serves bots to phones: the bot and automation routes, bots.activity and a phone's bots.update. Older hosts lack it, so the page keeps plain folder rows.
export const BOTS_MOBILE_RUNTIME_CAPABILITY = 'bots.mobile.v1' as const

// Host lets a phone create a bot (bots.create); an older host keeps creating on the desktop only.
export const BOTS_CREATE_RUNTIME_CAPABILITY = 'bots.create.v1' as const

export const BOTS_GROUPS_RUNTIME_CAPABILITY = 'bots.groups.v1' as const

// Host signs a bot in to its apps for any device (bots.tools.signIn.*); an older host has no way to from a phone or paired desktop.
export const BOTS_TOOLS_OWNED_SIGN_IN_RUNTIME_CAPABILITY = 'bots.tools.owned-sign-in.v1' as const

// Host sets up its bots' Slack, Linear and GitHub for any paired client (bots.slack/linear/github/connect.*); an older host only from its own window.
export const BOTS_CONNECTORS_RUNTIME_CAPABILITY = 'bots.connectors.v1' as const

export const BOTS_SLACK_SCOPED_REMOVE_RUNTIME_CAPABILITY = 'bots.slack.scoped-remove.v1' as const

// Host creates bots from built-in template packages (bots.create fromTemplate); an older host knows only the
// five seed-only templates, and its enum rejects any other templateId.
export const BOTS_TEMPLATES_RUNTIME_CAPABILITY = 'bots.templates.v2' as const

// Host reads `[Bot: …](bot-chat:<bot>/<chat>)` and tells the agent that chat's `--chat`; an older host
// ignores the link, so a client offers chat picks only where this is advertised.
export const BOTS_CHAT_MENTIONS_RUNTIME_CAPABILITY = 'bots.chat-mentions.v1' as const

// Host checks linked-chat authority at open commit; the served phone page selects the exact item.
export const BOTS_SESSION_LINKS_RUNTIME_CAPABILITY = 'bots.session-links.v1' as const

// Host serves a bot's items to phones (bots.items.owner.* routed for them, Needs you counts on bots.list);
// an older host refuses a phone's item calls, so the phone keeps its bot sheet without Items.
export const BOTS_ITEMS_RUNTIME_CAPABILITY = 'bots.items.v1' as const

// Host takes chat attachments on the owner's item comments (bots.items.owner.comment `images`, store
// `@path`s in text) and mails images to the item's chat; an older host takes text only.
export const BOTS_ITEM_COMMENT_ATTACHMENTS_RUNTIME_CAPABILITY =
  'bots.item-comment-attachments.v1' as const

// Item uploads can start independently of the lifetime of the conversation that filed the item.
export const BOTS_ITEM_ATTACHMENT_STAGING_RUNTIME_CAPABILITY =
  'bots.item-attachment-staging.v1' as const

// Host dedupes the owner's item comments by `requestId` (bots.items.owner.comment): a repeat returns the
// comment already made. An older host refuses the field, so a client sends it only where advertised.
export const BOTS_ITEM_COMMENT_REQUEST_ID_RUNTIME_CAPABILITY =
  'bots.item-comment-request-id.v1' as const

// Host takes `questionId` on the owner's item comments (bots.items.owner.comment) and refuses a comment
// aimed at a question the agent has since replaced. An older host refuses the field.
export const BOTS_ITEM_COMMENT_QUESTION_ID_RUNTIME_CAPABILITY =
  'bots.item-comment-question-id.v1' as const

// A comment can name one zero-based questionLine on its questionId. The host rejects stale
// or already answered lines in the same transaction that writes the reply.
export const BOTS_ITEM_COMMENT_LINE_RUNTIME_CAPABILITY = 'bots.item-comment-line.v1' as const

// Host takes `plain` on the owner's item comments (bots.items.owner.comment): a comment that answers no
// question, even while the agent waits on one. An older host refuses the field.
export const BOTS_ITEM_COMMENT_PLAIN_RUNTIME_CAPABILITY = 'bots.item-comment-plain.v1' as const

// Host takes `skills` on the owner's item comments (bots.items.owner.comment) and names each skill's
// file in the comment's mail. An older host refuses the field.
export const BOTS_ITEM_COMMENT_SKILLS_RUNTIME_CAPABILITY = 'bots.item-comment-skills.v1' as const

// Host takes `skipped` on the owner's item comments (bots.items.owner.comment): an answer sent with the
// ask's other questions skipped, which closes them and names them in the mail. An older host refuses the field.
export const BOTS_ITEM_COMMENT_SKIPPED_RUNTIME_CAPABILITY = 'bots.item-comment-skipped.v1' as const

// Host keeps a window's drawing of a bot's face as its Slack icon (bots.avatar.slackIcon.wanted, .upload); a
// window draws one only where this is advertised, and only for the look the host asks for.
export const BOTS_SLACK_ICON_RUNTIME_CAPABILITY = 'bots.slack-icon.v1' as const

// Host takes chat image attachments on group room posts (bots.groups.send `images`, store `@path`s in text)
// and delivers them as image blocks to addressed members; an older host takes text only.
export const BOTS_GROUP_ATTACHMENTS_RUNTIME_CAPABILITY = 'bots.group-attachments.v1' as const

// Host keeps each bot's Home pinned first and its side chats unpinned in what it serves; an older host
// leaves pins to each client, so a client shows the Home rule only where this is advertised.
export const BOTS_HOME_PIN_RUNTIME_CAPABILITY = 'bots.home-pin.v1' as const

// Host has the Waiting item status (bots.items.owner.status `waiting` with `note`), and clients send it
// too: a host shows Waiting only to a client that reads it, and as In progress to one that doesn't.
export const BOTS_ITEM_WAITING_CAPABILITY = 'bots.item-waiting.v1' as const

/** This client can display Needs you items after the age cutoff. */
export const BOTS_PERSISTENT_NEEDS_YOU_CAPABILITY = 'bots.persistent-needs-you.v1' as const

// Clients send this when they draw an item's `wait_ended` events; an older client draws an unknown event
// as a blank line, so the host leaves those events out of its reads.
export const ITEM_WAIT_ENDED_CAPABILITY = 'items.wait-ended.v1' as const

// Host cancels an item for the owner with no reason (bots.items.owner.status `canceled`); an older host
// refuses one, so a client sends it a plain reason (botItemStatusFields).
export const BOTS_ITEM_CANCEL_NO_REASON_CAPABILITY = 'bots.item-cancel-no-reason.v1' as const

// Host lets a phone change who Slack replies post as (bots.slack.setPostAs); an older host refuses it, so the
// phone keeps the read-only row.
export const BOTS_SLACK_POST_AS_RUNTIME_CAPABILITY = 'bots.slack-post-as.v1' as const

// Host lets a phone run Google's sign-in (google.signIn.start/wait/cancel), its page in Knotport's browser there;
// an older host refuses those calls, so the phone hands that step to the computer.
export const BOTS_GOOGLE_PHONE_SIGN_IN_RUNTIME_CAPABILITY = 'bots.google-phone-sign-in.v1' as const

// Host lets a teammate's Knotport that advertises it work in a shared agent's workspaces (its home and its
// workers' worktrees), each list scoped to them; an older host, or a teammate's older Knotport, keeps chats and files.
export const BOTS_SHARE_WORKSPACES_CAPABILITY = 'bots.share-workspaces.v1' as const

// Host lets a workspace teammate's connection act in another teammate's workspace of the shared agent,
// as the owner's window does (`teammateView` on its device-key auth); an older host refuses that auth.
export const BOTS_SHARE_TEAMMATE_VIEWS_CAPABILITY = 'bots.share-teammate-views.v1' as const

// Host lets a workspace teammate's connection act in the owner's own workspace of the shared agent
// (`teammateView` naming the owner); an older host refuses that view.
export const BOTS_SHARE_OWNER_VIEW_CAPABILITY = 'bots.share-owner-view.v1' as const

// Host lets a teammate add, sign in to and remove the shared agent's connectors as its owner does; an
// older host refuses those calls, so a teammate's Knotport shows its connectors read-only there.
export const BOTS_SHARE_CONNECTOR_ACTIONS_CAPABILITY = 'bots.share-connector-actions.v1' as const

// Host lets the owner's own paired device act in a teammate's workspace of a shared agent, as the
// owner's window there does (`teammateView` with `botId` on its auth); an older host refuses that auth.
export const BOTS_SHARE_PAIRED_OWNER_VIEWS_CAPABILITY = 'bots.share-paired-owner-views.v1' as const

// Host lets a phone finish a sign-in in its own browser when nothing can show the page: Linear's and GitHub's
// trip ends at "Open Knotport" (bots.connect.start `returnTo`), and Google's address is pasted (google.finishSignIn).
export const CONNECTOR_SIGN_IN_ON_PHONE_RUNTIME_CAPABILITY =
  'connectors.sign-in-on-phone.v1' as const

export const BOTS_CONNECTOR_GROUP_RUNTIME_CAPABILITY = 'bots.connector-group.v1' as const

// Host serves bots.offer.answer: an offer card's answers reach the bot as queued card answers, never
// steering its running turn. An older host only takes them typed.
export const BOTS_OFFER_ANSWER_RUNTIME_CAPABILITY = 'bots.offer-answer.v1' as const

// Host takes `agent` on bots.createOffer and puts it on the card; an older host drops it, and the card
// would make the bot on its proposer's agent, so the CLI sends it only where this is advertised.
export const BOTS_CREATE_OFFER_AGENT_RUNTIME_CAPABILITY = 'bots.create-offer-agent.v1' as const

// Older proposers drop `on` and would show a local offer.
export const BOTS_CREATE_OFFER_DESTINATION_RUNTIME_CAPABILITY =
  'bots.create-offer-destination.v1' as const
export const BOTS_REMOTE_OFFER_ACCEPT_RUNTIME_CAPABILITY = 'bots.remote-offer-accept.v1' as const

// Host supports reassigning bot items to another bot or to the owner (bots.items.reassign / bots.items.owner.reassign).
export const BOTS_ITEM_REASSIGN_CAPABILITY = 'bots.item-reassign.v1' as const

// Host hands items over for the owner's acceptance: bots.items.deliver, the owner's Accept closing the item
// (status events with `cause: 'accept'`), bots.items.owner.autoClose, `selfClosing` on add/set, and the
// `owner_acceptance_required` refusal of a bot closing a deliverable item. An older host knows none of it,
// so the CLI refuses `bot item deliver` there instead of sending an ask the host would strip.
export const BOTS_ITEM_ACCEPTANCE_RUNTIME_CAPABILITY = 'bots.item-acceptance.v1' as const

// Host keeps the delivery and acceptance ledger on top of v1: each `bots.items.deliver` is the item's next
// revision and takes `maturity`, `commit` and `branch`; the owner's acceptance binds to the revision it
// accepted, so a newer one needs its own; single-item views carry `deliveries`. A v1 host would drop the
// new fields, so the CLI sends them only where this is advertised. Advertised alongside v1.
export const BOTS_ITEM_ACCEPTANCE_LEDGER_RUNTIME_CAPABILITY = 'bots.item-acceptance.v2' as const

// Host takes `prune` on Activity's item marks (bots.items.owner.mark) and drops only what its own items say no
// longer decides anything. An older host ignores the field, so a client sends it only where advertised.
export const BOTS_ITEM_MARK_PRUNE_RUNTIME_CAPABILITY = 'bots.item-mark-prune.v1' as const

// Host serves bots.items.owner.dismiss: the owner ends what an item asks without answering, with no mail
// and no bot turn (status events with `cause: 'dismissed'`, delivery outcome `dismissed`). An older host has
// no such method, so a client shows Dismiss only where this is advertised.
export const BOTS_ITEM_DISMISS_RUNTIME_CAPABILITY = 'bots.item-dismiss.v1' as const

// Host serves bots.chats.sidebar: a bot's chats already sorted into the desktop sidebar's Home, groups and
// History. An older host has only the unsorted bots.chatTree.
export const BOTS_CHAT_SIDEBAR_RUNTIME_CAPABILITY = 'bots.chat-sidebar.v1' as const

// Host closes a delivery quietly by default: a bot's `deliveries` policy (bots.update), `needsAcceptance` and
// `why` on bots.items.deliver, and the delivery outcome `delivered`. An older host always asks for acceptance
// and drops the new fields, so the CLI and Settings send them only where this is advertised.
export const BOTS_ITEM_QUIET_DELIVERY_RUNTIME_CAPABILITY = 'bots.item-quiet-delivery.v1' as const

// Host takes `supersedes` on bots.items.add and bots.items.deliver, closing the items it names in the same
// write. An older host drops the field and would leave them open, so the CLI refuses there.
export const BOTS_ITEM_SUPERSEDES_RUNTIME_CAPABILITY = 'bots.item-supersedes.v1' as const

// Host serves goals: bots.goals.*, bots.findings.* and bots.proposals.*. An older host has none of them, so a
// client shows goals, and the CLI offers them, only where this is advertised.
export const BOTS_GOALS_RUNTIME_CAPABILITY = 'bots.goals.v1' as const

// Host shows bots' proposals in the Superagent's briefing: `goalRollup` and `goalUrgentDirect` on bots.update,
// bots.proposals.snooze, .plan and .confirmPlan, and cos.proposals with its plan. An older host refuses each.
export const BOTS_GOAL_ROLLUP_RUNTIME_CAPABILITY = 'bots.goal-rollup.v1' as const

// Host keeps who does a bot's longer work: `codeWork` on bots.update and `botCodeWork` in its settings. An older
// host refuses the first, so a client shows the switch only where this is advertised.
export const BOTS_CODE_WORK_RUNTIME_CAPABILITY = 'bots.code-work.v1' as const

export const BOT_RUNTIME_CAPABILITIES = [
  BOTS_GROUPS_RUNTIME_CAPABILITY,
  BOTS_GROUP_ATTACHMENTS_RUNTIME_CAPABILITY,
  BOTS_MOBILE_RUNTIME_CAPABILITY,
  BOTS_SLACK_ICON_RUNTIME_CAPABILITY,
  BOTS_CREATE_RUNTIME_CAPABILITY,
  BOTS_TOOLS_OWNED_SIGN_IN_RUNTIME_CAPABILITY,
  BOTS_CONNECTORS_RUNTIME_CAPABILITY,
  BOTS_SLACK_SCOPED_REMOVE_RUNTIME_CAPABILITY,
  BOTS_TEMPLATES_RUNTIME_CAPABILITY,
  BOTS_CHAT_MENTIONS_RUNTIME_CAPABILITY,
  BOTS_ITEMS_RUNTIME_CAPABILITY,
  BOTS_ITEM_COMMENT_ATTACHMENTS_RUNTIME_CAPABILITY,
  BOTS_ITEM_ATTACHMENT_STAGING_RUNTIME_CAPABILITY,
  BOTS_ITEM_COMMENT_REQUEST_ID_RUNTIME_CAPABILITY,
  BOTS_ITEM_COMMENT_QUESTION_ID_RUNTIME_CAPABILITY,
  BOTS_ITEM_COMMENT_LINE_RUNTIME_CAPABILITY,
  BOTS_ITEM_COMMENT_PLAIN_RUNTIME_CAPABILITY,
  BOTS_ITEM_COMMENT_SKILLS_RUNTIME_CAPABILITY,
  BOTS_ITEM_COMMENT_SKIPPED_RUNTIME_CAPABILITY,
  BOTS_SESSION_LINKS_RUNTIME_CAPABILITY,
  BOTS_SLACK_POST_AS_RUNTIME_CAPABILITY,
  BOTS_HOME_PIN_RUNTIME_CAPABILITY,
  BOTS_ITEM_WAITING_CAPABILITY,
  BOTS_ITEM_REASSIGN_CAPABILITY,
  BOTS_ITEM_ACCEPTANCE_RUNTIME_CAPABILITY,
  BOTS_ITEM_ACCEPTANCE_LEDGER_RUNTIME_CAPABILITY,
  BOTS_ITEM_CANCEL_NO_REASON_CAPABILITY,
  BOTS_GOOGLE_PHONE_SIGN_IN_RUNTIME_CAPABILITY,
  BOTS_SHARE_WORKSPACES_CAPABILITY,
  BOTS_SHARE_TEAMMATE_VIEWS_CAPABILITY,
  BOTS_SHARE_OWNER_VIEW_CAPABILITY,
  BOTS_SHARE_PAIRED_OWNER_VIEWS_CAPABILITY,
  BOTS_SHARE_CONNECTOR_ACTIONS_CAPABILITY,
  BOTS_OFFER_ANSWER_RUNTIME_CAPABILITY,
  BOTS_CONNECTOR_GROUP_RUNTIME_CAPABILITY,
  CONNECTOR_SIGN_IN_ON_PHONE_RUNTIME_CAPABILITY,
  BOTS_CREATE_OFFER_AGENT_RUNTIME_CAPABILITY,
  BOTS_CREATE_OFFER_DESTINATION_RUNTIME_CAPABILITY,
  BOTS_REMOTE_OFFER_ACCEPT_RUNTIME_CAPABILITY,
  BOTS_ITEM_MARK_PRUNE_RUNTIME_CAPABILITY,
  BOTS_ITEM_DISMISS_RUNTIME_CAPABILITY,
  BOTS_CHAT_SIDEBAR_RUNTIME_CAPABILITY,
  BOTS_ITEM_QUIET_DELIVERY_RUNTIME_CAPABILITY,
  BOTS_ITEM_SUPERSEDES_RUNTIME_CAPABILITY,
  BOTS_GOALS_RUNTIME_CAPABILITY,
  BOTS_GOAL_ROLLUP_RUNTIME_CAPABILITY,
  BOTS_CODE_WORK_RUNTIME_CAPABILITY
] as const
