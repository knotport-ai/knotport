// What a phone is told of the proposals that bot items carry: what each one is, and whether it may
// alert. The host decided that before the item existed (its goal's first week, quiet hours, one alert
// a digest), so a phone and the desktop always agree.
import * as z from 'zod'
import { GOAL_ANSWERS } from '../../../shared/bots/bot-goal-answers'
import type { BlastRadius } from '../../../shared/bots/bot-goals'
import type { GatewayProposal } from '../../../shared/gateway/gateway-v1'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { compactGatewayText } from './gateway-compact-text'
import { readGatewaySourceDatabase } from './gateway-source-database'

const PHONE_ANSWERS = (['accept', 'not_now', 'less_like_this'] as const).map((response) => ({
  response,
  text: GOAL_ANSWERS[response]
}))

export type CarriedProposal = {
  botId: string
  alerts: boolean
  /** Answered or over, so the question it asked is too. */
  over: boolean
  /** Absent once it is over, or when what it holds can't be read. */
  proposal?: GatewayProposal
}

const BlastRadiusRow = lazyZodSchema(() =>
  z.object({
    where: z.object({
      kind: z.string(),
      repo: z.string().optional(),
      branch: z.string().optional(),
      name: z.string().optional()
    }),
    reach: z.string(),
    onAccept: z.string()
  } satisfies Partial<Record<keyof BlastRadius, z.ZodType>>)
)

/** What decides whether an item may alert, read apart so a proposal that can't be shown stays quiet. */
const CarriedRow = lazyZodSchema(() =>
  z.object({
    item_uid: z.string(),
    bot_id: z.string(),
    resolved_at: z.number().nullable(),
    alerts: z.number()
  })
)

const ProposalRow = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    goal_id: z.string(),
    goal_title: z.string(),
    urgency: z.string(),
    prep_state: z.string().nullable(),
    alerts: z.number(),
    evidence: z.number(),
    blast_radius: z.string().transform((text, context) => {
      try {
        return BlastRadiusRow.parse(JSON.parse(text))
      } catch {
        context.addIssue({ code: 'custom', message: 'unreadable_blast_radius' })
        return z.NEVER
      }
    })
  })
)

function proposalOfRow(raw: unknown): GatewayProposal | undefined {
  const { data: row } = ProposalRow.safeParse(raw)
  if (!row) {
    return undefined
  }
  const { where, reach, onAccept } = row.blast_radius
  const label = where.name ?? [where.repo, where.branch].filter(Boolean).join(' · ')
  return {
    proposalId: row.id,
    goalId: row.goal_id,
    goalTitle: compactGatewayText(row.goal_title, 80),
    urgency: row.urgency,
    evidenceCount: row.evidence,
    prepared: row.prep_state === 'ready',
    ...(row.alerts === 1 ? {} : { quiet: true }),
    blastRadius: {
      where: {
        kind: where.kind,
        ...(label ? { label: compactGatewayText(label, 240) } : {})
      },
      reach,
      onAccept
    },
    answers: PHONE_ANSWERS
  }
}

/** The proposals these items carry, by the item. One row that can't be read costs only its own. */
export async function readCarriedProposals(
  path: string,
  itemUids: readonly string[]
): Promise<Map<string, CarriedProposal>> {
  const carried = new Map<string, CarriedProposal>()
  if (itemUids.length === 0) {
    return carried
  }
  const rows = await readGatewaySourceDatabase(path, (db) =>
    db
      .prepare(`SELECT p.id, p.goal_id, g.title AS goal_title, g.bot_id, p.item_uid, p.urgency,
          p.prep_state, p.resolved_at, p.alerts, p.blast_radius,
          (SELECT count(*) FROM goal_proposal_evidence e WHERE e.proposal_id = p.id) AS evidence
        FROM goal_proposals p JOIN goals g ON g.id = p.goal_id
        WHERE p.item_uid IN (SELECT value FROM json_each(?))`)
      .all(JSON.stringify(itemUids))
  )
  for (const raw of rows ?? []) {
    const { data: row } = CarriedRow.safeParse(raw)
    if (!row) {
      continue
    }
    const over = row.resolved_at !== null
    const proposal = over ? undefined : proposalOfRow(raw)
    carried.set(row.item_uid, {
      botId: row.bot_id,
      alerts: row.alerts === 1,
      over,
      ...(proposal ? { proposal } : {})
    })
  }
  return carried
}
