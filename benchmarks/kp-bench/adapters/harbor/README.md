# Harbor Integration Contract & Headless `knotportd` Feasibility

This document pins the upstream Harbor release and specifies the verified task layout, custom agent interface, benchmark availability, and headless `knotportd` Linux container contract for **Track A (Harbor-compatible external harness parity)** so the Knotport Harbor agent adapter (`knotport_agent.py`) can be implemented without ambiguity.

---

## 1. Pinned Upstream Harbor Release

| Field               | Verified Value                                                                                                                      |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Upstream repository | `https://github.com/harbor-framework/harbor` (migrated from `laude-institute/harbor`, which redirects to `harbor-framework/harbor`) |
| Pinned Git tag      | `v0.30.0` (annotated tag object `741e771de400391c7bcdff3c9dd03b54a7209e23`)                                                         |
| Pinned commit SHA   | `90994b2f24c3f680e5e51fa583fbdd9ba691a480`                                                                                          |
| PyPI package pin    | `harbor==0.30.0`                                                                                                                    |
| Python requirement  | `>=3.12` (`pyproject.toml` requires `pydantic>=2.14.0`, `atif[pydantic]>=2.0,<2.1`, `fastmcp>=4.1.6,<5`, `litellm>=1.92.0`)         |
| CLI entrypoint      | `harbor = "harbor.cli.main:app"`                                                                                                    |

---

## 2. Verified Harbor Task Directory Contract (`v0.30.0`)

Verified from `src/harbor/models/task/paths.py`, `src/harbor/models/task/config.py`, and `src/harbor/models/trial/paths.py`.

### 2.1 Single-Step Task Layout

```text
<task-dir>/
├── task.toml                  # Required task configuration (schema_version = "1.4")
├── instruction.md             # Required task prompt passed to agent.run(instruction, ...)
├── trajectory.json            # Optional ATIF prior context seeded before agent execution
├── environment/               # Optional when environment.docker_image is set in task.toml
│   ├── Dockerfile             # Or docker-compose.yaml / singularity-compose.yaml
│   └── ...
├── solution/                  # Copied to /solution inside container by OracleAgent only
│   ├── solve.sh               # Or solve.bat on Windows (.sh takes precedence over .bat)
│   └── ...
└── tests/                     # Copied to /tests inside container by Verifier after agent finishes
    ├── test.sh                # Or test.bat on Windows
    └── ...
```

### 2.2 Multi-Step Task Layout

When `task.toml` declares a non-empty `[[steps]]` array, each step lives under `steps/<step_name>/`:

```text
<task-dir>/steps/<step_name>/
├── instruction.md
├── trajectory.json            # Optional per-step ATIF prior context
├── workdir/                   # Optional staged files + optional workdir/setup.sh
├── solution/solve.{sh,bat}
└── tests/test.{sh,bat}
```

### 2.3 `task.toml` Schema (`schema_version = "1.4"`)

Top-level sections defined by `TaskConfig` (`src/harbor/models/task/config.py`):

- `schema_version = "1.4"` (legacy `version` key is auto-migrated to `schema_version`).
- `[task]` (`PackageInfo`, optional): `name` (`org/name`), `version`, `description`, `authors`, `keywords`.
- `[metadata]`: arbitrary key-value task metadata.
- `[environment]` (`EnvironmentConfig`):
  - `docker_image`, `os` (`"linux"` | `"windows"`, default `"linux"`), `workdir`, `build_timeout_sec` (default `600.0`).
  - `cpus`, `memory_mb`, `storage_mb`, `gpus`, `gpu_types`, `tpu` (`{ type, topology }`).
  - `network_mode` (`"public"` | `"allowlist"` | `"no-network"`, default `"public"`), `allowed_hosts` (replaces deprecated `allow_internet`).
  - `env` (`dict[str, str]`, supports `${VAR}` / `${VAR:-default}`), `skills_dir`, `mcp_servers` (`list[MCPServerConfig]`), `healthcheck`.
