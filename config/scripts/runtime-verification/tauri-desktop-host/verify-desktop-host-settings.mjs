// Usage: node config/scripts/runtime-verification/tauri-desktop-host/verify-desktop-host-settings.mjs [--out dir] [--node path]
// Needs `pnpm run build:web` (out/web) and `node src-tauri/scripts/build-local-runtime.mjs` (out/knotportd-tauri).
// Drives the web bundle the Tauri shell loads against a real local knotportd (KNOTPORT_TAURI_LOCAL_DESKTOP=1)
// on a throwaway profile, in headless Chrome with a mock keychain. Nothing opens on the desktop.
// 1. Desktop host (window.__KNOTPORT_DESKTOP_HOST__, as the Tauri shell sets it) lists every desktop-only Settings page.
// 2. A remote browser (no capability) still hides them, as it hides agent awake, workspace trust and Caffeinate.
// 3. Preferences live in the profile: with WebView storage wiped, rail buttons return, also after a knotportd restart.
// Writes report.json and one screenshot per desktop-only page to --out.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createReadStream, existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { chromium } from 'playwright-core'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const WEB_DIR = path.join(REPO_ROOT, 'out/web')
const RUNTIME_ENTRY = path.join(REPO_ROOT, 'out/knotportd-tauri/knotportd-server.js')
const argValue = (flag, fallback) => {
  const index = process.argv.indexOf(flag)
  return index === -1 ? fallback : process.argv[index + 1]
}
const OUT = path.resolve(argValue('--out', '.cache/tauri-desktop-host-settings'))
const NODE_BIN = argValue('--node', process.env.KNOTPORT_TAURI_NODE_BIN ?? process.execPath)

// Settings pages a desktop host shows and a remote browser hides (Dev only appears in dev builds).
const DESKTOP_ONLY_PAGES = [
  'Computer Use',
  'Voice',
  'Knotport Account',
  'Workspace Cleanup',
  'Bots',
  'Notifications',
  'SSH Hosts',
  'macOS Permissions',
  'Advanced',
  'Browser',
  'Mobile Emulator'
]
// Desktop-only controls on shared pages, and the status-bar segment, by their visible copy.
const DESKTOP_ONLY_AGENT_CONTROLS = [
  'Keep computer awake',
  'Trust the folder when Knotport starts an agent'
]
const SETTINGS_STORAGE_KEYS = ['knotport.web.settings.v1', 'knotport.web.ui.v1']
const CONTENT_TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }

assert.ok(existsSync(path.join(WEB_DIR, 'web-index.html')), 'Run pnpm run build:web first.')
assert.ok(existsSync(RUNTIME_ENTRY), 'Run node src-tauri/scripts/build-local-runtime.mjs first.')
await mkdir(OUT, { recursive: true })

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createNetServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

function serveWeb(port) {
  const server = createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, 'http://x').pathname)
    const file = path.join(WEB_DIR, path.normalize(pathname).replace(/^(\.\.[/\\])+/, ''))
    if (!file.startsWith(WEB_DIR) || !existsSync(file) || !statSync(file).isFile()) {
      response.writeHead(404).end()
      return
    }
    response.writeHead(200, {
      'content-type': CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream'
    })
    createReadStream(file).pipe(response)
  })
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)))
}

// Same environment the Tauri shell gives its knotportd (src-tauri/src/local_runtime.rs); HOME stays real.
function startKnotportd(userData, port) {
  const child = spawn(
    NODE_BIN,
    [
      RUNTIME_ENTRY,
      '--port',
      String(port),
      '--bind',
      '127.0.0.1',
      '--grant-desktop-control',
      '--json'
    ],
    {
      env: {
        ...process.env,
        KNOTPORT_USER_DATA: userData,
        KNOTPORT_USER_DATA_PATH: userData,
        KNOTPORT_TAURI_LOCAL_DESKTOP: '1',
        KNOTPORT_BROWSER_BACKEND: 'external-chromium',
        KNOTPORT_SHUTDOWN_DAEMON_ON_EXIT: '1',
        KNOTPORT_BACKGROUND_LAUNCH: '1'
      },
      stdio: ['ignore', 'pipe', 'ignore']
    }
  )
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('knotportd did not report ready')), 60_000)
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      try {
        const ready = JSON.parse(line)
        if (ready.type === 'knotport_server_ready') {
          clearTimeout(timer)
          resolve({ child, pairingUrl: ready.pairing.url })
        }
      } catch {
        // Only the JSON ready line matters.
      }
    })
    child.once('exit', (code) => reject(new Error(`knotportd exited early (${code})`)))
  })
}

