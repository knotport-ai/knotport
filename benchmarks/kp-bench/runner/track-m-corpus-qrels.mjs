/**
 * Query and qrels generator for KP-Bench Track M across all 8 query classes.
 */

import {
  buildLanguageSchedule,
  buildQueryClassCounts,
  hasContentTokenOrBigramOverlap,
  interpolate
} from './track-m-corpus-prng.mjs'

export function generateTrackMQrels({
  totalQueries,
  splitLex,
  rng,
  buckets: {
    ownerRuleItems,
    superChainItems,
    exactSymbolItems,
    relativeDateItems,
    crossScriptPureItems,
    generalLexItems
  }
}) {
  const queryClassCounts = buildQueryClassCounts(totalQueries)
  const qrels = []
  let queryNum = 1

  const addQuery = (record) => {
    const queryId = `q_${String(queryNum).padStart(5, '0')}`
    queryNum += 1
    qrels.push({ queryId, ...record })
  }

  for (const [queryClass, count] of queryClassCounts) {
    if (queryClass === 'Q-exact') {
      for (let i = 0; i < count; i += 1) {
        const pair = exactSymbolItems[i % exactSymbolItems.length]
        addQuery({
          queryClass,
          lang: pair.primary.lang,
          query: pair.primary.meta.query,
          relevantIds: [pair.primary.id],
          staleIds: [],
          nearMissIds: [pair.nearMiss.id],
          absent: false,
          expectedSymbol: pair.primary.meta.symbol,
          expectedIsoDate: null,
          anchorable: null,
          targetLocation: pair.primary.location
        })
      }
    } else if (queryClass === 'Q-lex') {
      for (let i = 0; i < count; i += 1) {
        const target = generalLexItems[i % generalLexItems.length]
        const query = target.meta.lexQuery ?? target.meta.query ?? target.text
        addQuery({
          queryClass,
          lang: target.lang,
          query,
          relevantIds: [target.id],
          staleIds: [],
          nearMissIds: [],
          absent: false,
          expectedSymbol: null,
          expectedIsoDate: null,
          anchorable: null,
          targetLocation: target.location
        })
      }
    } else if (queryClass === 'Q-para') {
      for (let i = 0; i < count; i += 1) {
        const target = ownerRuleItems[i % ownerRuleItems.length]
        const query = target.meta.paraQuery
        if (hasContentTokenOrBigramOverlap(query, target.text)) {
          throw new Error(
            `Q-para overlap violation on ${target.id}: query=${JSON.stringify(query)} text=${JSON.stringify(target.text)}`
          )
        }
        addQuery({
          queryClass,
          lang: target.lang,
          query,
          relevantIds: [target.id],
          staleIds: [],
          nearMissIds: [],
          absent: false,
          expectedSymbol: null,
          expectedIsoDate: null,
          anchorable: null,
          targetLocation: target.location
        })
      }
    } else if (queryClass === 'Q-xs-shared') {
      const enWithXs = [
        ...ownerRuleItems.filter((f) => f.lang === 'en' && f.meta.xsPairId),
        ...exactSymbolItems.map((p) => p.primary).filter((f) => f.lang === 'en' && f.meta.xsPairId)
      ]
      const zhCrossMap = splitLex.zh.crossScriptQueriesForEn
      for (let i = 0; i < count; i += 1) {
        const target = enWithXs[i % enWithXs.length]
        const rawTpl = zhCrossMap[target.meta.xsPairId]
        const sharedToken = target.meta.symbol
          ? `${target.meta.project} ${target.meta.symbol}`
          : target.meta.project
        const query = interpolate(rawTpl, { project: sharedToken })
        const relevantIds = target.meta.symbol
          ? [target.id]
          : enWithXs
              .filter(
                (f) =>
                  f.meta.xsPairId === target.meta.xsPairId && f.meta.project === target.meta.project
              )
              .map((f) => f.id)
        addQuery({
          queryClass,
          lang: 'mixed',
          query,
          relevantIds,
          staleIds: [],
          nearMissIds: [],
          absent: false,
          expectedSymbol: target.meta.symbol ?? null,
          expectedIsoDate: null,
          anchorable: null,
          targetLocation: target.location
        })
      }
    } else if (queryClass === 'Q-xs-pure') {
      for (let i = 0; i < count; i += 1) {
        const target = crossScriptPureItems[i % crossScriptPureItems.length]
        const query = target.meta.zhQuery
        if (hasContentTokenOrBigramOverlap(query, target.text)) {
          throw new Error(
            `Q-xs-pure overlap violation on ${target.id}: query=${JSON.stringify(query)} text=${JSON.stringify(target.text)}`
          )
        }
        addQuery({
          queryClass,
          lang: 'zh',
          query,
          relevantIds: crossScriptPureItems
            .filter((f) => f.meta.xsPureId === target.meta.xsPureId)
            .map((f) => f.id),
          staleIds: [],
          nearMissIds: [],
          absent: false,
          expectedSymbol: null,
          expectedIsoDate: null,
          anchorable: null,
          targetLocation: target.location
        })
      }
    } else if (queryClass === 'Q-super') {
      for (let i = 0; i < count; i += 1) {
        const chain = superChainItems[i % superChainItems.length]
        addQuery({
          queryClass,
          lang: chain.active.lang,
          query: chain.active.meta.superQuery,
          relevantIds: [chain.active.id],
          staleIds: chain.stale.map((s) => s.id),
          nearMissIds: [],
          absent: false,
          expectedSymbol: null,
          expectedIsoDate: null,
          anchorable: null,
          targetLocation: chain.active.location
        })
      }
    } else if (queryClass === 'Q-temporal') {
      for (let i = 0; i < count; i += 1) {
        const target = relativeDateItems[i % relativeDateItems.length]
        addQuery({
          queryClass,
          lang: target.lang,
          query: target.meta.query,
          relevantIds: [target.id],
          staleIds: [],
          nearMissIds: [],
          absent: false,
          expectedSymbol: null,
          expectedIsoDate: target.meta.expectedIsoDate,
          anchorable: target.meta.anchorable,
          targetLocation: target.location
        })
      }
    } else if (queryClass === 'Q-absent') {
      const absentLangs = buildLanguageSchedule(count, rng)
      for (let i = 0; i < count; i += 1) {
        const lang = absentLangs[i]
        const pool = splitLex[lang]
        const raw = pool.absentQueries[i % pool.absentQueries.length]
        const project = pool.projects[i % pool.projects.length]
        addQuery({
          queryClass,
          lang,
          query: interpolate(raw, { project }),
          relevantIds: [],
          staleIds: [],
          nearMissIds: [],
          absent: true,
          expectedSymbol: null,
          expectedIsoDate: null,
          anchorable: null,
          targetLocation: null
        })
      }
    }
  }

  return qrels
}