- `[agent]` (`AgentConfig`): `timeout_sec`, `user` (OS user/UID), optional phase `network_mode` / `allowed_hosts` override.
- `[verifier]` (`VerifierConfig`): `timeout_sec` (default `600.0`), `env`, `user`, `environment_mode` (`"shared"` | `"separate"`), optional `[verifier.environment]`, `[[verifier.collect]]` hooks, optional phase `network_mode` / `allowed_hosts`.
- `[solution]`: `env`.
- `artifacts`: `list[str | ArtifactConfig]` (`source`, optional `destination`, `exclude`, `service`).
- `multi_step_reward_strategy`: `"mean"` | `"final"` (multi-step tasks only; defaults to `"mean"`).

### 2.4 Container Mounts, Verifier Rewards & Trial Outputs

| Container Path (Linux) | Host Trial Path              | Purpose                                                                   |
| ---------------------- | ---------------------------- | ------------------------------------------------------------------------- |
| `/logs/agent`          | `<trial_dir>/agent/`         | Agent logs, raw stdout/stderr, native session logs, and ATIF trajectories |
| `/logs/user-agent`     | `<trial_dir>/user-agent/`    | Simulated-user agent logs (only mounted when `user_agent` is configured)  |
| `/logs/verifier`       | `<trial_dir>/verifier/`      | Verifier stdout/stderr and reward outputs                                 |
| `/logs/artifacts`      | `<trial_dir>/artifacts/`     | Convention artifact output directory plus `manifest.json`                 |
| `/tests`               | Copied from task `tests/`    | Copied only during verification after the agent exits                     |
| `/solution`            | Copied from task `solution/` | Copied only by `OracleAgent`                                              |

Verifier reward files (`EnvironmentPaths`):

- `/logs/verifier/reward.txt` — single float reward value, **or**
- `/logs/verifier/reward.json` — flat JSON object mapping metric names to numeric rewards.

Trial root files (`TrialPaths`): `config.json`, `lock.json`, `result.json`, `trial.log`, and `exception.txt` (on failure).

---

## 3. Verified Harbor Custom Agent Contract (`v0.30.0`)

Verified from `src/harbor/agents/base.py`, `src/harbor/agents/installed/base.py`, `src/harbor/agents/capabilities.py`, `src/harbor/agents/factory.py`, `src/harbor/environments/base.py`, `src/harbor/models/agent/context.py`, and `docs-mintlify/agents/custom-agents.mdx`.

### 3.1 Base Classes & Import Paths

Harbor provides two agent base classes:

1. **`BaseInstalledAgent`** (recommended by Harbor when the agent runs inside the task container):
   - Import path: `from harbor.agents.installed.base import BaseInstalledAgent, with_prompt_template`
   - Subclasses `BaseAgent` and implements `setup()` as: create `/installed-agent`, run `install()` (unless `--ak skip_install=true`), run `configure()`, and detect version via `get_version_command()` / `parse_version()`.
   - Provides helpers: `exec_as_root()`, `exec_as_agent()`, `ensure_system_dependencies()`, `is_requested_version_installed()`, `compile_cli_flags()`, `compile_env_vars()`, `_upload_config_text()`, `_upload_agent_owned_file()`, `ERROR_PATTERNS` classification (`NonZeroAgentExitCodeError` subclasses including `ApiRateLimitError`, `ApiOverloadedError`, `AgentAuthenticationError`, etc.).
2. **`BaseAgent`** (use when the agent loop lives outside the task container and drives the environment via `BaseEnvironment.exec()`):
   - Import path: `from harbor.agents.base import BaseAgent`

### 3.2 Exact Signatures

#### `BaseAgent` (`harbor.agents.base:BaseAgent`)