function stopKnotportd(child) {
  return new Promise((resolve) => {
    if (child.exitCode !== null) {
      resolve()
      return
    }
    child.once('exit', () => resolve())
    child.kill('SIGTERM')
  })
}

async function openContext(browser, desktopHost) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2
  })
  if (desktopHost) {
    await context.addInitScript(() => {
      window.__KNOTPORT_DESKTOP_HOST__ = true
    })
  }
  const page = await context.newPage()
  page.setDefaultTimeout(30_000)
  return { context, page }
}

async function loadApp(page, url) {
  await page.goto(url)
  await page.waitForFunction(() => document.querySelector('[aria-label="App navigation"]'), null, {
    timeout: 60_000
  })
  await page.waitForTimeout(1500)
  await page.keyboard.press('Escape')
}

const railLabels = (page) =>
  page.evaluate(() =>
    Array.from(
      document.querySelectorAll(
        '[aria-label="App navigation"] [aria-label], [aria-label="App tools"] [aria-label]'
      )
    ).map((element) => element.getAttribute('aria-label'))
  )

async function wipeWebPreferencesAndReload(page) {
  await page.evaluate((keys) => {
    for (const key of keys) {
      localStorage.removeItem(key)
    }
  }, SETTINGS_STORAGE_KEYS)
  await page.reload()
  await page.waitForFunction(() => document.querySelector('[aria-label="App navigation"]'), null, {
    timeout: 60_000
  })
  await page.waitForTimeout(2000)
  await page.keyboard.press('Escape')
}

async function openSettings(page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click()
  await page
    .getByRole('menuitem')
    .filter({ hasText: /^Settings/ })
    .first()
    .click()
  await page.getByText('Back to app').first().waitFor()
  await page.waitForTimeout(1000)
}

const settingsNav = (page) =>
  page.evaluate(() => {
    const back = Array.from(document.querySelectorAll('button, a')).find(
      (element) => element.textContent.trim() === 'Back to app'
    )
    const sidebar =
      back?.closest('aside, nav, [role="navigation"]') ?? back?.parentElement?.parentElement
    return Array.from((sidebar ?? document).querySelectorAll('button, a'))
      .map((element) => element.textContent.trim())
      .filter(Boolean)
  })

async function desktopControls(page) {
  const caffeinate = await page.locator('[aria-label^="Keep computer awake,"]').count()
  await clickSettingsPage(page, 'Agents')
  const text = await page.evaluate(() => document.body.innerText)
  return {
    agentControls: DESKTOP_ONLY_AGENT_CONTROLS.filter((label) => text.includes(label)),
    caffeinateSegment: caffeinate > 0
  }
}

async function clickSettingsPage(page, name) {
  const clicked = await page.evaluate((label) => {
    const element = Array.from(document.querySelectorAll('button, a, [role="button"]')).find(
      (candidate) => candidate.textContent.trim() === label
    )
    element?.click()
    return Boolean(element)
  }, name)
  await page.waitForTimeout(1500)
  return clicked
}

