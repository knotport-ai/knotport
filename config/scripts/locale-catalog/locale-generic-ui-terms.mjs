import localizedInput from './locales/generic-ui-terms.json' with { type: 'json' }
// Translate ordinary UI vocabulary; pin product-name homonyms (Continue.dev/agent entries) by catalog-key prefixes, not words.

// Preserve context-sensitive translations across locales.
const GENERIC_TERM_FAMILIES = localizedInput

// Locales whose catalogs fail verification when copy keeps a glossary term in English; add one once its catalog is clean.
const GLOSSARY_LOCALES = new Set(['ko'])

// The first rendering is the settled one; `variants` are native spellings the glossary replaces with it.
export function glossaryRules(locale) {
  if (!GLOSSARY_LOCALES.has(locale)) {
    return []
  }
  return GENERIC_TERM_FAMILIES.filter(
    (family) => family.glossary !== false && family.renderings[locale]
  ).map((family) => ({
    terms: family.terms,
    rendering: family.renderings[locale][0],
    variants: family.variants?.[locale] ?? []
  }))
}

export const LOCALIZABLE_GENERIC_TERMS = new Set(
  GENERIC_TERM_FAMILIES.flatMap((family) => family.terms)
)

const RENDERINGS_BY_TERM = new Map(
  GENERIC_TERM_FAMILIES.flatMap((family) => family.terms.map((term) => [term, family.renderings]))
)

export function isLocalizableGenericTerm(term) {
  return LOCALIZABLE_GENERIC_TERMS.has(term)
}

export function isCanonicalGenericRendering(term, locale, form) {
  return RENDERINGS_BY_TERM.get(term)?.[locale]?.includes(form) ?? false
}

export function canonicalGenericRenderings(locale) {
  return GENERIC_TERM_FAMILIES.flatMap((family) =>
    (family.renderings[locale] ?? []).map((form) => ({ form, terms: family.terms }))
  )
}

function spansOf(value, needle) {
  const spans = []
  for (let at = value.indexOf(needle); at !== -1; at = value.indexOf(needle, at + 1)) {
    spans.push([at, at + needle.length])
  }
  return spans
}

// electrical-connector mistranslation would cut a valid word in half.
export function overlapsCanonicalRendering(term, locale, value, start, end) {
  const renderings = RENDERINGS_BY_TERM.get(term)?.[locale] ?? []
  return renderings.some((form) =>
    spansOf(value, form).some(([from, to]) => start < to && from < end)
  )
}
