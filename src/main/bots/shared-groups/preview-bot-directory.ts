import { join } from 'node:path'
import { BotIdSchema, type BotId } from '../../../shared/conversations/chat-view'
import type { AccountId } from '../../../shared/conversations/people'
import type { PreviewBotDirectoryInspection } from '../../../shared/conversations/bot-host-wire'
import { ChatRequestError } from '../../people/chat/chat-sync-client'
import type {
  RegisterBotPayload,
  RegisterBotsRequest
} from '../../people/chat/chat-sync-agent-run-routes'
import type { SyncAuth } from '../../people/people-sync-client'
import { getDesktopOwnerCommandSigner } from '../../security/owner-command-signer'
import type { BotDirectoryRegistration } from './bot-directory-register-payload'
import { botDirectorySyncOff } from './bot-directory-sync-switch'
import type { BotHostRegistration } from './bot-host-registration'
import { PreviewBotAdmissions, type PreviewBotAdmission } from './preview-bot-admissions'

function canSync(entry: PreviewBotAdmission, card: RegisterBotPayload | undefined) {
  if (entry.state === 'retiring') {
    return true
  }
  if (!card) {
    return !entry.existing
  }
  return card.access_scope !== 'private'
}

export function previewBotEnrollmentOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return (
    botDirectorySyncOff(env) &&
    env.KNOTPORT_DEV_DOCK_TITLE === 'Knotport Live Preview' &&
    env.KNOTPORT_PREVIEW_BOT_ENROLLMENT === 'on'
  )
}

