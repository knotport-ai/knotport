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
  alerts: boolean
  /** Absent once it is answered or over. */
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

const CarriedRow = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    goal_id: z.string(),
    goal_title: z.string(),
    item_uid: z.string(),
    urgency: z.string(),
    prep_state: z.string().nullable(),
    resolved_at: z.number().nullable(),
    alerts: z.number(),
    evidence: z.number(),
    blast_radius: z.string().transform((text) => BlastRadiusRow.parse(JSON.parse(text)))
  })
)

/** Every proposal an item carries, by the item. */
export async function readCarriedProposals(path: string): Promise<Map<string, CarriedProposal>> {
  const rows = await readGatewaySourceDatabase(path, (db) =>
    db
      .prepare(`SELECT p.id, p.goal_id, g.title AS goal_title, p.item_uid, p.urgency, p.prep_state,
          p.resolved_at, p.alerts, p.blast_radius,
          (SELECT count(*) FROM goal_proposal_evidence e WHERE e.proposal_id = p.id) AS evidence
        FROM goal_proposals p JOIN goals g ON g.id = p.goal_id
        WHERE p.item_uid IS NOT NULL`)
      .all()
  )
  return new Map(
    (rows ?? []).map((raw) => {
      const row = CarriedRow.parse(raw)
      const { where, reach, onAccept } = row.blast_radius
      const label = where.name ?? [where.repo, where.branch].filter(Boolean).join(' · ')
      return [
        row.item_uid,
        {
          alerts: row.alerts === 1,
          ...(row.resolved_at === null
            ? {
                proposal: {
                  proposalId: row.id,
                  goalId: row.goal_id,
                  goalTitle: compactGatewayText(row.goal_title, 80),
                  urgency: row.urgency,
                  evidenceCount: row.evidence,
                  prepared: row.prep_state === 'ready',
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
            : {})
        }
      ] as const
    })
  )
}
