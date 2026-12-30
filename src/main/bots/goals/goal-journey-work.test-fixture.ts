import type { GoalEngine } from './goals-runtime'

/** Each bot's work, and the briefing after it, go on past the minute that began them; the tests wait. */
export function trackWork(engine: GoalEngine): { finished: () => Promise<void> } {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the engine has this method; it is private because only its own minute calls it.
  const inner = engine as unknown as { work: (...minute: unknown[]) => Promise<void> }
  const { briefings } = engine
  const work = inner.work.bind(engine)
  const brief = briefings.brief.bind(briefings)
  const going = new Set<Promise<void>>()
  const tracked = (run: Promise<void>): Promise<void> => {
    going.add(run)
    return run
  }
  inner.work = (...minute) => tracked(work(...minute))
  briefings.brief = () => tracked(brief())
  return {
    finished: async () => {
      const runs = [...going]
      going.clear()
      await Promise.all(runs)
    }
  }
}
