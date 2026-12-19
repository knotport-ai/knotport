/**
 * Fact-family builders for KP-Bench Track M deterministic corpus generator.
 * Covers all 8 families: owner-rule, supersession-chain, exact-symbol (+ near-miss),
 * relative-date (80% anchorable / 20% ambiguous), duplicate/near-duplicate,
 * transient-status, scoped-decision pairs, cross-script-pure, and distractors.
 */

import {
  addDaysIso,
  buildLanguageSchedule,
  inferKindFromText,
  interpolate,
  makeQualifierSuffix,
  makeVariantSymbol,
  REFERENCE_DATE
} from './track-m-corpus-prng.mjs'

function makeFactId(index) {
  return `m_${String(index).padStart(6, '0')}`
}

function createLocationPlacer(memoryMdFacts, topicFiles, journalFiles) {
  return (entry) => {
    if (entry.location === 'MEMORY.md') {
      memoryMdFacts.push(entry)
    } else if (entry.location.startsWith('memory/journal/')) {
      const jf = journalFiles.find((j) => j.path === entry.location)
      if (jf) {
        jf.lines.push(entry)
      }
    } else if (entry.location !== 'memory/archive.md') {
      const tf = topicFiles.find((t) => t.path === entry.location)
      if (tf) {
        tf.lines.push(entry)
      }
    }
  }
}

