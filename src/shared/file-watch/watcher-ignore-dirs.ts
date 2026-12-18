import exclusions from './workspace-watch-exclusions.json'

// Workspace roots only. Git metadata has separate shallow HEAD/index watches and active ref tracking.
// Parcel can exclude the first eight names at the macOS daemon. The full list also reaches the
// Rust sidecar via ignoreGlobs, Windows, WSL snapshots, and the editor's coverage planner.
export const WATCHER_IGNORE_DIRS: string[] = exclusions
