import { execFileSync } from 'node:child_process'
import { accessSync, constants, readFileSync } from 'node:fs'
import path from 'node:path'

const TOP_UNITS = { B: 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 }

function parseDarwinTopFootprints(stdout) {
  const map = new Map()
  let inTable = false
  for (const line of stdout.split('\n')) {
    if (!inTable) {
      inTable = /^\s*PID\s+MEM\s*$/.test(line)
      continue
    }
    const match = /^\s*(\d+)\s+([\d.]+)([BKMGT])[+-]?\s*$/.exec(line)
    if (!match) {
      continue
    }
    const bytes = Number.parseFloat(match[2]) * TOP_UNITS[match[3]]
    if (Number.isFinite(bytes) && bytes >= 0) {
      map.set(Number.parseInt(match[1], 10), Math.round(bytes))
    }
  }
  return map
}

function parseHelperFootprints(stdout) {
  const map = new Map()
  for (const line of stdout.split('\n')) {
    const match = /^(\d+)\s+(\d+)$/.exec(line.trim())
    if (match) {
      map.set(Number.parseInt(match[1], 10), Number.parseInt(match[2], 10))
    }
  }
  return map
}

function tryBundledDarwinFootprintHelper(rootDir) {
  const candidates = [
    path.join(rootDir, 'out', 'native', 'knotport-process-footprint'),
    path.join(rootDir, 'native', 'process-footprint-macos', 'build', 'knotport-process-footprint')
  ]
  for (const helperPath of candidates) {
    try {
      accessSync(helperPath, constants.X_OK)
      const stdout = execFileSync(helperPath, [], {
        encoding: 'utf8',
        timeout: 5000,
        maxBuffer: 4 * 1024 * 1024
      })
      const parsed = parseHelperFootprints(stdout)
      if (parsed.size > 0) {
        return { source: 'knotport-process-footprint', map: parsed }
      }
    } catch {
      // Try next source.
    }
  }
  return null
}

function readDarwinFootprints(rootDir) {
  const helper = tryBundledDarwinFootprintHelper(rootDir)
  if (helper) {
    return helper
  }
  try {
    const stdout = execFileSync('/usr/bin/top', ['-l', '1', '-stats', 'pid,mem'], {
      encoding: 'utf8',
      timeout: 8000,
      maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, LC_ALL: 'C', LANG: 'C' }
    })
    return { source: 'top', map: parseDarwinTopFootprints(stdout) }
  } catch {
    return { source: 'none', map: new Map() }
  }
}

function readPsRssByPid(pids) {
  const unique = [...new Set(pids.filter((p) => Number.isInteger(p) && p > 0))]
  const result = new Map()
  if (unique.length === 0) {
    return result
  }
  try {
    const stdout = execFileSync('/bin/ps', ['-o', 'pid=,rss=,vsz=,comm=', '-p', unique.join(',')], {
      encoding: 'utf8',
      timeout: 5000
    })
    for (const line of stdout.split('\n')) {
      const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line)
      if (!match) {
        continue
      }
      result.set(Number.parseInt(match[1], 10), {
        rssBytes: Number.parseInt(match[2], 10) * 1024,
        vszBytes: Number.parseInt(match[3], 10) * 1024,
        comm: match[4].trim()
      })
    }
  } catch {
    // Processes may have exited concurrently.
  }
  return result
}

function readLinuxSmapsFootprints(pids) {
  const map = new Map()
  for (const pid of pids) {
    try {
      const text = readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8')
      let privateClean = 0
      let privateDirty = 0
      for (const line of text.split('\n')) {
        const clean = /^Private_Clean:\s+(\d+)\s+kB/.exec(line)
        const dirty = /^Private_Dirty:\s+(\d+)\s+kB/.exec(line)
        if (clean) {
          privateClean = Number.parseInt(clean[1], 10) * 1024
        }
        if (dirty) {
          privateDirty = Number.parseInt(dirty[1], 10) * 1024
        }
      }
      map.set(pid, privateClean + privateDirty)
    } catch {
      // Ignore exited processes.
    }
  }
  return { source: 'smaps_rollup', map }
}