export function createPreviewBotDirectory(
  host: Pick<BotHostRegistration, 'preview'>,
  profileDirectory: string,
  listBots: () => readonly { id: string }[],
  onInspectionChanged: () => void
) {
  const file = join(profileDirectory, 'preview-bot-admissions.json')
  const admissions = new PreviewBotAdmissions(file, getDesktopOwnerCommandSigner)
  const scoped = new PreviewBotAdmissions(
    join(profileDirectory, 'preview-existing-bot-admissions.json'),
    getDesktopOwnerCommandSigner
  )
  const load = async () => {
    await Promise.all([admissions.load(), scoped.load()])
  }
  const ledgerFor = (id: BotId) =>
    admissions.list().some((item) => item.botId === id) ? admissions : scoped
  const entries = () => [...admissions.list(), ...scoped.list()]
  const known = () => entries().filter((item) => item.state !== 'local')
  const live = () => known().filter((item) => item.state !== 'retired')
  const admittedIds = () =>
    live()
      .filter((item) => item.state !== 'retiring')
      .map((item) => item.botId)
  let inspection: PreviewBotDirectoryInspection | undefined
  let refusedIds: readonly BotId[] = []
  async function inspect(auth: SyncAuth, accountId: AccountId, isCurrent: () => boolean) {
    const ids = [
      ...new Set(
        listBots().flatMap((bot) => {
          const id = BotIdSchema.safeParse(bot.id)
          return id.success ? [id.data] : []
        })
      )
    ].sort()
    const next: PreviewBotDirectoryInspection = { sameHostIds: [], accountHostedBots: [] }
    const sameHostIds: BotId[] = []
    const accountHostedBots: { botId: BotId; displayName: string }[] = []
    try {
      for (let start = 0; start < ids.length && isCurrent(); start += 200) {
        const entries = await host.preview.inspectPreviewBots(
          auth,
          accountId,
          ids.slice(start, start + 200),
          isCurrent
        )
        for (const entry of entries) {
          if (entry.status === 'same_host') {
            sameHostIds.push(entry.bot_id)
          } else if (entry.status === 'account_hosted' && entry.bot) {
            accountHostedBots.push({ botId: entry.bot_id, displayName: entry.bot.display_name })
          }
        }
      }
      next.sameHostIds = sameHostIds
      next.accountHostedBots = accountHostedBots
    } catch {
      if (isCurrent()) {
        const changed = inspection !== undefined
        inspection = undefined
        return changed
      }
    }
    if (!isCurrent()) {
      return false
    }
    const changed = JSON.stringify(inspection) !== JSON.stringify(next)
    inspection = next
    return changed
  }
  return {
    load,
    enrolledRoutes: async () => {
      await load()
      return entries()
        .filter((entry) => entry.state === 'enrolled')
        .map(({ botId, enrollmentId }) => ({ botId, enrollmentId }))
    },
    hasEntries: () => known().length > 0,
    hasPendingWork: (request: RegisterBotsRequest) =>
      live().some((entry) =>
        canSync(
          entry,
          request.bots.find((bot) => bot.bot_id === entry.botId)
        )
      ),
    admittedIds,
    snapshot: () => ({
      admittedIds: admittedIds(),
      localIds: entries()
        .filter((item) => item.state === 'local')
        .map((item) => item.botId),
      retiredIds: known()
        .filter((item) => item.state === 'retired' || item.state === 'retiring')
        .map((item) => item.botId),
      removableIds: live()
        .filter((item) => !item.existing)
        .map((item) => item.botId),
      refusedIds,
      inspection
    }),
    resetInspection: () => {
      inspection = undefined
      refusedIds = []
    },
    record: (bot: { id: string }, admit: boolean) =>
      (admit ? admissions : scoped).record(BotIdSchema.parse(bot.id), admit ? 'pending' : 'local'),
    admit: async (bot: { id: string }) => {
      const id = BotIdSchema.parse(bot.id)
      await load()
      if (inspection?.sameHostIds.includes(id)) {
        await ledgerFor(id).record(id, 'pending_existing')
        return
      }
      await ledgerFor(id).admit(id)
    },
    retire: async (id: BotId, canonicalDeletion = false) => {
      await load()
      await ledgerFor(id).retire(id, canonicalDeletion)
    },
    async sync(
      auth: SyncAuth,
      accountId: AccountId,
      request: RegisterBotsRequest,
      canActivate: boolean,
      isCurrent: () => boolean
    ): Promise<BotDirectoryRegistration> {
      const cards = new Map(request.bots.map((card) => [card.bot_id, card]))
      const ids: BotId[] = []
      const refused: BotId[] = []
      for (const entry of live()) {
        if (!isCurrent()) {
          break
        }
        const card = cards.get(entry.botId)
        const retire = entry.state === 'retiring' || !card
        if (!canSync(entry, card)) {
          continue
        }
        try {
          await host.preview.syncPreviewBot(
            auth,
            accountId,
            {
              bot_id: entry.botId,
              enrollment_id: entry.enrollmentId,
              retire
            },
            !retire && entry.state === 'pending_existing'
              ? 'existing'
              : entry.state === 'pending' && !retire
                ? card
                : undefined,
            canActivate,
            isCurrent
          )
          if (retire) {
            await ledgerFor(entry.botId).settle(entry, 'retired')
          } else {
            if (entry.state === 'pending' || entry.state === 'pending_existing') {
              await ledgerFor(entry.botId).settle(entry, 'enrolled')
            }
            ids.push(entry.botId)
          }
        } catch (error) {
          if (entry.state === 'pending_existing' && !(error instanceof ChatRequestError)) {
            continue
          }
          if (
            !(error instanceof ChatRequestError) ||
            (error.errorCode !== 'BOT_ID_CONFLICT' &&
              error.errorCode !== 'BOT_HOST_MISMATCH' &&
              !(
                entry.state === 'pending_existing' &&
                error.statusCode === 400 &&
                error.errorCode === 'INVALID_REQUEST'
              ))
          ) {
            if (isCurrent() && inspection) {
              inspection = undefined
              onInspectionChanged()
            }
            throw error
          }
          refused.push(entry.botId)
        }
      }
      if (isCurrent()) {
        const changed =
          refused.length !== refusedIds.length ||
          refused.some((id, index) => id !== refusedIds[index])
        refusedIds = refused
        if ((await inspect(auth, accountId, isCurrent)) || (changed && isCurrent())) {
          onInspectionChanged()
        }
      }
      return { ids, blockedBy: refused.length ? 'host' : null }
    }
  }
}
