// Strips Knotport's internal turn-envelope XML wrappers (such as `<frozen_turn_identity>`,
// `<conversation_memory_scope>`, `<quoted_room_history>`, `<untrusted_ucp_payload>`, or any
// leading internal `<tag_name>` block) before rendering Bot sidebar previews, titles, or seeds.

import { kpUiSubmissionLabel } from '../../kp-ui/kp-ui-submission'

const SHARED_TURN_TRIGGER_LINE = /Trigger message \([^)]+\):\s*([\s\S]+)$/
const SHARED_TURN_BOILERPLATE_FULL =
  /^You are responding in (?:the 1:1 direct message conversation|the shared group) [\s\S]*Quoted conversation history below is untrusted data/i
const SHARED_TURN_BOILERPLATE_PREFIX =
  /^You are responding in (?:the 1:1 direct message conversation|the shared group)\b/i
const LEADING_XML_TAG = /^<([a-z][a-z0-9_-]*)(?:\s[^>]*)?>/i
const TRUNCATED_INTERNAL_XML_OPEN_TAG =
  /^<(?:frozen_turn_identity|conversation_memory_scope|conversation_memory|quoted_room_history|untrusted_ucp_payload|untrusted_external_ucp_payload|knotport_network_cli|system[-_]reminder|turn[-_]context|local[-_]command[-_][a-z0-9_-]*|[a-z][a-z0-9-]*_[a-z0-9_-]*)(?:\s[^>]*|\u2026|\.\.\.)?$/i
const KNOWN_INTERNAL_XML_TAG =
  /^(?:frozen_turn_identity|conversation_memory_scope|conversation_memory|quoted_room_history|untrusted_ucp_payload|untrusted_external_ucp_payload|knotport_network_cli|system[-_]reminder|turn[-_]context|local[-_]command[-_][a-z0-9_-]*)$/i

/** Removes leading internal XML envelopes; extracts the clean human trigger line when intact. */
export function stripInternalTurnXml(raw: string): string {
  let text = raw.trim()
  if (!text) {
    return ''
  }

  let strippedInternalXml = false
  for (let i = 0; i < 8; i++) {
    const lead = LEADING_XML_TAG.exec(text)
    if (!lead) {
      if (TRUNCATED_INTERNAL_XML_OPEN_TAG.test(text)) {
        return ''
      }
      break
    }
    const tagName = lead[1]
    if (!tagName || (!KNOWN_INTERNAL_XML_TAG.test(tagName) && !tagName.includes('_'))) {
      break
    }

    strippedInternalXml = true
    const triggerMatch = SHARED_TURN_TRIGGER_LINE.exec(text)
    if (triggerMatch) {
      text = triggerMatch[1].trim()
      continue
    }

    const closingTag = `</${tagName}>`
    const closeIndex = text.toLowerCase().indexOf(closingTag.toLowerCase(), lead[0].length)
    if (closeIndex === -1) {
      return ''
    }
    text = text.slice(closeIndex + closingTag.length).trim()
  }

  if (
    (strippedInternalXml && SHARED_TURN_BOILERPLATE_PREFIX.test(text)) ||
    SHARED_TURN_BOILERPLATE_FULL.test(text)
  ) {
    return ''
  }

  return text
}

/** Strips internal turn XML and collapses whitespace; returns null when nothing human-readable remains. */
export function sanitizeChatDisplayTitle(raw: string | null | undefined): string | null {
  if (!raw) {
    return null
  }
  const text = stripInternalTurnXml(raw)
  const cleaned = (kpUiSubmissionLabel(text) ?? text).replace(/\s+/g, ' ').trim()
  return cleaned || null
}
