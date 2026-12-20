import { _electron as electron } from '@stablyai/playwright-test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const ONBOARDING_FINAL_STEP = 3
const ONBOARDING_FLOW_VERSION = 2

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function runCmd(command, args, options = {}) {
  return execFileSync(command, args, {
    stdio: options.stdio ?? 'pipe',
    encoding: 'utf8',
    ...options
  })
}

export function buildAppIfNeeded(root, skipBuild) {
  const mainPath = path.join(root, 'out', 'main', 'index.js')
  if (skipBuild && existsSync(mainPath)) {
    return mainPath
  }
  if (skipBuild) {
    throw new Error(`--skip-build requested, but ${mainPath} does not exist`)
  }
  runCmd(
    process.execPath,
    [
      path.join(root, 'config/scripts/desktop-build/execution/run-electron-vite-build.mjs'),
      '--mode',
      'e2e'
    ],
    { cwd: root, stdio: 'inherit', env: { ...process.env, VITE_EXPOSE_STORE: 'true' } }
  )
  return mainPath
}

function makeCompletedOnboardingProfile(maxHiddenLive) {
  return {
    settings: {
      browserGuestWorktreeRetentionBudget: true,
      browserMemorySaverHours: 4,
      browserMemorySaverMaxHiddenLive: maxHiddenLive,
      telemetry: {
        optedIn: true,
        installId: '00000000-0000-4000-8000-000000000000',
        existedBeforeTelemetryRelease: false
      }
    },
    onboarding: {
      flowVersion: ONBOARDING_FLOW_VERSION,
      closedAt: 1,
      outcome: 'completed',
      lastCompletedStep: ONBOARDING_FINAL_STEP
    },
    ui: {
      contextualToursSeenIds: [
        'workspace-board',
        'browser',
        'tasks',
        'automations',
        'workspace-creation'
      ],
      contextualToursAutoEligible: false,
      projectOrderManualDefaultNoticeDismissed: true
    }
  }
}

function createBenchRepo(worktreeCount = 3) {
  const repoDir = mkdtempSync(path.join(os.tmpdir(), 'knotport-browser-mem-repo-'))
  const cleanupDirs = [repoDir]
  runCmd('git', ['init'], { cwd: repoDir })
  runCmd('git', ['config', 'user.email', 'bench@test.local'], { cwd: repoDir })
  runCmd('git', ['config', 'user.name', 'Memory Bench'], { cwd: repoDir })
  writeFileSync(path.join(repoDir, 'README.md'), '# Browser Memory Benchmark\n')
  runCmd('git', ['add', '-A'], { cwd: repoDir })
  runCmd('git', ['commit', '-m', 'Initial fixture'], { cwd: repoDir })
  for (let i = 2; i <= worktreeCount; i += 1) {
    const wtDir = path.join(path.dirname(repoDir), `knotport-browser-mem-wt-${i}-${Date.now()}`)
    cleanupDirs.push(wtDir)
    runCmd('git', ['worktree', 'add', wtDir, '-b', `bench-wt-${i}`], { cwd: repoDir })
  }
  return { repoDir, cleanupDirs }
}

function cleanBaseEnv() {
  const env = { ...process.env }
  for (const key of [
    'ELECTRON_RUN_AS_NODE',
    'ELECTRON_RENDERER_URL',
    'NODE_ENV_ELECTRON_VITE',
    'KNOTPORT_DEV_RENDERER_PORT',
    'KNOTPORT_DEV_USER_DATA_PATH',
    'KNOTPORT_USER_DATA_PATH',
    'CODEX_HOME',
    'KNOTPORT_CODEX_HOME'
  ]) {
    delete env[key]
  }
  return env
}

export async function launchBenchApp(mainPath, extraEnv, maxHiddenLive) {
  const userDataDir = mkdtempSync(path.join(os.tmpdir(), 'knotport-browser-mem-userdata-'))
  const isolatedHome = path.join(userDataDir, 'home')
  mkdirSync(isolatedHome, { recursive: true })
  writeFileSync(
    path.join(userDataDir, 'knotport-data.json'),
    `${JSON.stringify(makeCompletedOnboardingProfile(maxHiddenLive), null, 2)}\n`
  )
  const { repoDir, cleanupDirs } = createBenchRepo(3)
  cleanupDirs.push(userDataDir)

  const app = await electron.launch({
    args: ['--autoplay-policy=no-user-gesture-required', mainPath],
    env: {
      ...cleanBaseEnv(),
      NODE_ENV: 'development',
      KNOTPORT_E2E_HEADLESS: '1',
      KNOTPORT_E2E_USER_DATA_DIR: userDataDir,
      HOME: isolatedHome,
      USERPROFILE: isolatedHome,
      KNOTPORT_E2E_HOME_DIR: isolatedHome,
      ...extraEnv
    }
  })

  const page = await app.firstWindow({ timeout: 120_000 })
  await page.waitForLoadState('domcontentloaded')
  await page.waitForFunction(() => Boolean(window.__store), null, { timeout: 30_000 })
  await page.waitForFunction(
    () => window.__store?.getState().workspaceSessionReady === true,
    null,
    { timeout: 60_000 }
  )

  const worktreeIds = await page.evaluate(async (repoPath) => {
    const added = await window.api.repos.add({ path: repoPath })
    if ('error' in added) {
      throw new Error(String(added.error))
    }
    const store = window.__store
    await store.getState().fetchRepos({ runtimeEnvironmentId: null })
    await store.getState().fetchWorktrees(added.repo.id, { requireAuthoritative: true })
    const detected = (store.getState().detectedWorktreesByRepo[added.repo.id]?.worktrees ?? [])
      .filter((w) => !w.selectedCheckout)
      .map((w) => w.path)
    await store.getState().updateRepo(added.repo.id, {
      externalWorktreeVisibility: 'show',
      importedExternalWorktreePaths: detected,
      externalWorktreeInboxBaselinePaths: detected
    })
    await store.getState().fetchWorktrees(added.repo.id, { requireAuthoritative: true })
    const wts = store.getState().worktreesByRepo[added.repo.id] ?? []
    for (const wt of wts) {
      store.getState().setActiveWorktree(wt.id)
    }
    store.getState().setActiveWorktree(wts[0].id)
    return wts.map((w) => w.id)
  }, repoDir)

  return {
    app,
    page,
    worktreeIds,
    async dispose() {
      const pid = app.process().pid
      try {
        await Promise.race([app.close(), sleep(6000)])
      } catch {
        // Ignore timeout during forced shutdown.
      }
      try {
        if (pid) {
          process.kill(pid, 'SIGKILL')
        }
      } catch {
        // Already exited.
      }
      for (const dir of cleanupDirs) {
        try {
          rmSync(dir, { recursive: true, force: true })
        } catch {
          // Best-effort temp cleanup.
        }
      }
    }
  }
}

export async function waitForGuestLoadedByOrigin(app, originPrefix, timeoutMs = 20_000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const found = await app.evaluate(({ webContents }, prefix) => {
      for (const wc of webContents.getAllWebContents()) {
        if (!wc.isDestroyed() && wc.getType() === 'webview' && wc.getURL().startsWith(prefix)) {
          return {
            id: wc.id,
            loading: wc.isLoading(),
            url: wc.getURL(),
            audible: wc.isCurrentlyAudible()
          }
        }
      }
      return null
    }, originPrefix)
    if (found && !found.loading) {
      return found
    }
    await sleep(150)
  }
  throw new Error(`Timed out waiting for guest at ${originPrefix}`)
}
