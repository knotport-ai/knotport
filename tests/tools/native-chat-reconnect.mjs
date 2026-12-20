import assert from 'node:assert/strict'

export async function checkReconnect(root, theme) {
  const result = await root.evaluate(async (pane) => {
    const transcript = () => pane.querySelector('[data-native-chat-scroll]')
    const original = transcript()
    const queue = () => pane.querySelector('[data-native-chat-queue]')
    const originalQueue = queue()
    const windowRows = () => [...pane.querySelectorAll('[data-native-chat-window] > [data-index]')]
    const tail = windowRows().at(-1)
    const initialTop = original.scrollTop
    const height = original.clientHeight
    const read = () => JSON.parse(document.documentElement.dataset.fixtureRead)
    const stats = {
      frames: 0,
      blank: 0,
      replaced: 0,
      queueChanges: 0,
      tailChanges: 0,
      scrollDrift: 0,
      heightDrift: 0,
      min: Infinity,
      max: 0,
      notReady: 0
    }
    const lengths = new Set()
    let running = true
    function sample() {
      if (!running) {
        return
      }
      stats.frames++
      lengths.add(tail.innerText.length)
      const scroll = transcript(),
        rows = windowRows()
      if (scroll !== original) {
        stats.replaced++
      }
      if (
        queue() !== originalQueue ||
        !queue()?.querySelector('[data-queued-message-id="next"]')?.checkVisibility()
      ) {
        stats.queueChanges++
      }
      if (tail !== rows.at(-1)) {
        stats.tailChanges++
      }
      const view = scroll?.getBoundingClientRect()
      if (
        !view?.height ||
        !rows.some((row) => {
          const box = row.getBoundingClientRect()
          return (
            box.bottom > view.top &&
            box.top < view.bottom &&
            row.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
            row.innerText.trim()
          )
        })
      ) {
        stats.blank++
      }
      if (scroll) {
        stats.scrollDrift = Math.max(stats.scrollDrift, Math.abs(initialTop - scroll.scrollTop))
        stats.heightDrift = Math.max(stats.heightDrift, Math.abs(height - scroll.clientHeight))
      }
      stats.min = Math.min(stats.min, rows.length)
      stats.max = Math.max(stats.max, rows.length)
      if (read().status !== 'ready') {
        stats.notReady++
      }
      requestAnimationFrame(sample)
    }
    sample()
    const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    const send = (name) => window.dispatchEvent(new Event(`fixture-${name}`))
    const cycle = async () => {
      send('submit')
      await pause(50)
      send('reject')
      await pause(50)
    }
    for (let i = 0; i < 10; i++) {
      await cycle()
    }
    const before = read()
    send('end')
    for (let i = 0; i < 100 && !read().resumed; i++) {
      await pause(50)
    }
    for (let i = 0; i < 76; i++) {
      send('catch-up')
      await new Promise(requestAnimationFrame)
    }
    for (let i = 0; i < 10; i++) {
      await cycle()
    }
    // The paced Markdown renderer may still be revealing the final characters.
    for (let i = 0; i < 100 && !tail.innerText.includes('Reviewing build 240.'); i++) {
      await pause(50)
    }
    await pause(350)
    running = false
    return {
      stats,
      before,
      after: read(),
      textLengths: lengths.size,
      complete: tail.innerText.includes('Reviewing build 240.')
    }
  })
  console.log(theme, result)
  const { stats, before, after } = result
  assert.ok(result.complete && result.textLengths >= 3)
  assert.ok(!before.resumed && after.resumed && after.sequence === before.sequence + 2 * 5710)
  assert.equal(stats.blank, 0)
  assert.ok(stats.frames >= 76 && stats.max < 40 && stats.min > 0)
  assert.equal(stats.replaced, 0)
  assert.equal(stats.queueChanges, 0)
  assert.equal(stats.tailChanges, 0)
  assert.equal(stats.notReady, 0)
  assert.ok(stats.scrollDrift <= 1 && stats.heightDrift <= 1)
  assert.ok(after.count >= 720 && after.count <= 724 && after.submissions <= 256)
}
