// Bilingual tokenization, exact-symbol extraction, query expansion, and scoring for FTS5.
import * as fs from 'node:fs'
import { join } from 'node:path'
import * as L from '../../../shared/bot-memory/ledger'
import { DREAM_TOPIC_NAME } from './dream-files'

const STOP = new Set(
  'a an the and or but of to in on at for by with from as is are was were be been being it its this that these those what which who when where how why should must can does do did rule prefers decided lesson fact note exact iso date current currently cli flag owner url version value policy setting'.split(
    ' '
  )
)
const ZH_Q =
  /\u8bf7\u95ee|\u4ec0\u4e48|\u54ea\u4e2a|\u54ea\u4e9b|\u600e\u4e48|\u5982\u4f55|\u591a\u5c11|\u662f\u5426|\u80fd\u5426|\u662f\u8c01|[\u7684\u4e86\u5417\u5462\u554a\u5427]/g
const SYM_RE = /(?:--[a-z0-9-]+|#[0-9]{3,6}|[A-Z]{2,}_[A-Z0-9_]+)/g
const ENT_RE = /\b[a-z][a-z0-9]{1,}-[a-z0-9]{2,}\b/g
export const encSym = (s: string) => `sym_${s.toLowerCase().replace(/[^a-z0-9]/g, '_')}`
export const escFts = (s: string) => `"${s.replace(/"/g, '""')}"`
const uniq = <T>(a: Iterable<T>) => [...new Set(a)]
const cjkBi = (s: string) =>
  (s.match(/[\u4e00-\u9fff]{2,}/g) ?? []).flatMap((r) =>
    Array.from({ length: r.length - 1 }, (_, i) => r.slice(i, i + 2))
  )
const dedupC = (s: string) => s.replace(/([bcdfghjklmnpqrstvwxz])\1$/, '$1')
export const stemWord = (w: string): string => {
  const s =
    w.length > 5 && w.endsWith('ing')
      ? dedupC(w.slice(0, -3))
      : w.length > 4 && w.endsWith('ies')
        ? `${w.slice(0, -3)}y`
        : w.length > 4 && (w.endsWith('ed') || w.endsWith('es'))
          ? dedupC(w.slice(0, -2))
          : w.length > 3 && w.endsWith('s') && !w.endsWith('ss')
            ? w.slice(0, -1)
            : w
  return s.length > 4 && s.endsWith('e') && !s.endsWith('ee') ? s.slice(0, -1) : s
}
const GLOSS: readonly [string, string[], string[]][] =
  '\u9501\u6587\u4ef6:lockfile|\u4f9d\u8d56:dependency dependencies install|\u53d1\u7248:release|\u53d1\u5e03:release deploy publish|\u6807\u7b7e:tag tagging|\u63d0\u4ea4:commit commits|\u8bc4\u5ba1:review reviewer|\u5ba1\u6838:review reviewer|\u538b\u7f29:squash compress compression gzip zstd|\u4fee\u8865:fixup patch|\u8fc7\u671f:expired expire ttl|\u4f1a\u8bdd:session sessions|\u8bb0\u5f55:transcript transcripts log|\u4fdd\u5b58:archive retain retention|\u5f52\u6863:archive archived|\u5b58\u50a8:storage disk|\u51b7\u5b58:cold|\u6263\u8d39:billing charge cost|\u8d26\u5355:billing invoice|\u91cd\u8bd5:retry retries backoff|\u72ec\u7acb:independent|\u90e8\u7f72:deploy deployment|\u56de\u6eda:rollback|\u7f13\u5b58:cache caching|\u5bc6\u94a5:secret key credential credentials|\u79d8\u94a5:secret key|\u51ed\u636e:credential credentials|\u51ed\u8bc1:credential credentials|\u8d85\u65f6:timeout timeouts|\u65e5\u5fd7:log logs logging changelog|\u66f4\u65b0\u65e5\u5fd7:changelog changelogs|\u683c\u5f0f:format formatter|\u6570\u636e\u5e93:database sql postgres sqlite|\u8868\u7ed3\u6784:schema table|\u5efa\u8868:schema table|\u63a2\u9488:probe healthcheck|\u9884\u53d1:staging|\u503c\u73ed:on-call oncall page|\u5de5\u7a0b\u5e08:engineer engineers|\u6f14\u8fdb:additive forward-only|\u76d1\u63a7:monitor monitoring|\u76d1\u6d4b:monitor monitoring|\u544a\u8b66:alert alerting alarm|\u8b66\u62a5:alert alarm|\u6d4b\u8bd5:test tests unit|\u5355\u6d4b:unit|\u8054\u8c03:integration|\u5206\u652f:branch branches|\u5408\u5e76:merge merged|\u5408\u5165:merge merged|\u6743\u9650:permission permissions rbac|\u914d\u989d:quota limit|\u5907\u4efd:backup backups|\u8fc1\u79fb:migration migrate|\u7d22\u5f15:index indexing|\u961f\u5217:queue|\u9650\u6d41:rate limit throttle|\u8282\u6d41:throttle|\u5e76\u53d1:concurrency concurrent|\u4e8b\u52a1:transaction|\u8bc1\u4e66:certificate tls ssl|\u5ba1\u8ba1:audit|\u51bb\u7ed3:freeze readonly|\u7070\u5ea6:canary|\u91d1\u4e1d\u96c0:canary|\u6545\u969c:failover incident outage|\u5b95\u673a:outage downtime|\u590d\u76d8:postmortem|\u526f\u672c:replica replication|\u5907\u5e93:replica standby|\u4e3b\u5e93:primary master|\u5ef6\u8fdf:latency delay|\u65f6\u5ef6:latency delay|\u4ee4\u724c:token|\u52a0\u5bc6:encrypt encryption|\u5feb\u7167:snapshot|\u7f13\u51b2:buffer|\u73af\u5f62:ring|\u65e0\u9501:lock-free lockfree|\u4fee\u590d:fix hotfix|\u7248\u672c:version|\u5b9a\u65f6:schedule cron scheduler|\u901a\u77e5:notification|\u6d41\u6c34\u7ebf:pipeline ci|\u4ea7\u7269:artifact artifacts|\u5236\u54c1:artifact artifacts|\u5bb9\u5668:container docker|\u6307\u6807:metric metrics|\u94fe\u8def:trace tracing|\u4ee3\u7406:proxy|\u8def\u7531:router routing|\u6b7b\u4fe1:deadletter dlq|\u5206\u7247:shard sharding|\u5206\u5e93:shard sharding|\u5206\u8868:shard sharding|\u6c99\u7bb1:sandbox|\u5de5\u4f5c\u6d41:workflow|\u70ed\u4fee:hotfix|\u56de\u5f52:regression|\u53ea\u8bfb:readonly read-only|\u4e09\u5341\u5929:thirty 30 days|\u4e03\u5929:seven 7 days|\u5341\u56db\u5929:fourteen 14 days|\u4e5d\u5341\u5929:ninety 90 days|\u4e24\u540d:two|\u81ea\u52a8:automatic auto|\u957f\u671f:cold|\u4e3b\u5e72:main trunk|\u7f16\u53f7:pull request pr|\u9ed8\u8ba4:default|\u7981\u6b62:never forbid|\u5fc5\u987b:always require|\u6587\u6863:docs documentation readme|\u8d85\u989d:overflow|\u5bc6\u7801:password secret|\u914d\u7f6e:config configuration|\u73af\u5883:environment env|\u53d8\u66f4:change changes|\u751f\u4ea7:production prod|\u5207\u6d41:traffic canary|\u964d\u7ea7:fallback degrade downgrade|\u6301\u4e45:persist persistent|\u540c\u6b65:sync synchronization|\u7aef\u53e3:port ports|\u4e3b\u673a:host hostname|\u57df\u540d:domain|\u7f51\u5173:gateway|\u63a5\u53e3:api endpoint interface|\u534f\u8bae:protocol grpc http|\u7f16\u7801:encoding utf8|\u65f6\u533a:timezone utc|\u78c1\u76d8:disk|\u5185\u5b58:memory ram|\u7ebf\u7a0b:thread threads|\u8fdb\u7a0b:process|\u6b7b\u9501:deadlock|\u9000\u907f:backoff|\u7194\u65ad:circuit breaker|\u65ad\u8def\u5668:circuit breaker|\u5e42\u7b49:idempotent idempotency|\u6821\u9a8c:checksum verify validation|\u7b7e\u540d:signature sign signed|\u54c8\u5e0c:hash sha256|\u7f16\u8bd1:compile compiler|\u6784\u5efa:build bundler|\u6253\u5305:bundle package bundler|\u5b89\u88c5:install|\u955c\u50cf:image mirror registry|\u4ed3\u5e93:repo repository registry|\u62c9\u53d6:pull fetch|\u63a8\u9001:push|\u53d8\u57fa:rebase|\u51b2\u7a81:conflict|\u5de5\u5355:ticket issue|\u8986\u76d6\u7387:coverage|\u57fa\u51c6:benchmark|\u6027\u80fd:performance perf|\u541e\u5410:throughput|\u5bb9\u91cf:capacity|\u6269\u5bb9:scale scaling|\u8fde\u63a5\u6c60:pool connection|\u5206\u533a:partition|\u8f6e\u8f6c:rotate rotation|\u8f6e\u6362:rotate rotation|\u7559\u5b58:retention retain|\u6e05\u7406:cleanup purge prune|\u6062\u590d:restore recovery|\u6388\u6743:authorization auth oauth|\u8ba4\u8bc1:authentication auth|\u767d\u540d\u5355:allowlist whitelist|\u9ed1\u540d\u5355:denylist blacklist|\u8de8\u57df:cors|\u9884\u7b97:budget|\u5ba1\u6279:approval approve|\u5408\u89c4:compliance|\u9690\u79c1:privacy pii|\u8131\u654f:redact mask sanitize|\u63a9\u7801:mask redact|\u56de\u8c03:callback webhook|\u6279\u5904\u7406:batch|\u6d41\u5f0f:stream streaming|\u5f02\u6b65:async asynchronous|\u84dd\u7eff:blue-green|\u6eda\u52a8:rolling|\u80cc\u538b:backpressure|\u51b7\u542f\u52a8:cold start|\u9884\u70ed:warmup|\u5192\u70df:smoke|\u96c6\u6210:integration|\u538b\u6d4b:load benchmark|\u6df7\u6c8c:chaos|\u6839\u56e0:root cause|\u9884\u6848:runbook playbook|\u624b\u518c:runbook playbook|\u5b9e\u9a8c:experiment|\u9762\u677f:dashboard|\u91c7\u6837:sampling sample|\u5256\u6790:profiling profile|\u5806\u6808:stack trace|\u5d29\u6e83:crash|\u6cc4\u6f0f:leak|\u7ade\u6001:race|\u591a\u8def\u590d\u7528:multiplex|\u53cc\u5199:dual-write|\u4e0d\u53ef\u53d8:immutable|\u6307\u7eb9:fingerprint|\u6458\u8981:digest summary|\u79c1\u94a5:private|\u516c\u94a5:public|\u660e\u6587:plaintext|\u5bc6\u6587:ciphertext|\u591a\u6d3b:active-active|\u8de8\u533a:cross-region|\u5355\u70b9\u767b\u5f55:sso|\u591a\u56e0\u7d20:mfa 2fa|\u53cc\u5411\u8ba4\u8bc1:mtls mutual|\u6700\u5c0f\u6743\u9650:least privilege|\u96f6\u4fe1\u4efb:zero-trust|\u6301\u7eed\u96c6\u6210:ci|\u6301\u7eed\u90e8\u7f72:cd|\u8bed\u4e49\u5316:semver|\u5e9f\u5f03:deprecated deprecate|\u5206\u9875:pagination cursor|\u6e38\u6807:cursor|\u65ad\u70b9:checkpoint|\u540a\u9500:revoke revocation|\u96a7\u9053:tunnel|\u4fdd\u6d3b:keepalive|\u957f\u8fde\u63a5:keepalive|\u5c31\u7eea:readiness ready|\u5b58\u6d3b:liveness|\u517c\u5bb9:compatible compatibility|\u7aef\u5230\u7aef:e2e|\u61d2\u52a0\u8f7d:lazy|\u5171\u8bc6:consensus raft|\u79df\u7ea6:lease|\u4e92\u65a5:mutex|\u53bb\u91cd:dedup deduplicate|\u6ed1\u52a8\u7a97\u53e3:sliding window|\u8231\u58c1:bulkhead|\u7f16\u6392:orchestrate orchestration|\u72b6\u6001\u673a:state machine|\u6296\u52a8:jitter|\u5e26\u5bbd:bandwidth|\u4e22\u5305:packet loss|\u96ea\u5d29:avalanche|\u4f18\u96c5\u505c\u673a:graceful shutdown|\u4f18\u96c5\u5173\u95ed:graceful shutdown|\u7279\u6027\u5f00\u5173:feature flag|\u670d\u52a1\u53d1\u73b0:discovery|\u5f39\u6027:elastic autoscale|\u5916\u952e:foreign key|\u4e3b\u952e:primary key|\u8f6f\u5220\u9664:soft delete|\u56de\u586b:backfill|\u786c\u7f16\u7801:hardcode hardcoded|\u53ef\u590d\u73b0:reproducible deterministic|\u786e\u5b9a\u6027:deterministic|\u7834\u574f\u6027:breaking|\u7ef4\u62a4\u7a97\u53e3:maintenance window|\u6bcf\u65e5:daily|\u6bcf\u5468:weekly|\u6bcf\u6708:monthly|\u591c\u95f4:nightly overnight|\u9632\u6296:debounce|\u91cd\u5b9a\u5411:redirect|\u56fd\u9645\u5316:i18n localization|\u65e0\u969c\u788d:a11y accessibility|\u6362\u884c\u7b26:newline lf crlf|\u96f6\u505c\u673a:zero-downtime|\u56de\u6e90:origin|\u53ea\u8ffd\u52a0:append-only|\u5168\u6587\u68c0\u7d22:full-text fts|\u8d1f\u8f7d\u5747\u8861:load balancer|\u53cd\u5411\u4ee3\u7406:reverse proxy|\u5bf9\u8c61\u5b58\u50a8:object s3|\u9632\u706b\u5899:firewall|\u547d\u540d\u7a7a\u95f4:namespace|\u8bfb\u5199\u5206\u79bb:read-write'
    .split('|')
    .map((e) => [e.split(':')[0]!, e.split(':')[1]!.split(' '), cjkBi(e.split(':')[0]!)])
export const extractExactSymbols = (text: string) => uniq(text.match(SYM_RE) ?? [])
export function extractIndexFields(text: string, scope?: string | null) {
  const s = scope ? `${scope} ${text}` : text
  const lat = (s.match(/[A-Za-z0-9][A-Za-z0-9_.-]*/g) ?? []).flatMap((w) => {
    const low = w.toLowerCase()
    const st = stemWord(low)
    const ps = w.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[_\-.]+/)
    const subs = ps.length > 1 ? ps.filter((p) => p.length >= 2).map((p) => p.toLowerCase()) : []
    return [low, ...(st !== low ? [st] : []), ...subs]
  })
  const [latinText, cjkUni] = [lat.join(' '), (s.match(/[\u4e00-\u9fff]/g) ?? []).join(' ')]
  return {
    latinText,
    cjkBi: cjkBi(s).join(' '),
    cjkUni,
    symbols: extractExactSymbols(s).map(encSym).join(' ')
  }
}
export function scanMdFiles(folder: string): string[] {
  const out: string[] = []
  const root = join(folder, 'memory')
  const walk = (dir: string, rel: string, d: number) =>
    fs.readdirSync(dir, { withFileTypes: true }).forEach((e) => {
      const next = `${rel}/${e.name}`
      if (e.isDirectory() && e.name !== 'legacy-backup' && d < 2) {
        walk(join(dir, e.name), next, d + 1)
      } else if (
        e.isFile() &&
        e.name.endsWith('.md') &&
        e.name !== 'archive.md' &&
        e.name !== DREAM_TOPIC_NAME
      ) {
        out.push(next)
      }
    })
  if (fs.existsSync(root)) {
    walk(root, 'memory', 1)
  }
  return out.toSorted()
}
export type MdDoc = { docId: string; body: string; vals: (string | number | null)[] }
export function parseMdDocRows(rel: string, text: string, mt: number): MdDoc[] {
  const kind = rel.startsWith('memory/journal/') ? 'fact' : 'reference'
  return text.split(/\r?\n/).flatMap((raw, i): MdDoc[] => {
    const clean = raw
      .trim()
      .replace(/^[-*]\s+/, '')
      .trim()
    if (!clean || clean.startsWith('#')) {
      return []
    }
    const dm = /^(\d{4}-\d{2}-\d{2})\s+(.*)$/.exec(clean)
    const [docId, body] = [`${rel}:${i + 1}`, dm ? dm[2]!.trim() : clean]
    const vals: (string | number | null)[] = [docId, null, rel, kind, null, 'bot', 'active']
    vals.push(dm?.[1] ?? null, null, null, null, body, mt)
    return [{ docId, body, vals }]
  })
}
export function parseSearchQuery(query: string, useCjk: boolean) {
  const syms = extractExactSymbols(query)
  const f = extractIndexFields(query)
  const qLow = query.toLowerCase()
  const nums = uniq(query.match(/\b\d{3,4}\b/g) ?? [])
  const rawW = (query.match(/[A-Za-z0-9][A-Za-z0-9_.-]*/g) ?? []).map((w) => w.toLowerCase())
  const baseLat = uniq(rawW.filter((w) => w.length >= 2 && !STOP.has(w) && !nums.includes(w)))
  const latin = uniq(f.latinText.split(' ').filter((t) => t.length >= 2 && !STOP.has(t)))
  const latSet = new Set(latin)
  const ents = uniq((qLow.match(ENT_RE) ?? []).filter((e) => !e.startsWith('--')))
  const bi = useCjk ? uniq(cjkBi(query.replace(ZH_Q, ' '))) : []
  const uni = useCjk ? uniq(f.cjkUni.split(' ').filter(Boolean)) : []
  const cjkRuns = !useCjk ? uniq(query.match(/[\u4e00-\u9fff]{2,}/g) ?? []) : []
  const gZhHit = useCjk ? GLOSS.filter(([zh]) => query.includes(zh)) : []
  const gEnHit = useCjk
    ? GLOSS.filter(([, e]) => e.some((w) => latSet.has(w) || latSet.has(stemWord(w))))
    : []
  const gEn = uniq(gZhHit.flatMap(([, ens]) => ens))
  const gBi = uniq(gEnHit.flatMap(([, , b]) => b))
  return { syms, qLow, nums, baseLat, latin, ents, bi, uni, cjkRuns, gEn, gBi, gZhHit, gEnHit }
}
type ScoreDoc = Record<'scope' | 'createdAt', string | null> & {
  body: string
  authority: L.MemoryAuthority | null
}
export function scoreSearchDoc(
  eff: ScoreDoc,
  base: number,
  from: string | undefined,
  q: ReturnType<typeof parseSearchQuery>,
  matchedDoc?: ScoreDoc
): number | null {
  const bRaw = matchedDoc
    ? `${matchedDoc.scope ?? ''} ${matchedDoc.body} ${eff.scope ?? ''} ${eff.body}`
    : `${eff.scope ?? ''} ${eff.body}`
  const bLow = bRaw.toLowerCase()
  const hasEnt = (e: string) =>
    bLow.includes(e) || bLow.includes(e.replace(/-/g, '')) || bLow.includes(e.replace(/-/g, ' '))
  const mEnt = q.ents.filter(hasEnt).length
  const hasSym = q.syms.some((s) => bLow.includes(s.toLowerCase()))
  if (q.ents.length && !mEnt && !hasSym) {
    return null
  }
  const hasW = (t: string) => bLow.includes(t) || bLow.includes(stemWord(t))
  const mLat = q.baseLat.filter(hasW).length
  const mBi = q.bi.filter((bg) => bRaw.includes(bg)).length
  const mRun = q.cjkRuns.filter((r) => bRaw.includes(r)).length
  const glZ = /[a-z]{3,}/.test(bLow)
    ? q.gZhHit
        .map(([, e]) => e.find(hasW))
        .filter((w): w is string => Boolean(w))
        .map(stemWord)
    : []
  const glE = /[\u4e00-\u9fff]/.test(bRaw)
    ? q.gEnHit.filter(([z]) => bRaw.includes(z)).map(([z]) => z)
    : []
  const mGl = new Set([...glZ, ...glE]).size
  const latC = q.baseLat.length ? mLat / q.baseLat.length : 0
  const biC = q.bi.length ? mBi / q.bi.length : 0
  const w0 = q.baseLat[0] ?? ''
  const ok1 =
    q.baseLat.length === 1 && mLat === 1 && (/[_.\d-]/.test(w0) || mBi > 0 || mGl > 0 || mEnt > 0)
  const okLat =
    q.baseLat.length >= 2 ? mLat >= 2 && (latC >= 0.32 || (mEnt >= 1 && latC >= 0.2)) : ok1
  const okBi =
    q.bi.length >= 3 ? mBi >= 2 && biC >= 0.22 : q.bi.length > 0 && mBi >= 1 && biC >= 0.5
  const okRun = q.cjkRuns.length > 0 && mRun >= 1
  const okGl = mGl >= 2 && (!q.ents.length || mEnt > 0) && (q.baseLat.length <= 1 || mLat >= 1)
  const okXs = mEnt >= 1 && mLat >= q.baseLat.length && (mGl >= 2 || mBi >= 2)
  if (!hasSym && !okLat && !okBi && !okRun && !okGl && !okXs) {
    return null
  }
  const scB = eff.scope && q.qLow.includes(eff.scope.toLowerCase()) ? 0.22 : 0
  const auB = eff.authority ? (L.AUTHORITY_RANK[eff.authority] ?? 0) * 0.002 : 0
  let score = base + scB + auB + (from ? 0.035 : 0)
  if (q.syms.length) {
    const ds = new Set(extractExactSymbols(bRaw).map((s) => s.toLowerCase()))
    const ex = q.syms.filter((s) => ds.has(s.toLowerCase())).length
    score = ex ? score + 0.25 * ex : score * 0.2
  }
  const ts = eff.createdAt ? Date.parse(eff.createdAt) : Number.NaN
  const age = Number.isFinite(ts) ? Math.max(0, Math.min(1, (ts - 1_704_067_2e5) / 126_230_4e5)) : 0
  score -= age * 0.0005
  score += q.nums.length
    ? q.nums.filter((n) => bRaw.includes(n)).length * 0.1 || -0.05
    : /\((?:cohort|lot)-\d+\)|\u6279\u6b21-\d+/.test(eff.body)
      ? -0.025
      : 0
  const total = score + latC * 0.14 + biC * 0.24 + (biC < 0.15 ? mGl * 0.08 : 0) + (okXs ? 0.06 : 0)
  return Number(total.toFixed(6))
}
type DocF = { status: string; sourcePath: string; createdAt: string | null }
export const docEligible = (d: DocF, o: { tier?: string; since?: string }, h: boolean, s = false) =>
  d.status !== 'forgotten' &&
  (h || d.status !== 'archived') &&
  (h || s || d.status !== 'superseded') &&
  (!o.tier ||
    ((o.tier === 'ledger') === (d.sourcePath === 'memory/ledger.jsonl') &&
      (o.tier === 'journal') === d.sourcePath.startsWith('memory/journal/'))) &&
  !(o.since && d.createdAt && d.createdAt.slice(0, 10) < o.since)