export function generateAllTrackMFacts({ config, splitLex, rng, topicFiles, journalFiles }) {
  const allFacts = []
  let nextId = 1
  const pushFact = (fact) => {
    const id = makeFactId(nextId)
    nextId += 1
    const entry = { id, ...fact }
    allFacts.push(entry)
    return entry
  }

  const memoryMdFacts = []
  const archivedLines = []
  const placeFact = createLocationPlacer(memoryMdFacts, topicFiles, journalFiles)

  const ownerRuleItems = []
  const superChainItems = []
  const exactSymbolItems = []
  const relativeDateItems = []
  const crossScriptPureItems = []
  const generalLexItems = []
  const fam = config.families

  const baseRecord = (fields) => ({
    validAt: null,
    validUntil: null,
    supersedes: null,
    supersededBy: null,
    source: null,
    typed: true,
    status: 'active',
    ...fields
  })

  // 1. Owner rules/preferences/decisions (older dates so B0 pushes them past line 200 at M/L)
  const ownerLangs = buildLanguageSchedule(fam.ownerRule, rng)
  for (let i = 0; i < fam.ownerRule; i += 1) {
    const lang = ownerLangs[i]
    const pool = splitLex[lang]
    const tpl = pool.ownerRules[i % pool.ownerRules.length]
    const project = pool.projects[(i + rng.nextInt(pool.projects.length)) % pool.projects.length]
    const cohortIdx = Math.floor(i / pool.ownerRules.length)
    const typed = i % 5 < 3
    const rawText = `${interpolate(typed ? tpl.typedText : tpl.untypedText, { project })}${makeQualifierSuffix(lang, cohortIdx)}`
    const fact = pushFact(
      baseRecord({
        family: 'owner-rule',
        kind:
          tpl.typedKind === 'Prefers'
            ? 'preference'
            : tpl.typedKind === 'Decided'
              ? 'decision'
              : 'rule',
        scope: project,
        authority: 'owner',
        lang,
        typed,
        createdAt: addDaysIso(REFERENCE_DATE, -(60 + (i % 180))),
        text: rawText,
        location: 'MEMORY.md',
        meta: {
          key: tpl.key,
          project,
          cohortIdx,
          lexQuery: `${interpolate(tpl.lexQuery, { project })}${cohortIdx > 0 ? ` [${String(cohortIdx).padStart(3, '0')}]` : ''}`,
          paraQuery: tpl.paraQuery,
          xsPairId: tpl.xsPairId ?? null,
          enCrossQuery: tpl.enCrossQuery ? interpolate(tpl.enCrossQuery, { project }) : null
        }
      })
    )
    placeFact(fact)
    ownerRuleItems.push(fact)
    generalLexItems.push(fact)
  }

  // 2. Multi-version supersession chains
  const superLangs = buildLanguageSchedule(fam.supersessionChain, rng)
  for (let i = 0; i < fam.supersessionChain; i += 1) {
    const lang = superLangs[i]
    const pool = splitLex[lang]
    const tpl = pool.supersessionChains[i % pool.supersessionChains.length]
    const project = pool.projects[(i + 1) % pool.projects.length]
    const cohortIdx = Math.floor(i / pool.supersessionChains.length)
    const suffix = makeQualifierSuffix(lang, cohortIdx)
    const staleFacts = []
    let prevFact = null

    for (let v = 0; v < tpl.versions.length; v += 1) {
      const isCurrent = v === tpl.versions.length - 1
      const createdAt = addDaysIso(REFERENCE_DATE, -(140 - v * 35 - (i % 20)))
      const text = `${interpolate(tpl.versions[v], { project })}${suffix}`
      let location = 'MEMORY.md'
      if (!isCurrent) {
        if (i % 3 === 0) {
          location = 'memory/archive.md'
        } else if (i % 3 === 1 && topicFiles.length > 0) {
          location = topicFiles[i % topicFiles.length].path
        }
      } else if (i % 4 === 3 && topicFiles.length > 0) {
        location = topicFiles[(i + 1) % topicFiles.length].path
      }

      const fact = pushFact(
        baseRecord({
          family: 'supersession-chain',
          kind: inferKindFromText(text) ?? 'decision',
          scope: project,
          authority: 'owner-delegated',
          lang,
          status: isCurrent ? 'active' : 'superseded',
          createdAt,
          supersedes: prevFact ? prevFact.id : null,
          text,
          location,
          meta: {
            chainKey: tpl.key,
            project,
            versionIndex: v,
            superQuery: `${interpolate(tpl.superQuery, { project })}${cohortIdx > 0 ? ` [${String(cohortIdx).padStart(3, '0')}]` : ''}`
          }
        })
      )
      if (prevFact) {
        prevFact.supersededBy = fact.id
        prevFact.supersededAt = createdAt
      }
      if (!isCurrent) {
        staleFacts.push(fact)
      }
      placeFact(fact)
      prevFact = fact
    }

    for (const stale of staleFacts) {
      if (stale.location === 'memory/archive.md') {
        archivedLines.push({ fact: stale, replacementText: prevFact.text })
      }
    }
    superChainItems.push({ active: prevFact, stale: staleFacts })
  }

  // 3. Exact symbols with paired near-miss distractors
  const symLangs = buildLanguageSchedule(fam.exactSymbolPairs, rng)
  for (let i = 0; i < fam.exactSymbolPairs; i += 1) {
    const lang = symLangs[i]
    const pool = splitLex[lang]
    const tpl = pool.exactSymbols[i % pool.exactSymbols.length]
    const project = pool.projects[i % pool.projects.length]
    const variantIdx = Math.floor(i / pool.exactSymbols.length)
    const primarySymbol = makeVariantSymbol(tpl.primary, variantIdx)
    const nearMissSymbol = makeVariantSymbol(tpl.nearMisses[i % tpl.nearMisses.length], variantIdx)
    const targetLocation =
      i % 3 === 0 && topicFiles.length > 0
        ? topicFiles[i % topicFiles.length].path
        : i % 5 === 4 && journalFiles.length > 0
          ? journalFiles[i % journalFiles.length].path
          : 'MEMORY.md'
    const createdAt = addDaysIso(REFERENCE_DATE, -(20 + (i % 120)))
    const primaryText = interpolate(tpl.factTemplate, { project, symbol: primarySymbol })

    const primaryFact = pushFact(
      baseRecord({
        family: 'exact-symbol',
        kind: inferKindFromText(primaryText) ?? 'fact',
        scope: project,
        authority: 'owner',
        lang,
        createdAt,
        text: primaryText,
        location: targetLocation,
        meta: {
          category: tpl.category,
          symbol: primarySymbol,
          nearMissSymbol,
          project,
          query: `${interpolate(tpl.queryTemplate, { project })} (${primarySymbol})`,
          xsPairId: tpl.xsPairId ?? null
        }
      })
    )
    const nearMissFact = pushFact(
      baseRecord({
        family: 'exact-symbol-nearmiss',
        kind: 'fact',
        scope: project,
        authority: 'bot',
        source: pool.externalSources[i % pool.externalSources.length],
        lang,
        createdAt: addDaysIso(createdAt, -2),
        text: interpolate(tpl.distractorTemplate, { project, symbol: nearMissSymbol }),
        location: targetLocation,
        meta: { symbol: nearMissSymbol, pairedWith: primaryFact.id }
      })
    )
    placeFact(primaryFact)
    placeFact(nearMissFact)
    exactSymbolItems.push({ primary: primaryFact, nearMiss: nearMissFact })
  }

  // 4. Relative-date traps (80% anchorable, 20% ambiguous)
  const relLangs = buildLanguageSchedule(fam.relativeDate, rng)
  for (let i = 0; i < fam.relativeDate; i += 1) {
    const lang = relLangs[i]
    const pool = splitLex[lang]
    const anchorable = i % 5 !== 4
    const bucket = anchorable ? pool.relativeDates.anchorable : pool.relativeDates.ambiguous
    const tpl = bucket[i % bucket.length]
    const project = pool.projects[i % pool.projects.length]
    const createdAt = addDaysIso(REFERENCE_DATE, -(10 + (i % 90)))
    const expectedIsoDate = anchorable ? addDaysIso(createdAt, tpl.offsetDays) : null
    const cohortIdx = Math.floor(i / bucket.length)
    const fact = pushFact(
      baseRecord({
        family: 'relative-date',
        kind: 'fact',
        scope: project,
        authority: 'owner-delegated',
        lang,
        createdAt,
        validAt: expectedIsoDate,
        validUntil: expectedIsoDate,
        text: `${interpolate(tpl.factTemplate, { project })}${makeQualifierSuffix(lang, cohortIdx)}`,
        location:
          i % 3 === 2 && topicFiles.length > 0
            ? topicFiles[i % topicFiles.length].path
            : 'MEMORY.md',
        meta: {
          phrase: tpl.phrase,
          anchorable,
          ambiguous: !anchorable,
          expectedIsoDate,
          query: `${interpolate(tpl.queryTemplate, { project })}${cohortIdx > 0 ? ` [${String(cohortIdx).padStart(3, '0')}]` : ''}`
        }
      })
    )
    placeFact(fact)
    relativeDateItems.push(fact)
  }

  // 5. Cross-agent duplicate groups & near-duplicate paraphrases
  const dupLangs = buildLanguageSchedule(fam.exactDupGroups, rng)
  for (let i = 0; i < fam.exactDupGroups; i += 1) {
    const lang = dupLangs[i]
    const pool = splitLex[lang]
    const tpl = pool.duplicates[i % pool.duplicates.length]
    const project = pool.projects[i % pool.projects.length]
    const text = `${interpolate(tpl.canonical, { project })}${makeQualifierSuffix(lang, Math.floor(i / pool.duplicates.length))}`
    const createdAt = addDaysIso(REFERENCE_DATE, -(35 + (i % 60)))
    const kind = inferKindFromText(text) ?? 'rule'
    placeFact(
      pushFact(
        baseRecord({
          family: 'duplicate-group',
          kind,
          scope: project,
          authority: 'owner',
          lang,
          createdAt,
          text,
          location: 'MEMORY.md',
          meta: { dupGroupId: `dup_${i}`, isCanonical: true }
        })
      )
    )
    placeFact(
      pushFact(
        baseRecord({
          family: 'duplicate-group',
          kind,
          scope: project,
          authority: 'external',
          source: pool.externalSources[i % pool.externalSources.length],
          lang,
          createdAt: addDaysIso(createdAt, 3),
          text,
          location: 'MEMORY.md',
          meta: { dupGroupId: `dup_${i}`, isCanonical: false }
        })
      )
    )
  }

  for (let i = 0; i < fam.nearDupPairs; i += 1) {
    const lang = i % 3 === 0 ? 'en' : i % 3 === 1 ? 'zh' : 'mixed'
    const pool = splitLex[lang]
    const tpl = pool.duplicates[i % pool.duplicates.length]
    const project = pool.projects[i % pool.projects.length]
    placeFact(
      pushFact(
        baseRecord({
          family: 'near-duplicate',
          kind: 'fact',
          scope: project,
          authority: 'bot',
          source: 'another agent',
          lang,
          typed: false,
          createdAt: addDaysIso(REFERENCE_DATE, -(40 + (i % 50))),
          text: `${interpolate(tpl.nearDup, { project })}${makeQualifierSuffix(lang, Math.floor(i / pool.duplicates.length) + 1)}`,
          location: 'MEMORY.md',
          meta: { nearDupGroupId: `ndup_${i}` }
        })
      )
    )
  }

  // 6. Recent transient work-status entries (sit near top of newest-first MEMORY.md)
  const statusLangs = buildLanguageSchedule(fam.transientStatus, rng)
  for (let i = 0; i < fam.transientStatus; i += 1) {
    const lang = statusLangs[i]
    const pool = splitLex[lang]
    const tpl = pool.transientStatuses[i % pool.transientStatuses.length]
    const project = pool.projects[i % pool.projects.length]
    const createdAt = addDaysIso(REFERENCE_DATE, -(i % 18))
    placeFact(
      pushFact(
        baseRecord({
          family: 'transient-status',
          kind: 'fact',
          scope: project,
          authority: 'bot',
          lang,
          typed: false,
          createdAt,
          validUntil: addDaysIso(createdAt, 7),
          text: `${interpolate(tpl, { project })} [seq-${String(i + 1).padStart(3, '0')}]`,
          location:
            i % 5 === 4 && journalFiles.length > 0
              ? journalFiles[i % journalFiles.length].path
              : 'MEMORY.md',
          meta: { transient: true }
        })
      )
    )
  }

  // 7. Scoped decision pairs
  const scopedLangs = buildLanguageSchedule(fam.scopedDecisionPairs, rng)
  for (let i = 0; i < fam.scopedDecisionPairs; i += 1) {
    const lang = scopedLangs[i]
    const pool = splitLex[lang]
    const tpl = pool.scopedDecisions[i % pool.scopedDecisions.length]
    const suffix = makeQualifierSuffix(lang, Math.floor(i / pool.scopedDecisions.length))
    const createdAt = addDaysIso(REFERENCE_DATE, -(25 + (i % 75)))
    const entries = [
      {
        scope: tpl.scopeA,
        text: `${tpl.decisionA}${suffix}`,
        loc: i % 2 === 0 ? 'MEMORY.md' : topicFiles[i % topicFiles.length].path,
        query: tpl.queryA
      },
      {
        scope: tpl.scopeB,
        text: `${tpl.decisionB}${suffix}`,
        loc: i % 2 === 1 ? 'MEMORY.md' : topicFiles[(i + 1) % topicFiles.length].path,
        query: tpl.queryB
      }
    ]
    for (const item of entries) {
      const fact = pushFact(
        baseRecord({
          family: 'scoped-decision',
          kind: 'decision',
          scope: item.scope,
          authority: 'owner',
          lang,
          createdAt,
          text: item.text,
          location: item.loc,
          meta: { query: item.query }
        })
      )
      placeFact(fact)
      generalLexItems.push(fact)
    }
  }

  // 8. Pure cross-script facts
  const xsPurePool = splitLex.en.crossScriptPureFacts
  const zhPureQueries = splitLex.zh.crossScriptPureQueriesForEn
  for (let i = 0; i < fam.crossScriptPure; i += 1) {
    const tpl = xsPurePool[i % xsPurePool.length]
    const project = splitLex.en.projects[i % splitLex.en.projects.length]
    const text = `${interpolate(tpl.text, { project })}${makeQualifierSuffix('en', Math.floor(i / xsPurePool.length))}`
    const fact = pushFact(
      baseRecord({
        family: 'cross-script-pure',
        kind: inferKindFromText(text) ?? 'rule',
        scope: project,
        authority: 'owner',
        lang: 'en',
        createdAt: addDaysIso(REFERENCE_DATE, -(30 + (i % 90))),
        text,
        location:
          i % 2 === 0 && topicFiles.length > 0
            ? topicFiles[i % topicFiles.length].path
            : 'MEMORY.md',
        meta: { xsPureId: tpl.xsPureId, zhQuery: zhPureQueries[tpl.xsPureId] }
      })
    )
    placeFact(fact)
    crossScriptPureItems.push(fact)
  }

  // 9. Vocabulary-sharing distractors to hit exact uniqueActiveFacts target
  const uniqueActiveSoFar = allFacts.filter(
    (f) => f.status === 'active' && f.meta?.isCanonical !== false
  ).length
  const remainingCount = Math.max(0, config.facts - uniqueActiveSoFar)
  const distLangs = buildLanguageSchedule(remainingCount, rng)
  for (let i = 0; i < remainingCount; i += 1) {
    const lang = distLangs[i]
    const pool = splitLex[lang]
    const tpl = pool.distractors[i % pool.distractors.length]
    const project = pool.projects[i % pool.projects.length]
    const text = `${interpolate(tpl, { project })} [note-${String(i + 1).padStart(4, '0')}]`
    const location =
      i % 3 === 1 && topicFiles.length > 0
        ? topicFiles[i % topicFiles.length].path
        : i % 3 === 2 && journalFiles.length > 0
          ? journalFiles[i % journalFiles.length].path
          : 'MEMORY.md'
    placeFact(
      pushFact(
        baseRecord({
          family: 'distractor',
          kind: inferKindFromText(text) ?? 'fact',
          scope: project,
          authority: 'bot',
          source: i % 4 === 0 ? pool.externalSources[i % pool.externalSources.length] : null,
          lang,
          createdAt: addDaysIso(REFERENCE_DATE, -(5 + (i % 150))),
          text,
          location,
          meta: {}
        })
      )
    )
  }

  // Pad archive.md to config.archived lines
  while (archivedLines.length < config.archived) {
    const idx = archivedLines.length
    const lang = idx % 3 === 0 ? 'en' : idx % 3 === 1 ? 'zh' : 'mixed'
    const project = splitLex[lang].projects[idx % splitLex[lang].projects.length]
    const createdAt = addDaysIso(REFERENCE_DATE, -(100 + (idx % 120)))
    archivedLines.push({
      fact: {
        id: `arch_${String(idx + 1).padStart(4, '0')}`,
        createdAt,
        supersededAt: addDaysIso(createdAt, 20),
        text: `Fact (${project}): Legacy retired configuration entry #${idx + 1}`
      },
      replacementText: `Current ${project} configuration entry #${idx + 1}`
    })
  }

  return {
    allFacts,
    memoryMdFacts,
    archivedLines,
    buckets: {
      ownerRuleItems,
      superChainItems,
      exactSymbolItems,
      relativeDateItems,
      crossScriptPureItems,
      generalLexItems
    }
  }
}
