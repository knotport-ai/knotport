import { getAppEnvironment, hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'

export function desktopResourcesPath(): string | undefined {
  return (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
}

export function isPackagedDesktop(): boolean {
  return (
    Boolean(process.versions.electron || desktopResourcesPath()) &&
    hasAppEnvironment() &&
    getAppEnvironment().isPackaged()
  )
}
