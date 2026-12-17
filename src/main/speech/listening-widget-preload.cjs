// The sandboxed panel has no network, page scripts or application bridge.
const { ipcRenderer } = require('electron')
const byId = (id) => document.getElementById(id)
let visibleRow
let timer
let hearing = false
let caption = ''
ipcRenderer.on('listening:level', (_event, level, active) => {
  byId('wave').style.setProperty('--amplitude', String(0.4 + 0.6 * Math.sqrt(level)))
  if (active !== hearing) {
    hearing = active
    byId('activity').textContent = caption ? '' : hearing ? 'Hearing audio…' : 'Waiting for speech'
  }
})

function renderStatus({
  paused,
  startup,
  elapsedMs = 0,
  startedAt,
  source,
  stageLabel,
  caption: text
}) {
  caption = paused || startup ? '' : text || ''
  clearTimeout(timer)
  byId('wave').hidden = paused || !!startup
  byId('paused').toggleAttribute('hidden', !paused)
  byId('progress').hidden = !startup
  byId('pause').disabled = !!startup
  byId('toggle').hidden = !!startup
  if (paused || startup) {
    hearing = false
    byId('wave').style.removeProperty('--amplitude')
  }
  byId('activity').textContent =
    paused || startup || caption ? '' : hearing ? 'Hearing audio…' : 'Waiting for speech'
  byId('source').textContent = startup ? startup.detail : caption || source
  if (startup) {
    byId('status').textContent = startup.label
    byId('progress').value = startup.percent
    byId('progress').setAttribute('aria-label', startup.label)
    return
  }
  const tick = () => {
    const millis = elapsedMs + (startedAt === undefined ? 0 : Math.max(0, Date.now() - startedAt))
    const seconds = Math.floor(millis / 1000)
    const clock = [Math.floor(seconds / 60), seconds % 60]
      .map((n) => String(n).padStart(2, '0'))
      .join(':')
    byId('status').textContent = `${paused ? 'Paused' : stageLabel || 'Listening'} · ${clock}`
    if (!paused && startedAt !== undefined) {
      timer = setTimeout(tick, 1000 - (millis % 1000))
    }
  }
  tick()
}
ipcRenderer.on('listening:render', (_event, state) => {
  const { paused, unread, expanded, latest, dark, saved } = state
  visibleRow = expanded && latest ? state.rowId : undefined
  document.documentElement.classList.toggle('dark', dark)
  renderStatus(state)
  byId('evaluation').hidden = !state.controlLabel || paused
  byId('evaluation').textContent = state.controlLabel || ''
  byId('draft').hidden = state.hasDraft === false
  byId('count').textContent = unread ? `${unread} unread` : ''
  byId('toggle').setAttribute('aria-expanded', String(expanded))
  byId('toggle').setAttribute('aria-label', expanded ? 'Collapse' : 'Show suggestion')
  byId('toggle').title = expanded
    ? 'Collapse'
    : 'Show suggestion. It may be visible if you share this screen.'
  byId('body').hidden = !expanded
  byId('tip').textContent = expanded ? latest || 'No new suggestions' : ''
  byId('actions').hidden = !visibleRow
  byId('save').disabled = !!saved
  byId('save-label').textContent = saved ? 'Saved' : 'Save'
  byId('pause-icon').setAttribute('d', paused ? 'M6 4l13 8-13 8z' : 'M8 5v14M16 5v14')
  byId('pause-label').textContent = paused ? 'Resume' : 'Pause'
})
ipcRenderer.on('listening:finished', (_event, label) => {
  clearTimeout(timer)
  const message = document.createElement('strong')
  message.textContent = label
  message.setAttribute('role', 'status')
  document.querySelector('main').replaceChildren(message)
})
window.addEventListener('DOMContentLoaded', () => {
  for (const id of [
    'evaluation',
    'toggle',
    'pause',
    'stop',
    'return',
    'draft',
    'save',
    'dismiss'
  ]) {
    byId(id).onclick = () => ipcRenderer.send('listening:click', id, visibleRow)
  }
})