```python
class BaseAgent(ABC):
    capabilities: ClassVar[AgentCapabilities] = AgentCapabilities()
    MODEL_CONNECTION: ClassVar[ModelConnectionSpec | None] = None
    options_model: ClassVar[type[AgentOptions] | None] = None
    DEFAULT_SETUP_TIMEOUT_SEC: ClassVar[float] = 360.0

    def __init__(
        self,
        logs_dir: Path,
        model_name: str | None = None,
        logger: logging.Logger | None = None,
        mcp_servers: list[MCPServerConfig] | None = None,
        skills_dir: str | None = None,
        *,
        extra_env: dict[str, str] | None = None,
        base_url: str | None = None,
        model_api_key_name: str | None = None,
        model_api_format: ModelApiFormat | str | None = None,
        skip_model_parsing: bool = False,
        load_trajectory: str | Path | None = None,
        environment_logs_dir: PurePosixPath | None = None,
        **kwargs,
    ) -> None: ...

    @staticmethod
    @abstractmethod
    def name() -> str: ...

    @abstractmethod
    def version(self) -> str | None: ...

    @abstractmethod
    async def setup(self, environment: BaseEnvironment) -> None: ...

    @abstractmethod
    async def run(
        self,
        instruction: str,
        environment: BaseEnvironment,
        context: AgentContext,
    ) -> None: ...

    # Optional lifecycle / telemetry hooks:
    def populate_context_post_run(self, context: AgentContext) -> None: ...
    async def resume(self, instruction: str, environment: BaseEnvironment, context: AgentContext) -> None: ...
    async def load(self, instruction: str, environment: BaseEnvironment, context: AgentContext) -> None: ...
```

#### `BaseInstalledAgent` (`harbor.agents.installed.base:BaseInstalledAgent`)

```python
class BaseInstalledAgent(BaseAgent, ABC):
    options_model: ClassVar[type[InstalledAgentOptions] | None] = None
    CLI_FLAGS: ClassVar[list[CliFlag]] = []   # mutually exclusive with options_model
    ENV_VARS: ClassVar[list[EnvVar]] = []     # mutually exclusive with options_model

    def __init__(
        self,
        logs_dir: Path,
        prompt_template_path: Path | str | None = None,
        version: str | None = None,
        extra_env: dict[str, str] | None = None,
        *,
        config: Path | str | dict[str, Any] | None = None,
        skip_install: bool = False,
        **kwargs,
    ) -> None: ...

    @staticmethod
    @abstractmethod
    def name() -> str: ...

    # BaseInstalledAgent implements version() -> self._version and setup() -> install() + configure().
    @abstractmethod
    async def install(self, environment: BaseEnvironment) -> None: ...

    async def configure(self, environment: BaseEnvironment) -> None: ...

    @abstractmethod
    async def run(
        self,
        instruction: str,
        environment: BaseEnvironment,
        context: AgentContext,
    ) -> None: ...

    def get_version_command(self) -> str | None: ...
    def parse_version(self, stdout: str) -> str: ...
    def populate_context_post_run(self, context: AgentContext) -> None: ...
```

> **Note on deprecated capability flags:** Legacy booleans (`SUPPORTS_ATIF`, `SUPPORTS_RESUME`, etc.) emit `DeprecationWarning` in `v0.30.0`. Declare `capabilities = AgentCapabilities(atif=..., base_url=..., mcp_servers=..., skills=...)` instead.

### 3.3 `BaseEnvironment` Key Methods (`harbor.environments.base:BaseEnvironment`)

- `await environment.exec(command: str, cwd: str | None = None, env: dict[str, str] | None = None, timeout_sec: int | None = None, user: str | int | None = None) -> ExecResult` where `ExecResult(stdout: str | None, stderr: str | None, return_code: int)`.
- `await environment.upload_file(source_path: Path | str, target_path: str)`
- `await environment.upload_dir(source_dir: Path | str, target_dir: str)`
- `await environment.download_file(source_path: str, target_path: Path | str)`
- `await environment.download_dir(source_dir: str, target_dir: Path | str)`

### 3.4 Return & Artifact Contract (`AgentContext` and ATIF)

`run()` returns `None` and populates `context: AgentContext` (`harbor.models.agent.context:AgentContext`) directly during execution, or backfills it after log sync in `populate_context_post_run(context)` (called by `Trial._populate_agent_context()` only when `context.is_empty()` is `True`):

```python
class AgentContext(BaseModel):
    n_input_tokens: int | None = None      # Includes cached tokens
    n_cache_tokens: int | None = None
    n_output_tokens: int | None = None
    cost_usd: float | None = None
    model_usage: dict[str, ModelUsage] | None = None
    rollout_details: list[RolloutDetail] | None = None
    metadata: dict[str, Any] | None = None
```

