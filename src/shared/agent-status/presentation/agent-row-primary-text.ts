import type { AgentStatusEntry } from '../contracts/agent-status-types'
import { getRuntimePathBasename } from '../../file-access/cross-platform-path'
import {
  findKnotportDispatchPreambleStart,
  findKnotportDispatchTaskMarkerIndex,
  getKnotportDispatchBriefPointerDispatchId,
  KNOTPORT_DISPATCH_STATUS_TASK_MARKER
} from '../../orchestration/workers/knotport-dispatch-status-prompt'
import { formatPlainTextPreview } from '../../text/markdown-preview'
import { stripInternalTurnXml } from './internal-turn-xml'

const KNOTPORT_DISPATCH_TASK_MARKER = KNOTPORT_DISPATCH_STATUS_TASK_MARKER
const KNOTPORT_DISPATCH_TASK_ID_MARKER = 'Your task ID is:'
// Match the generated-title scan budget; previews need only the first nonempty task line.
const KNOTPORT_DISPATCH_TASK_PREVIEW_SCAN_LIMIT = 512
const KNOTPORT_DISPATCH_TASK_ID_SCAN_LIMIT = 1024
// Bound searches past multi-KB CLI preambles so malformed large prompts cannot force a full scan.
const KNOTPORT_DISPATCH_TASK_MARKER_SCAN_LIMIT = 32_768
// Pi and OMP put CLI-attached files first, as `<file name="/abs/path">…</file>`, before the typed words.
const ATTACHED_FILE_LEAD = /^<file name="([^"]+)/
const ATTACHED_FILE_CLOSER = '</file>'
// Openers people don't type: a keyed object, an array of objects or strings, or an XML/HTML document.
const PASTED_DATA_LEAD = /^(?:\{\s*"[^"]*"\s*:|\[\s*\{\s*"|\[\s*"[^"]*"\s*,|<\?xml\s|<!doctype\s)/i

/** True when the live prompt is still a Knotport dispatch turn (not sticky metadata alone). */
export function isKnotportDispatchPrompt(prompt: string): boolean {
  return (
    findKnotportDispatchPreambleStart(prompt) !== -1 ||
    getKnotportDispatchBriefPointerDispatchId(prompt) !== null
  )
}

/** Only matching live dispatch IDs (or legacy task IDs) may use sticky labels; missing legacy IDs in truncated status prompts still trust labels. */
export function orchestrationLabelsMatchLiveDispatch(
  entry: Pick<AgentStatusEntry, 'orchestration' | 'prompt'>
): boolean {
  const liveDispatchId = getKnotportDispatchBriefPointerDispatchId(entry.prompt)
  if (liveDispatchId) {
    const orchestrationDispatchId = entry.orchestration?.dispatchId?.trim()
    return Boolean(orchestrationDispatchId && liveDispatchId === orchestrationDispatchId)
  }
  if (!isKnotportDispatchPrompt(entry.prompt)) {
    return false
  }
  const orchestrationTaskId = entry.orchestration?.taskId?.trim()
  if (!orchestrationTaskId) {
    return false
  }
  const liveTaskId = getKnotportDispatchTaskId(entry.prompt)
  if (!liveTaskId) {
    return true
  }
  return liveTaskId === orchestrationTaskId
}

export function getAgentRowPrimaryText(
  entry: Pick<AgentStatusEntry, 'orchestration' | 'prompt'>
): string {
  // Prefer matching task labels, then TASK-body preview; never expose folded lifecycle boilerplate.
  if (orchestrationLabelsMatchLiveDispatch(entry)) {
    return (
      entry.orchestration?.displayName?.trim() ||
      entry.orchestration?.taskTitle?.trim() ||
      getKnotportDispatchTaskPreview(entry.prompt)
    )
  }
  if (isKnotportDispatchPrompt(entry.prompt)) {
    return getKnotportDispatchTaskPreview(entry.prompt)
  }
  return getAgentPromptLabel(entry.prompt)
}

/** A prompt as a label: its words, else an attached file's name, else '' when it opens with pasted data or internal turn XML. */
export function getAgentPromptLabel(prompt: string): string {
  const text = prompt.trim()
  const attachedFile = ATTACHED_FILE_LEAD.exec(text)
  if (attachedFile) {
    const closer = text.lastIndexOf(ATTACHED_FILE_CLOSER)
    const afterFiles = closer === -1 ? '' : text.slice(closer + ATTACHED_FILE_CLOSER.length)
    return getAgentPromptLabel(afterFiles) || getRuntimePathBasename(attachedFile[1])
  }
  const stripped = stripInternalTurnXml(text)
  if (stripped !== text) {
    return stripped ? getAgentPromptLabel(stripped) : ''
  }
  if (PASTED_DATA_LEAD.test(text)) {
    return ''
  }
  return formatPlainTextPreview(text) || text
}

export function getAgentRowGeneratedTitleText(
  entry: Pick<AgentStatusEntry, 'orchestration' | 'prompt'>
): string {
  // Sticky dispatch labels must not rename later work.
  if (isKnotportDispatchPrompt(entry.prompt)) {
    return getAgentRowPrimaryText(entry)
  }
  return entry.prompt
}

export function getKnotportDispatchTaskId(prompt: string): string | null {
  const start = findKnotportDispatchPreambleStart(prompt)
  if (start === -1) {
    return null
  }
  const scan = prompt.slice(start, start + KNOTPORT_DISPATCH_TASK_ID_SCAN_LIMIT)
  const markerIndex = scan.indexOf(KNOTPORT_DISPATCH_TASK_ID_MARKER)
  if (markerIndex === -1) {
    return null
  }
  // Status normalization folds newlines to spaces; delimit task IDs on any whitespace.
  const afterMarker = scan.slice(markerIndex + KNOTPORT_DISPATCH_TASK_ID_MARKER.length).trimStart()
  const idEnd = afterMarker.search(/\s/)
  const idLine = idEnd === -1 ? afterMarker : afterMarker.slice(0, idEnd)
  return idLine || null
}

function getKnotportDispatchTaskPreview(prompt: string): string {
  // Render only bounded marker/preview windows; accept both raw multiline preambles and normalized 200-char single-line task bodies.
  const start = findKnotportDispatchPreambleStart(prompt)
  if (start === -1) {
    return ''
  }
  const scan = prompt.slice(
    start,
    start + KNOTPORT_DISPATCH_TASK_MARKER_SCAN_LIMIT + KNOTPORT_DISPATCH_TASK_PREVIEW_SCAN_LIMIT
  )
  // Share standalone-marker rules so base-drift subjects cannot impersonate the real task separator.
  const taskMarkerIndex = findKnotportDispatchTaskMarkerIndex(scan)
  if (taskMarkerIndex === -1) {
    return ''
  }
  const taskBodyStart = taskMarkerIndex + KNOTPORT_DISPATCH_TASK_MARKER.length
  const taskBody = scan.slice(
    taskBodyStart,
    taskBodyStart + KNOTPORT_DISPATCH_TASK_PREVIEW_SCAN_LIMIT
  )
  for (const line of taskBody.split(/\r?\n/)) {
    const preview = formatPlainTextPreview(line)
    if (preview) {
      return preview
    }
  }
  return ''
}
