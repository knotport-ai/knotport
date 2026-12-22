import { join } from 'node:path'
import { applyPackagedPreviewUserDataPath } from './packaged-preview-identity'
import { keepOutOfReleaseUserData } from './release-user-data-guard'

type BuildApp = Parameters<typeof keepOutOfReleaseUserData>[0] &
  Parameters<typeof applyPackagedPreviewUserDataPath>[0]

export function configureBuildUserDataPath(app: BuildApp, isDev: boolean): void {
  if (isDev) {
    // Why: run-electron-vite-dev.mjs resolves a per-worktree (or shared knotport-dev) profile here; repros also pass isolated ones.
    // Launches that bypass the dev runner still need a dev-only path, or they overwrite the packaged app's runtime pointer under userData and break the knotport CLI.
    app.setPath(
      'userData',
      process.env.KNOTPORT_DEV_USER_DATA_PATH || join(app.getPath('appData'), 'knotport-dev')
    )
  } else {
    applyPackagedPreviewUserDataPath(app)
  }
  // Every choice above can still name the installed app's folder, including an inherited override.
  keepOutOfReleaseUserData(app)
}