Trajectory artifact paths under `<trial_dir>/agent/` (synced from `/logs/agent/` inside the container):

- ATIF v1: `agent/trajectory.json` (when `capabilities = AgentCapabilities(atif=True)`)
- ATIF v2: `agent/trajectory.atif.jsonl` (events: `agent/trajectory.atif-e.jsonl`)
- **ATIF v2 transition window (verified in `docs-mintlify/agents/atif.mdx`):** From Dec 18, 2026 to Mar 31, 2027, agents without a registered ATIF v2 adapter write v1 by default. Starting Apr 1, 2027, Harbor defaults to v2 and requires `--atif-version 1` for agents that only emit v1 unless a v2 adapter plugin is installed.

### 3.5 CLI Invocation for Custom Agents

In `v0.30.0`, `--agent-import-path` is deprecated/hidden and unified under `--agent` (`-a`):

```bash
PYTHONPATH=benchmarks/kp-bench/adapters/harbor harbor run \
  -d terminal-bench@2.0 \
  --agent knotport_agent:KnotportHarborAgent \
  -m claude-opus-5-5 \
  --ak backend_agent=claude \
  --ak harness_profile=frontier-native \
  --ak effort=high \
  --ak knotport_bundle_url=https://github.com/shuyhere/knotport/releases/download/v0.1.6/knotportd-linux-x64.tar.gz \
  --ae ANTHROPIC_API_KEY=...
```

In the Knotport Harbor agent adapter (`knotport_agent.py`), `KnotportHarborAgent` subclasses `BaseInstalledAgent` to run headless `knotportd` + Knotport CLI inside the task container. On stock registry task images (which lack Node and the `claude` CLI), `install()` installs Node 24 (`DEFAULT_NODE_VERSION`), installs `@anthropic-ai/claude-code` when `claude` is absent, and unpacks `knotport_bundle_url` (pass `--ak skip_install=true` only with pre-baked images built from `Dockerfile.knotport-harbor`). `configure()` handles per-trial profile directory setup and `populate_context_post_run()` records per-dispatch token usage. `KnotportAgent` is retained as a backwards-compatible alias for `KnotportHarborAgent`.

---

## 4. Upstream Benchmark Availability Matrix at Harbor `v0.30.0`

Verified directly against `registry.json` (80 dataset entries across 75 distinct dataset names), `adapters/` (88 adapter directories), and `adapters/parity_summary.csv` at commit `90994b2f24c3f680e5e51fa583fbdd9ba691a480`.