const userData = mkdtempSync(path.join(os.tmpdir(), 'knotport-desktop-host-'))
const report = { pages: {}, profile: {}, errors: [] }
const webPort = await freePort()
const runtimePort = await freePort()
const webServer = await serveWeb(webPort)
const webUrl = `http://127.0.0.1:${webPort}/web-index.html`
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-mock-keychain', '--password-store=basic']
})
let runtime = await startKnotportd(userData, runtimePort)
try {
  const desktop = await openContext(browser, true)
  desktop.page.on('pageerror', (error) => report.errors.push(error.message))
  desktop.page.on('console', (message) => {
    // Error boundaries log contained render crashes instead of throwing them.
    if (message.type() === 'error' && message.text().includes('render crash')) {
      report.errors.push(message.text().slice(0, 2000))
    }
  })
  await loadApp(desktop.page, `${webUrl}#${runtime.pairingUrl}`)

  // Preferences: write through, wipe the WebView copy, and read them back from the profile.
  await desktop.page.evaluate(() =>
    window.api.settings.set({ showArtifactsButton: true, showSkillsButton: true })
  )
  await desktop.page.waitForTimeout(1500)
  await wipeWebPreferencesAndReload(desktop.page)
  report.profile.railAfterWipe = await railLabels(desktop.page)

  await openSettings(desktop.page)
  report.desktopNav = await settingsNav(desktop.page)
  for (const name of DESKTOP_ONLY_PAGES) {
    const clicked = await clickSettingsPage(desktop.page, name)
    const crashed = await desktop.page.getByText('This page hit an error').count()
    const file = `desktop-${name.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')}.png`
    await desktop.page.screenshot({ path: path.join(OUT, file) })
    report.pages[name] = { clicked, crashed: crashed > 0, screenshot: file }
    if (name === 'Bots') {
      // knotportd seeds starter bots, so this computer's group must list them.
      report.botsListedHere = !(await desktop.page
        .getByText('No bots on this computer yet')
        .count())
    }
  }
  report.desktopControls = await desktopControls(desktop.page)

  // A restart hands out a fresh single-use pairing offer for the remote browser.
  await stopKnotportd(runtime.child)
  runtime = await startKnotportd(userData, runtimePort)
  await wipeWebPreferencesAndReload(desktop.page)
  report.profile.railAfterRestart = await railLabels(desktop.page)
  await desktop.context.close()

  const remote = await openContext(browser, false)
  await loadApp(remote.page, `${webUrl}#${runtime.pairingUrl}`)
  report.remoteRail = await railLabels(remote.page)
  await openSettings(remote.page)
  report.remoteNav = await settingsNav(remote.page)
  report.remoteControls = await desktopControls(remote.page)
  await remote.page.screenshot({ path: path.join(OUT, 'remote-settings.png') })
  await remote.context.close()
} finally {
  await browser.close()
  await stopKnotportd(runtime.child)
  webServer.close()
  rmSync(userData, { recursive: true, force: true })
}

const checks = {
  desktopShowsDesktopOnlyPages: DESKTOP_ONLY_PAGES.every((name) =>
    report.desktopNav.includes(name)
  ),
  remoteHidesDesktopOnlyPages: DESKTOP_ONLY_PAGES.every((name) => !report.remoteNav.includes(name)),
  noPageCrashed:
    Object.values(report.pages).every((page) => page.clicked && !page.crashed) &&
    !report.errors.some((error) => error.includes('render crash')),
  railFromProfile: ['Network', 'Skills'].every((label) =>
    report.profile.railAfterWipe.includes(label)
  ),
  railAfterRestart: ['Network', 'Skills'].every((label) =>
    report.profile.railAfterRestart.includes(label)
  ),
  remoteKeepsOwnRail: !report.remoteRail.includes('Skills'),
  botsListedUnderThisComputer: report.botsListedHere === true,
  desktopShowsDesktopOnlyControls:
    report.desktopControls.agentControls.length === DESKTOP_ONLY_AGENT_CONTROLS.length &&
    report.desktopControls.caffeinateSegment,
  remoteHidesDesktopOnlyControls:
    report.remoteControls.agentControls.length === 0 && !report.remoteControls.caffeinateSegment
}
report.checks = checks
await writeFile(path.join(OUT, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
console.log(JSON.stringify(checks, null, 2))
console.log(`Report and screenshots: ${OUT}`)
assert.ok(Object.values(checks).every(Boolean), 'Desktop-host Settings parity check failed')
