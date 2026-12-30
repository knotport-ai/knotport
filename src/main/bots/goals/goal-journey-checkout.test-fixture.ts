// A repository on disk for goal drafts, with a bare one beside it standing in for GitHub.
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

/** A real clone of acme/api with a bare repository as its GitHub, made when first asked for. */
export class JourneyCheckout {
  readonly reviews: Record<string, unknown>[] = []
  readonly worktrees = new Map<string, string>()
  readonly main: string
  readonly remote: string
  private made = false

  constructor(private readonly root: string) {
    this.main = join(root, 'api')
    this.remote = join(root, 'api.git')
  }

  git(cwd: string, ...args: string[]): string {
    return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  }

  make(): this {
    mkdirSync(this.remote)
    this.git(this.remote, 'init', '--quiet', '--bare')
    this.git(this.remote, 'symbolic-ref', 'HEAD', 'refs/heads/main')
    this.git(this.root, 'init', '--quiet', 'api')
    this.git(this.main, 'remote', 'add', 'origin', this.remote)
    this.git(this.main, 'symbolic-ref', 'HEAD', 'refs/heads/main')
    this.git(this.main, 'config', 'user.name', 'Owner')
    this.git(this.main, 'config', 'user.email', 'owner@example.com')
    this.git(this.main, 'config', 'commit.gpgsign', 'false')
    this.git(this.main, 'commit', '--quiet', '--allow-empty', '-m', 'Start')
    this.git(this.main, 'push', '--quiet', 'origin', 'main')
    this.made = true
    return this
  }

  repos() {
    const gitRemoteIdentity = { canonicalKey: 'github.com/acme/api', remoteName: 'origin' }
    return this.made ? [{ id: 'r1', path: this.main, displayName: 'API', gitRemoteIdentity }] : []
  }

  /** A name whose branch an earlier try left gets a number, as Knotport's own worktrees do. */
  add = async (asked: { name: string }) => {
    const taken = this.branches(this.main)
    let name = asked.name
    for (let count = 2; taken.includes(name); count += 1) {
      name = `${asked.name}-${count}`
    }
    const path = join(this.root, 'worktrees', name)
    this.git(this.main, 'worktree', 'add', '--quiet', '-b', name, path, 'main')
    this.worktrees.set(name, path)
    return { worktree: { id: name, path, branch: `refs/heads/${name}`, baseRef: 'origin/main' } }
  }

  remove = async (selector: string, { force }: { force: boolean }) => {
    const id = selector.replace(/^id:/, '')
    const path = this.worktrees.get(id) ?? ''
    this.git(this.main, 'worktree', 'remove', ...(force ? ['--force'] : []), path)
    this.worktrees.delete(id)
  }

  openReview = async (review: Record<string, unknown>) => {
    this.reviews.push(review)
    return { ok: true, url: `https://github.com/acme/api/pull/${40 + this.reviews.length}` }
  }

  branches(repo: string): string[] {
    return this.git(repo, 'branch', '--format=%(refname:short)').split('\n').filter(Boolean)
  }

  pathOf(run: { worktree?: string }): string {
    return this.worktrees.get(run.worktree?.replace(/^id:/, '') ?? '') ?? ''
  }
}