| Target Benchmark            | Status in Harbor `v0.30.0`                    | Verified Registry / Adapter Location                                                                                                                     | Task Count & Parity Notes                                                                                                                                                                                                                                                                                                                               |
| --------------------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Terminal-Bench 2**        | **Available (Registry)**                      | `registry.json`: `terminal-bench@2.0` (`laude-institute/terminal-bench-2.git`, commit `69671fbaac6d67a7ef0dfec016cc38a64ef7a77c`)                        | 89 tasks. Also available: `terminal-bench-sample@2.0` (10 tasks) and `terminal-bench-pro@1.0` (200 tasks).                                                                                                                                                                                                                                              |
| **SWE-bench Pro**           | **Available (Registry + Adapter)**            | `registry.json`: `swebenchpro@1.0` (`laude-institute/harbor-datasets.git`, commit `c8e8f3fac7097accaacf261d74c3d6f441de45b1`) and `adapters/swebenchpro` | 731 multi-language tasks (Python, JS/TS, Go). Parity verified against upstream (PRs #249, #1071).                                                                                                                                                                                                                                                       |
| **OSWorld**                 | **Available (Adapter only)**                  | `adapters/osworld` (Merged PR #1836; **not** in `registry.json` at `v0.30.0`)                                                                            | 361 Ubuntu OSWorld-Verified tasks (excludes 8 Google Drive tasks; 369 with `--include-google-drive`). Requires generating tasks locally with `adapters/osworld` and running Docker + QEMU/KVM (`happysixd/osworld-docker` + `xlangai/ubuntu_osworld` qcow2).                                                                                            |
| **τ²-Bench (`tau2-bench`)** | **Superseded by `tau3-bench` (Adapter only)** | **No** standalone `tau2-bench` adapter or registry entry. Ships `adapters/tau3-bench` (Merged PR #1423; **not** in `registry.json` at `v0.30.0`)         | Built directly on `sierra-research/tau2-bench` (`tau3-bench v1.0.0` release). Keeps all updated τ²-Bench domains (`airline`=50, `retail`=114, `telecom`=114) plus `banking_knowledge`=97 (375 tasks total). Evaluates via a `tau3-runtime` MCP sidecar using official tau2 evaluator logic. Text half-duplex mode only (voice full-duplex unsupported). |
| **LongMemEval**             | **NOT Available**                             | Absent from `adapters/`, `registry.json`, and `adapters/parity_summary.csv` at `v0.30.0`                                                                 | Must be run either via a custom Harbor adapter (in our repo) or via a non-Harbor harness. Note: Harbor `v0.30.0` ships `adapters/locomo` (PR #1635) as a separate conversational memory benchmark, not LongMemEval.                                                                                                                                     |

---

## 5. Headless `knotportd` Linux Container Feasibility

Verified by inspecting `src/main/knotportd/*`, `src/main/native-backend/resource-telemetry*.ts`, `src/main/memory/{telemetry-memory,host-memory}.ts`, `src/shared/node-runtime/node-runtime-pin.ts`, and `config/docker/*`.

### 5.1 Entrypoint & CLI Contract (No `serve --headless` Subcommand on `knotportd`)

Knotport exposes **two** headless serving paths with different CLI signatures:

1. **Standalone Electron-free daemon (`knotportd`) — recommended for Linux containers:**
   - Entrypoint source: `src/main/knotportd/main.ts` -> `src/main/knotportd/serve-startup/knotportd-command-arguments.ts`.
   - `knotportd` is **already headless** and rejects unknown positional arguments or flags (passing `serve` or `--headless` fails with `Unknown argument`).
   - Exact headless launch command:
     ```bash
     node knotportd-server.js --port 0 --bind 127.0.0.1 --no-pairing --json
     ```
     (Drop `--no-pairing` and optionally add `--pairing-address 127.0.0.1` when pairing a CLI client via `--pairing-code`.)
   - Exact environment variables:
     - `KNOTPORT_USER_DATA`: isolated writable profile/state directory (supersedes `XDG_DATA_HOME/Knotport` and `~/.knotport`).
     - `DISPLAY`, `WAYLAND_DISPLAY`, `XAUTHORITY`: **unset** — `knotportd` has zero Electron, X11, Xvfb, GTK, or FUSE dependencies (`build-knotportd.mjs` fails the build if any module in the server, CLI, or 28 worker bundles imports `electron` or `node:sqlite`).
   - Runtime requirement (`src/main/knotportd/runtime-launch/knotportd-bundled-runtime.ts`):
     - Requires **Node.js >= 24** (`assertKnotportdServerRuntime()`).
     - Packaged slots (directories containing `.runtime-node`, `.server-target`, and `.version`) enforce the exact pinned Node executable (`v24.22.3`, `NODE_RUNTIME_PIN.version` in `src/shared/node-runtime/node-runtime-pin.ts`) and verify the full artifact manifest (including `out/mobile-web/manifest.json`).
     - Unpackaged slots (omitting `.runtime-node`, `.server-target`, `.version`) run on any Node >= 24 binary without requiring `out/mobile-web/manifest.json`.
     - Alternative zero-Node path: `pnpm run build:knotportd:bun --target linux-x64-glibc` (or `linux-arm64-glibc` / `-musl`) compiles a standalone Bun executable backed by Rust `knotport-terminal-host`.
   - Readiness protocol: stdout is reserved exclusively for readiness JSON (`reserveServeStdoutForReadiness()`); incidental diagnostics go to stderr. Ready line has `type: "knotport_server_ready"`, `schemaVersion: 1`, `runtimeId`, `boundEndpoint`, `advertisedEndpoint`, and `health` (including `terminalDaemon.state === "live"` and `terminalDaemon.selfTest.ok === true` with `coverage: "pty-spawn"`).
   - Smoke-load guard: `node knotportd-server.js --knotportd-smoke-load-check` imports `core-runtime-activation` and exits `0` without binding ports or taking profile locks.
   - Clean shutdown: `SIGTERM` or `SIGINT` triggers orderly daemon shutdown and exit code `0`.

2. **Desktop AppImage/Electron headless path (used in `config/docker/headless-serve-shutdown/` and `config/docker/headless-pairing/`):**
   - Uses `env -u DISPLAY AppRun --no-sandbox serve --port 0 --pairing-address 127.0.0.1 --json` with `KNOTPORT_USER_DATA_PATH`.
   - Requires Electron shared libraries (`libgtk-3-0`, `libnss3`, `libgbm1`, `libasound2t64`, etc.) and is **not** needed when running `knotportd` directly.

### 5.2 `ResourceTelemetryClient` Behavior in Linux Containers (`fallback` Mode)

Verified from `src/main/native-backend/resource-telemetry-socket.ts`, `src/main/native-backend/resource-telemetry.ts`, `src/main/memory/telemetry-memory.ts`, and `src/main/memory/host-memory.ts`:

1. `openResourceSocket(profile, signal)` begins with:
   ```ts
   if (process.platform !== 'darwin') {
     return null
   }
   ```
   On Linux (`process.platform === 'linux'`), it immediately returns `null` without opening any Unix domain socket or attempting to spawn the native Rust resource daemon.
2. In `ResourceTelemetryClient.run()`, receiving `null` from `this.open(...)` immediately invokes `fallback(this.workspace)` and publishes a snapshot with:
   - `source: 'fallback'`
   - `stale: !volume` (`false` whenever `fs.statfs(workspace)` succeeds)
   - `host.cpuBusyPct: null`, `host.foregroundHeadroomPct: null`, `host.swapUsedMiB: null`, `host.memoryPressure: 'unknown'`
   - `host.diskFreeGiB` and `host.diskTotalGiB` populated from `fs.statfs(workspace)`
   - `host.ramUsedMiB` and `host.ramTotalMiB` populated via `telemetryMemory()` -> `collectHostMemory()`, which on Linux reads `/proc/meminfo` (`MemAvailable`) and `os.totalmem()` (falling back to `os.freemem()` if `/proc/meminfo` is absent)
   - `power`: `{ source: 'unknown', chargePct: null, remainingMinutes: null, lowPowerMode: null, thermal: 'unknown', policyMode: 'unknown' }`
3. RPC note (`src/main/runtime/rpc/methods/orchestration/resource-telemetry-methods.ts`): `orchestration.resourceTelemetrySnapshot` and `orchestration.resourceTelemetrySubscribe` gate on `ctx.caller?.kind === 'desktop'`, while internal orchestration components (such as `worker-agent-slots-runtime.ts`) instantiate `ResourceTelemetryClient` directly and consume the `fallback` snapshot cleanly on Linux.

### 5.3 Build Caveat Observed on Current `main`

- `pnpm run build:knotportd` builds `node-pty` prebuilds and bundles `knotportd` + its 28 child workers via `esbuild`, and also stages `out/mobile-web` (`stageKnotportdMobileWebBundle`).
- On the current `main` baseline, `pnpm run build:mobile-web` requires `mobile/` dependencies (`pnpm -C mobile install --frozen-lockfile`) and currently fails its own Zod locale-table bundle guard (`zod@4.6.7`).
- Because headless Harbor containers do not serve the mobile web UI, bundling `knotportd-server.js` + `KNOTPORTD_CHILD_ENTRY_POINTS` directly with `config/scripts/knotportd-distribution/server-bundle/knotportd-entry-build.mjs` (or running `check-headless-boot.mjs --unpackaged`) bypasses `out/mobile-web` cleanly while keeping zero Electron imports and full PTY daemon self-tests.

### 5.4 Minimal Linux Container `Dockerfile` Recipe

Modeled on `config/docker/daemon-scope-lifetime/Dockerfile` and `config/docker/headless-serve-shutdown/Dockerfile`, stripped of Electron/X11/Xvfb/GTK dependencies:

```dockerfile
# syntax=docker/dockerfile:1
FROM node:24.22.3-bookworm-slim AS node-runtime
FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive
ENV KNOTPORT_USER_DATA=/var/lib/knotport

RUN apt-get -o Acquire::Retries=5 -o Acquire::http::Timeout=30 update \
  && apt-get -o Acquire::Retries=5 -o Acquire::http::Timeout=30 install -y --no-install-recommends \
    bash \
    ca-certificates \
    git \
    procps \
    util-linux \
  && rm -rf /var/lib/apt/lists/* \
  && useradd --uid 1100 --create-home --shell /bin/bash knotport \
  && mkdir -p /opt/knotportd /var/lib/knotport \
  && chown -R knotport:knotport /opt/knotportd /var/lib/knotport

COPY --from=node-runtime /usr/local/bin/node /usr/local/bin/node
# Copy the Linux-targeted knotportd bundle (built for linux-x64-glibc or linux-arm64-glibc,
# including knotportd-server.js, sibling worker *.js files, node_modules/node-pty, and
# node_modules/@parcel/watcher). Omit .runtime-node/.server-target/.version for unpackaged mode,
# or place the matching pinned Node binary at /opt/runtimes/node-<sha256>/bin/node for packaged mode.
COPY --chown=knotport:knotport out/knotportd/ /opt/knotportd/

USER knotport
WORKDIR /home/knotport

# Ensure no X11/Wayland display variables are set.
CMD ["env", "-u", "DISPLAY", "-u", "WAYLAND_DISPLAY", "-u", "XAUTHORITY", \
     "/usr/local/bin/node", "/opt/knotportd/knotportd-server.js", \
     "--port", "0", "--bind", "127.0.0.1", "--no-pairing", "--json"]
```

### 5.5 Verification Script & Live vs. Static Verification Record

Run the lightweight headless boot verification script locally or inside a container:

```bash
node benchmarks/kp-bench/adapters/harbor/check-headless-boot.mjs --unpackaged
```

#### Verified Live (on host, macOS arm64; Docker daemon was not running on this host)

- **Headless `knotportd` boot (`check-headless-boot.mjs --unpackaged`)**:
  - `DISPLAY`, `WAYLAND_DISPLAY`, `XAUTHORITY` unset (`displayUnset: true`); isolated temp `KNOTPORT_USER_DATA`.
  - `--knotportd-smoke-load-check` exited `0` on pinned Node `24.22.3` (`nodeAbi: "137"`).
  - Emitted `knotport_server_ready` (`schemaVersion: 1`) bound to `ws://127.0.0.1:<ephemeral-port>` with `terminalDaemon.state: "live"`, `terminalDaemon.selfTest: { ok: true, coverage: "pty-spawn", verdict: "healthy" }`, and `profileStateAuthority.backend: "sqlite"`.
  - Clean `SIGTERM` shutdown with exit code `0` (`signal: null`).
- **`ResourceTelemetryClient` fallback unit tests (`pnpm vitest run src/main/native-backend/resource-telemetry.test.ts`)**:
  - 5/5 passed, including `'returns an explicit fallback with real RAM and disk when the binary is absent'` confirming `source: 'fallback'`, `stale: false`, `power.policyMode: 'unknown'`, `host.cpuBusyPct: null`, `host.memoryPressure: 'unknown'`, and positive `ramTotalMiB` / `diskTotalGiB`.
- **Harbor boot checker unit tests (`pnpm vitest run tests/tools/harbor-headless-boot.test.mjs`)**:
  - 4/4 passed.

#### Verified Statically (no local Linux Docker daemon available during this spike)

- Linux `openResourceSocket()` early `return null` branch (`src/main/native-backend/resource-telemetry-socket.ts`) and `/proc/meminfo` `MemAvailable` reader (`src/main/memory/host-memory.ts`).
- Container `Dockerfile` package list and non-root execution pattern cross-checked against `config/docker/daemon-scope-lifetime/Dockerfile` and `config/docker/headless-serve-shutdown/Dockerfile`.
- Live Linux container execution of the `Dockerfile` above has not been run yet; it still needs a Linux/Docker CI runner.

---

## 6. Track A Harbor Adapter (`knotport_agent.py`) & Manifest Usage

The Track A adapter lives alongside this contract:

- **Harbor `BaseInstalledAgent` adapter:** `benchmarks/kp-bench/adapters/harbor/knotport_agent.py` (`KnotportHarborAgent`)
- **Reproducible Linux container recipe:** `benchmarks/kp-bench/adapters/harbor/Dockerfile.knotport-harbor`
- **Python unit tests:** `benchmarks/kp-bench/adapters/harbor/test_knotport_agent.py`
- **Track A upstream dataset manifests:** `benchmarks/kp-bench/tasks/A/` (`terminal-bench-2.yaml`, `swe-bench-pro.yaml`, `osworld-verified.yaml`, `tau3-bench.yaml`)

### 6.1 Building the Headless Knotport Harbor Image

Build the reproducible Debian Bookworm image from the repository root after staging Linux-targeted `out/knotportd/` and `out/cli/`:

```bash
docker build \
  -f benchmarks/kp-bench/adapters/harbor/Dockerfile.knotport-harbor \
  --build-arg NODE_VERSION=24.22.3 \
  --build-arg HARBOR_VERSION=0.30.0 \
  --build-arg KNOTPORT_REF="$(git rev-parse --short HEAD)" \
  -t knotport-harbor:v0.30.0 \
  .
```

### 6.2 Running Track A Parity Trials with `harbor run`

#### `frontier-native` profile (Claude backend on Terminal-Bench 2.0)

```bash
PYTHONPATH=benchmarks/kp-bench/adapters/harbor harbor run \
  -d terminal-bench@2.0 \
  --agent knotport_agent:KnotportHarborAgent \
  -m claude-opus-5-5 \
  --ak backend_agent=claude \
  --ak harness_profile=frontier-native \
  --ak effort=high \
  --ak knotport_ref=v0.1.6 \
  --ak knotport_bundle_url=https://github.com/shuyhere/knotport/releases/download/v0.1.6/knotportd-linux-x64.tar.gz \
  --ae ANTHROPIC_API_KEY="$ANTHROPIC_API_KEY"
```

#### `guided` profile (Codex backend on SWE-bench Pro)

```bash
PYTHONPATH=benchmarks/kp-bench/adapters/harbor harbor run \
  -d swebenchpro@1.0 \
  --agent knotport_agent:KnotportHarborAgent \
  -m gpt-6 \
  --ak backend_agent=codex \
  --ak harness_profile=guided \
  --ak effort=medium \
  --ak knotport_ref=v0.1.6 \
  --ak knotport_bundle_url=https://github.com/shuyhere/knotport/releases/download/v0.1.6/knotportd-linux-x64.tar.gz \
  --ae OPENAI_API_KEY="$OPENAI_API_KEY"
```

#### Local adapter-generated datasets (`adapters/osworld` and `adapters/tau3-bench`)

Generate tasks locally using Harbor `v0.30.0`'s upstream adapters (`adapters/osworld` or `adapters/tau3-bench`), then pass the generated task directory with `-p <generated-tasks-dir>`:

```bash
PYTHONPATH=benchmarks/kp-bench/adapters/harbor harbor run \
  -p ./generated/tau3-bench \
  --agent knotport_agent:KnotportHarborAgent \
  -m claude-sonnet-5-5 \
  --ak backend_agent=claude \
  --ak harness_profile=frontier-native \
  --ak knotport_bundle_url=https://github.com/shuyhere/knotport/releases/download/v0.1.6/knotportd-linux-x64.tar.gz \
  --ae ANTHROPIC_API_KEY="$ANTHROPIC_API_KEY"
```

### 6.3 Offline Verification

Run the Python adapter unit tests and KP-Bench Track A manifest validation locally without installing Harbor:

```bash
python3 -m unittest -v benchmarks/kp-bench/adapters/harbor/test_knotport_agent.py
node benchmarks/kp-bench/runner/run.mjs validate
```