/** Collects both Electron app metrics and OS per-PID private footprint + RSS without touching guest debuggers. */
export async function collectAppMemorySnapshot(app, rootDir = process.cwd()) {
  const electronSnap = await app.evaluate(({ app: electronApp, webContents }) => {
    const allContents = webContents.getAllWebContents()
    const guests = []
    const knotportUiPids = new Set()
    for (const wc of allContents) {
      try {
        if (wc.isDestroyed()) {
          continue
        }
        const pid = wc.getOSProcessId()
        const subframePids = (wc.mainFrame?.framesInSubtree ?? [])
          .map((frame) => frame.osProcessId)
          .filter((id) => Number.isInteger(id) && id > 0)
        if (wc.getType() === 'webview') {
          guests.push({
            id: wc.id,
            pid,
            subframePids,
            url: wc.getURL(),
            isAudible: wc.isCurrentlyAudible(),
            isLoading: wc.isLoading()
          })
        } else {
          // Do not walk framesInSubtree on the embedder window: Chromium includes <webview> guest frames there.
          if (Number.isInteger(pid) && pid > 0) {
            knotportUiPids.add(pid)
          }
        }
      } catch {
        // Ignore concurrently destroyed WebContents.
      }
    }
    const metrics = electronApp.getAppMetrics().map((proc) => ({
      pid: proc.pid,
      type: proc.type,
      workingSetBytes: proc.memory.workingSetSize * 1024,
      privateBytes: (proc.memory.privateBytes ?? 0) * 1024
    }))
    return { guests, knotportUiPids: [...knotportUiPids], metrics }
  })

  const uiPidSet = new Set(electronSnap.knotportUiPids)
  const guestPidSet = new Set()
  for (const guest of electronSnap.guests) {
    if (guest.pid > 0 && !uiPidSet.has(guest.pid)) {
      guestPidSet.add(guest.pid)
    }
    for (const sp of guest.subframePids) {
      if (sp > 0 && !uiPidSet.has(sp)) {
        guestPidSet.add(sp)
      }
    }
  }

  const allPids = [
    ...new Set([...electronSnap.metrics.map((m) => m.pid), ...guestPidSet, ...uiPidSet])
  ]
  const psMap = readPsRssByPid(allPids)
  const osFootprint =
    process.platform === 'darwin'
      ? readDarwinFootprints(rootDir)
      : process.platform === 'linux'
        ? readLinuxSmapsFootprints(allPids)
        : { source: 'electron', map: new Map() }

  const buckets = {
    browserGuests: { pids: [], privateBytes: 0, rssBytes: 0, workingSetBytes: 0 },
    knotportRenderer: { pids: [], privateBytes: 0, rssBytes: 0, workingSetBytes: 0 },
    main: { pids: [], privateBytes: 0, rssBytes: 0, workingSetBytes: 0 },
    gpu: { pids: [], privateBytes: 0, rssBytes: 0, workingSetBytes: 0 },
    utility: { pids: [], privateBytes: 0, rssBytes: 0, workingSetBytes: 0 },
    totalApp: { pids: [], privateBytes: 0, rssBytes: 0, workingSetBytes: 0 }
  }

  const metricByPid = new Map(electronSnap.metrics.map((m) => [m.pid, m]))
  for (const pid of allPids) {
    const metric = metricByPid.get(pid)
    const ps = psMap.get(pid)
    const physBytes = osFootprint.map.get(pid) ?? metric?.privateBytes ?? ps?.rssBytes ?? 0
    const rssBytes = ps?.rssBytes ?? metric?.workingSetBytes ?? 0
    const workingSetBytes = metric?.workingSetBytes ?? rssBytes

    let bucketName = 'utility'
    if (guestPidSet.has(pid)) {
      bucketName = 'browserGuests'
    } else if (uiPidSet.has(pid)) {
      bucketName = 'knotportRenderer'
    } else if (metric?.type === 'Browser') {
      bucketName = 'main'
    } else if (metric?.type === 'GPU') {
      bucketName = 'gpu'
    }
    const target = buckets[bucketName]
    target.pids.push(pid)
    target.privateBytes += physBytes
    target.rssBytes += rssBytes
    target.workingSetBytes += workingSetBytes

    buckets.totalApp.pids.push(pid)
    buckets.totalApp.privateBytes += physBytes
    buckets.totalApp.rssBytes += rssBytes
    buckets.totalApp.workingSetBytes += workingSetBytes
  }

  return {
    sampledAt: Date.now(),
    footprintSource: osFootprint.source,
    liveGuestCount: electronSnap.guests.length,
    liveGuestPidCount: guestPidSet.size,
    guests: electronSnap.guests,
    buckets
  }
}
