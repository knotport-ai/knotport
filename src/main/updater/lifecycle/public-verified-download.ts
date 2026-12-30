import type { PublicMacRelease } from '../releases/public-mac-release'

/**
 * Why an archive is fetched. Only `explicit-restart` may restart Knotport once running work stops;
 * `explicit` is a download someone asked for before taking its restart back.
 */
export type PublicDownloadIntent = 'background' | 'explicit' | 'explicit-restart'

/** The download electron-updater is running, so its result cannot be taken for a restart request. */
export type PendingPublicDownload = {
  version: string
  downloadIntent: PublicDownloadIntent
  /** SHA-512 approved when the download began. */
  digest: string | null
}

export type VerifiedPublicDownload = {
  version: string
  downloadIntent: PublicDownloadIntent
  /** The approved SHA-512. The bytes in `file` are hashed against it again before they install. */
  digest: string
  file: string
  origin: 'cdn' | 'github'
}

/**
 * An archive as electron-updater reported it. `digest` comes from the manifest it downloaded for:
 * a repeated download in one session reuses the file without hashing it.
 */
export type DownloadedArchive = { version: string; digest: string | null; file: string }

/** The finished archive, or null when it was downloaded for another manifest than the approved one. */
export function verifiedPublicDownload(
  pending: PendingPublicDownload,
  archive: DownloadedArchive | null,
  origin: PublicMacRelease['origin']
): VerifiedPublicDownload | null {
  return archive?.version !== pending.version ||
    archive.digest === null ||
    archive.digest !== pending.digest
    ? null
    : {
        version: pending.version,
        downloadIntent: pending.downloadIntent,
        digest: archive.digest,
        file: archive.file,
        origin: origin ?? 'github'
      }
}

/** Whether the verified archive is still the release this Mac would install. */
export function isVerifiedPublicDownload(
  download: VerifiedPublicDownload | null,
  release: PublicMacRelease | null,
  version: string
): download is VerifiedPublicDownload {
  return (
    download !== null &&
    release !== null &&
    download.version === version &&
    release.version === version &&
    download.digest === release.zip?.sha512
  )
}
