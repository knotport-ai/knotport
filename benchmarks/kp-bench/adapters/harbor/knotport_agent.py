"""Harbor v0.30.0 BaseInstalledAgent adapter for Knotport headless orchestration.

Runs Knotport's standalone Electron-free daemon (`knotportd`) and CLI inside a
Harbor task container so Knotport harness profiles (`frontier-native` and
`guided`) can be benchmarked apples-to-apples against external CLIs on Track A
upstream datasets.

When the `harbor` Python package is not installed locally (for example, during
offline CI unit tests), lightweight typed fallbacks mirroring the Harbor v0.30.0
`BaseInstalledAgent`, `BaseEnvironment`, `AgentContext`, and `AgentCapabilities`
contracts are used so this module remains importable and testable without
network or PyPI installation.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
import json
import logging
from pathlib import Path, PurePosixPath
import shlex
import time
from typing import Any, ClassVar

HARBOR_PINNED_VERSION = "0.30.0"
HARBOR_PINNED_TAG = "v0.30.0"
HARBOR_PINNED_COMMIT = "90994b2f24c3f680e5e51fa583fbdd9ba691a480"

DEFAULT_NODE_VERSION = "24.22.3"
DEFAULT_KNOTPORT_REF = "v0.1.6"
DEFAULT_BACKEND_AGENT = "claude"
DEFAULT_HARNESS_PROFILE = "frontier-native"
VALID_HARNESS_PROFILES: tuple[str, ...] = ("frontier-native", "guided")

DEFAULT_KNOTPORT_DIR = "/opt/knotportd"
DEFAULT_KNOTPORT_CLI = "/usr/local/bin/knotport"
DEFAULT_NODE_BIN = "/usr/local/bin/node"
DEFAULT_USER_DATA_DIR = "/var/lib/knotport"
DEFAULT_CONTAINER_LOGS_DIR = "/logs/agent"

DEFAULT_STARTUP_TIMEOUT_SEC = 30.0
DEFAULT_SHUTDOWN_TIMEOUT_SEC = 10.0
DEFAULT_WORKER_TIMEOUT_SEC = 1800.0
DEFAULT_POLL_INTERVAL_SEC = 2.0

DISPLAY_ENV_KEYS: tuple[str, ...] = ("DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY")
PACKAGED_SLOT_MARKERS: tuple[str, ...] = (".runtime-node", ".server-target", ".version")

TERMINAL_WORKER_STATES: frozenset[str] = frozenset(
    {
        "succeeded",
        "failed",
        "stopped",
        "abandoned",
        "completed",
        "cancelled",
        "canceled",
        "timed_out",
    }
)

try:
    from harbor.agents.capabilities import AgentCapabilities
    from harbor.agents.installed.base import BaseInstalledAgent
    from harbor.environments.base import BaseEnvironment, ExecResult
    from harbor.models.agent.context import AgentContext

    HARBOR_INSTALLED = True
except ImportError:  # pragma: no cover - exercised in offline environments
    HARBOR_INSTALLED = False

    @dataclass
    class ExecResult:  # type: ignore[no-redef]
        """Minimal Harbor v0.30.0 ExecResult fallback for offline testing."""

        stdout: str | None = ""
        stderr: str | None = ""
        return_code: int = 0

    @dataclass
    class AgentCapabilities:  # type: ignore[no-redef]
        """Minimal Harbor v0.30.0 AgentCapabilities fallback."""

        atif: bool = False
        base_url: bool = False
        mcp_servers: bool = False
        skills: bool = False
        resume: bool = False

    @dataclass
    class AgentContext:  # type: ignore[no-redef]
        """Minimal Harbor v0.30.0 AgentContext fallback."""

        n_input_tokens: int | None = None
        n_cache_tokens: int | None = None
        n_output_tokens: int | None = None
        cost_usd: float | None = None
        model_usage: dict[str, Any] | None = None
        rollout_details: list[Any] | None = None
        metadata: dict[str, Any] | None = None

        def is_empty(self) -> bool:
            return all(
                value is None
                for value in (
                    self.n_input_tokens,
                    self.n_cache_tokens,
                    self.n_output_tokens,
                    self.cost_usd,
                    self.model_usage,
                    self.rollout_details,
                    self.metadata,
                )
            )

    class BaseEnvironment:  # type: ignore[no-redef]
        """Minimal Harbor v0.30.0 BaseEnvironment fallback protocol."""

        @staticmethod
        def type() -> str:
            raise NotImplementedError

        def _validate_definition(self) -> None:
            raise NotImplementedError

        async def start(self, force_build: bool) -> None:
            raise NotImplementedError

        async def stop(self, delete: bool) -> None:
            raise NotImplementedError

        async def exec(
            self,
            command: str,
            cwd: str | None = None,
            env: dict[str, str] | None = None,
            timeout_sec: int | None = None,
            user: str | int | None = None,
        ) -> ExecResult:
            raise NotImplementedError

        async def upload_file(self, source_path: Path | str, target_path: str) -> None:
            raise NotImplementedError

        async def upload_dir(self, source_dir: Path | str, target_dir: str) -> None:
            raise NotImplementedError

        async def download_file(self, source_path: str, target_path: Path | str) -> None:
            raise NotImplementedError

        async def download_dir(self, source_dir: str, target_dir: Path | str) -> None:
            raise NotImplementedError

    class BaseInstalledAgent:  # type: ignore[no-redef]
        """Minimal Harbor v0.30.0 BaseInstalledAgent fallback for offline testing."""

        capabilities: ClassVar[AgentCapabilities] = AgentCapabilities()
        DEFAULT_SETUP_TIMEOUT_SEC: ClassVar[float] = 360.0

        def __init__(
            self,
            logs_dir: Path,
            prompt_template_path: Path | str | None = None,
            version: str | None = None,
            extra_env: dict[str, str] | None = None,
            *,
            model_name: str | None = None,
            logger: logging.Logger | None = None,
            mcp_servers: list[Any] | None = None,
            skills_dir: str | None = None,
            config: Path | str | dict[str, Any] | None = None,
            skip_install: bool = False,
            environment_logs_dir: PurePosixPath | None = None,
            **kwargs: Any,
        ) -> None:
            self.logs_dir = Path(logs_dir)
            self.prompt_template_path = prompt_template_path
            self._version = version
            self.extra_env = dict(extra_env or {})
            self.model_name = model_name
            self.logger = logger or logging.getLogger(self.__class__.__name__)
            self.mcp_servers = mcp_servers
            self.skills_dir = skills_dir
            self.config = config
            self.skip_install = skip_install
            self.environment_logs_dir = environment_logs_dir or PurePosixPath(
                DEFAULT_CONTAINER_LOGS_DIR
            )
            self._extra_kwargs = dict(kwargs)

        def version(self) -> str | None:
            return self._version

        def get_version_command(self) -> str | None:
            return None

        def parse_version(self, stdout: str) -> str:
            return stdout.strip()

        async def exec_as_root(
            self,
            environment: BaseEnvironment,
            command: str,
            cwd: str | None = None,
            env: dict[str, str] | None = None,
            timeout_sec: int | None = None,
        ) -> ExecResult:
            return await environment.exec(
                command=command,
                cwd=cwd,
                env=env,
                timeout_sec=timeout_sec,
                user="root",
            )

        async def exec_as_agent(
            self,
            environment: BaseEnvironment,
            command: str,
            cwd: str | None = None,
            env: dict[str, str] | None = None,
            timeout_sec: int | None = None,
        ) -> ExecResult:
            return await environment.exec(
                command=command,
                cwd=cwd,
                env=env,
                timeout_sec=timeout_sec,
            )

        async def setup(self, environment: BaseEnvironment) -> None:
            await self.exec_as_root(environment, "mkdir -p /installed-agent")
            if not self.skip_install:
                await self.install(environment)
            await self.configure(environment)
            version_cmd = self.get_version_command()
            if version_cmd:
                res = await self.exec_as_agent(environment, version_cmd)
                if res.return_code == 0 and res.stdout:
                    self._version = self.parse_version(res.stdout)

        async def install(self, environment: BaseEnvironment) -> None:
            raise NotImplementedError

        async def configure(self, environment: BaseEnvironment) -> None:
            return None

        async def run(
            self,
            instruction: str,
            environment: BaseEnvironment,
            context: AgentContext,
        ) -> None:
            raise NotImplementedError

        def populate_context_post_run(self, context: AgentContext) -> None:
            return None


@dataclass(frozen=True)
class ParsedDispatchUsage:
    """Normalized per-dispatch token usage extracted from worker-show JSON."""

    input_tokens: int | None
    output_tokens: int | None
    cached_tokens: int | None
    cache_write_tokens: int | None
    unreported_fields: tuple[str, ...]
    cache_reported: bool
    cache_hit_rate: float | None
    reports: int = 0
    sources: tuple[str, ...] = ()
    updated_at: str | None = None

    @property
    def harbor_input_tokens(self) -> int | None:
        """Harbor AgentContext.n_input_tokens includes cached input tokens."""
        if self.input_tokens is None:
            return None
        return self.input_tokens + (self.cached_tokens or 0)

    def to_metadata_dict(self) -> dict[str, Any]:
        return {
            "input": self.input_tokens,
            "output": self.output_tokens,
            "cached": self.cached_tokens,
            "cache_write": self.cache_write_tokens,
            "unreported_fields": list(self.unreported_fields),
            "cache_reported": self.cache_reported,
            "cache_hit_rate": self.cache_hit_rate,
            "reports": self.reports,
            "sources": list(self.sources),
            "updated_at": self.updated_at,
        }


_UNREPORTED_FIELD_ALIASES: dict[str, str] = {
    "input": "input",
    "input_tokens": "input",
    "output": "output",
    "output_tokens": "output",
    "cached": "cached",
    "cached_input": "cached",
    "cached_input_tokens": "cached",
    "cache_write": "cache_write",
    "cache_write_input_tokens": "cache_write",
}


def _to_non_negative_int(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        if value != value or value == float("inf") or value == float("-inf") or value < 0:
            return None
        return int(round(value))
    return None


def _extract_usage_dict(payload: Any) -> dict[str, Any] | None:
    if not isinstance(payload, dict):
        return None
    if isinstance(payload.get("result"), dict):
        result_usage = payload["result"].get("usage")
        if isinstance(result_usage, dict):
            return result_usage
        if "usage" in payload["result"] and result_usage is None:
            return None
    if "usage" in payload:
        usage = payload.get("usage")
        return usage if isinstance(usage, dict) else None
    usage_keys = {
        "input",
        "output",
        "cached",
        "cache_write",
        "input_tokens",
        "output_tokens",
        "cached_input_tokens",
        "cache_write_input_tokens",
        "unreported_fields",
    }
    if any(key in payload for key in usage_keys):
        return payload
    return None


def _read_token_field(usage: dict[str, Any], primary_key: str, fallback_key: str) -> int | None:
    if primary_key in usage:
        return _to_non_negative_int(usage.get(primary_key))
    if fallback_key in usage:
        return _to_non_negative_int(usage.get(fallback_key))
    return None


def parse_dispatch_usage(payload: Any) -> ParsedDispatchUsage | None:
    """Parse per-dispatch token usage from worker-show JSON, preserving unreported_fields.

    Accepts both Knotport's wire field names (`input_tokens`, `output_tokens`,
    `cached_input_tokens`, `cache_write_input_tokens`) and the compact KP-Bench
    keys (`input`, `output`, `cached`, `cache_write`). Any field listed in
    `unreported_fields` (or missing/null) resolves to `None` rather than a false
    zero so downstream metrics never emit NaN or misleading cache rates.
    """
    usage = _extract_usage_dict(payload)
    if usage is None:
        return None

    raw_unreported = usage.get("unreported_fields")
    unreported: set[str] = set()
    if isinstance(raw_unreported, list):
        for item in raw_unreported:
            normalized = str(item or "").strip().lower()
            if not normalized:
                continue
            unreported.add(_UNREPORTED_FIELD_ALIASES.get(normalized, normalized))

    raw_input = _read_token_field(usage, "input", "input_tokens")
    raw_output = _read_token_field(usage, "output", "output_tokens")
    raw_cached = _read_token_field(usage, "cached", "cached_input_tokens")
    raw_cache_write = _read_token_field(usage, "cache_write", "cache_write_input_tokens")

    if raw_input is None:
        unreported.add("input")
    if raw_output is None:
        unreported.add("output")
    if raw_cached is None:
        unreported.add("cached")
    if raw_cache_write is None:
        unreported.add("cache_write")

    input_tokens = None if "input" in unreported else raw_input
    output_tokens = None if "output" in unreported else raw_output
    cached_tokens = None if "cached" in unreported else raw_cached
    cache_write_tokens = None if "cache_write" in unreported else raw_cache_write

    cache_reported = input_tokens is not None and cached_tokens is not None
    cache_hit_rate: float | None = None
    if cache_reported and input_tokens is not None and cached_tokens is not None:
        denominator = input_tokens + cached_tokens
        if denominator > 0:
            cache_hit_rate = round(cached_tokens / denominator, 4)

    reports = _to_non_negative_int(usage.get("reports")) or 0
    raw_sources = usage.get("sources")
    sources = (
        tuple(str(source) for source in raw_sources if source)
        if isinstance(raw_sources, list)
        else ()
    )
    updated_at = usage.get("updated_at")

    return ParsedDispatchUsage(
        input_tokens=input_tokens,
        output_tokens=output_tokens,
        cached_tokens=cached_tokens,
        cache_write_tokens=cache_write_tokens,
        unreported_fields=tuple(sorted(unreported)),
        cache_reported=cache_reported,
        cache_hit_rate=cache_hit_rate,
        reports=reports,
        sources=sources,
        updated_at=str(updated_at) if isinstance(updated_at, str) and updated_at else None,
    )


def parse_json_output(raw: str) -> dict[str, Any]:
    """Parse JSON from CLI stdout that may include non-JSON preamble lines."""
    text = raw.strip()
    if not text:
        raise ValueError("Empty JSON output")
    try:
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass

    for line in reversed(text.splitlines()):
        candidate = line.strip()
        if not candidate.startswith("{"):
            continue
        try:
            parsed = json.loads(candidate)
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            continue

    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end > start:
        parsed = json.loads(text[start : end + 1])
        if isinstance(parsed, dict):
            return parsed
    raise ValueError(f"Could not locate a JSON object in output: {text[:200]}")


def parse_ready_line(output: str) -> dict[str, Any] | None:
    """Extract a schemaVersion 1 `knotport_server_ready` JSON object from stdout."""
    for line in output.splitlines():
        trimmed = line.strip()
        if not trimmed.startswith("{"):
            continue
        try:
            parsed = json.loads(trimmed)
        except json.JSONDecodeError:
            continue
        if (
            isinstance(parsed, dict)
            and parsed.get("type") == "knotport_server_ready"
            and parsed.get("schemaVersion") == 1
        ):
            return parsed
    return None


def validate_ready_payload(payload: dict[str, Any]) -> dict[str, Any]:
    """Validate headless `knotportd` readiness payload (matching check-headless-boot.mjs)."""
    if payload.get("type") != "knotport_server_ready" or payload.get("schemaVersion") != 1:
        raise RuntimeError("Missing knotport_server_ready schemaVersion 1 payload")
    runtime_id = payload.get("runtimeId")
    if not isinstance(runtime_id, str) or not runtime_id:
        raise RuntimeError("Readiness payload is missing runtimeId")
    bound_endpoint = payload.get("boundEndpoint")
    if not isinstance(bound_endpoint, str) or not bound_endpoint.startswith("ws://127.0.0.1:"):
        raise RuntimeError(f"Unexpected boundEndpoint: {bound_endpoint!r}")
    health = payload.get("health") if isinstance(payload.get("health"), dict) else {}
    terminal_daemon = (
        health.get("terminalDaemon") if isinstance(health.get("terminalDaemon"), dict) else {}
    )
    self_test = (
        terminal_daemon.get("selfTest")
        if isinstance(terminal_daemon.get("selfTest"), dict)
        else {}
    )
    if terminal_daemon.get("state") != "live" or self_test.get("ok") is not True:
        raise RuntimeError(
            f"Terminal daemon is not healthy: state={terminal_daemon.get('state')!r} "
            f"selfTest={self_test!r}"
        )
    return {
        "runtimeId": runtime_id,
        "boundEndpoint": bound_endpoint,
        "nodeVersion": health.get("nodeVersion"),
        "terminalDaemonState": terminal_daemon.get("state"),
        "terminalDaemonCoverage": self_test.get("coverage"),
    }


def extract_dispatch_id(worker_start_payload: dict[str, Any]) -> str:
    """Extract the dispatch ID from a `worker-start --json` receipt."""
    candidates: list[dict[str, Any]] = [worker_start_payload]
    if isinstance(worker_start_payload.get("result"), dict):
        candidates.insert(0, worker_start_payload["result"])
    for container in candidates:
        for key in ("dispatchId", "dispatch_id"):
            value = container.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip()
        dispatch = container.get("dispatch")
        if isinstance(dispatch, dict):
            value = dispatch.get("id")
            if isinstance(value, str) and value.strip():
                return value.strip()
    raise RuntimeError(
        f"worker-start JSON receipt did not contain a dispatchId: {worker_start_payload!r}"
    )


def extract_worker_state(worker_show_payload: dict[str, Any]) -> str | None:
    """Extract the worker lifecycle state from a `worker-show --json` response."""
    result = worker_show_payload.get("result")
    container = result if isinstance(result, dict) else worker_show_payload
    if isinstance(container.get("state"), str) and container["state"].strip():
        return container["state"].strip().lower()
    worker = container.get("worker")
    if isinstance(worker, dict) and isinstance(worker.get("state"), str):
        return worker["state"].strip().lower()
    dispatch = container.get("dispatch")
    if isinstance(dispatch, dict) and isinstance(dispatch.get("status"), str):
        return dispatch["status"].strip().lower()
    return None


@dataclass(frozen=True)
class KnotportAgentConfig:
    """Immutable configuration snapshot for a KnotportHarborAgent run."""

    backend_agent: str = DEFAULT_BACKEND_AGENT
    model: str | None = None
    effort: str | None = None
    harness_profile: str = DEFAULT_HARNESS_PROFILE
    knotport_ref: str = DEFAULT_KNOTPORT_REF
    knotport_bundle_url: str | None = None
    knotport_dir: str = DEFAULT_KNOTPORT_DIR
    knotport_cli: str = DEFAULT_KNOTPORT_CLI
    node_bin: str = DEFAULT_NODE_BIN
    node_version: str = DEFAULT_NODE_VERSION
    user_data_dir: str = DEFAULT_USER_DATA_DIR
    startup_timeout_sec: float = DEFAULT_STARTUP_TIMEOUT_SEC
    shutdown_timeout_sec: float = DEFAULT_SHUTDOWN_TIMEOUT_SEC
    worker_timeout_sec: float = DEFAULT_WORKER_TIMEOUT_SEC
    poll_interval_sec: float = DEFAULT_POLL_INTERVAL_SEC


class KnotportHarborAgent(BaseInstalledAgent):
    """Harbor v0.30.0 BaseInstalledAgent driving headless Knotport inside a container."""

    capabilities: ClassVar[AgentCapabilities] = AgentCapabilities(
        atif=False,
        base_url=False,
        mcp_servers=False,
        skills=False,
    )

    def __init__(
        self,
        logs_dir: Path,
        model_name: str | None = None,
        *,
        backend_agent: str = DEFAULT_BACKEND_AGENT,
        model: str | None = None,
        effort: str | None = None,
        harness_profile: str = DEFAULT_HARNESS_PROFILE,
        knotport_ref: str = DEFAULT_KNOTPORT_REF,
        knotport_bundle_url: str | None = None,
        knotport_dir: str = DEFAULT_KNOTPORT_DIR,
        knotport_cli: str = DEFAULT_KNOTPORT_CLI,
        node_bin: str = DEFAULT_NODE_BIN,
        node_version: str = DEFAULT_NODE_VERSION,
        user_data_dir: str = DEFAULT_USER_DATA_DIR,
        startup_timeout_sec: float = DEFAULT_STARTUP_TIMEOUT_SEC,
        shutdown_timeout_sec: float = DEFAULT_SHUTDOWN_TIMEOUT_SEC,
        worker_timeout_sec: float = DEFAULT_WORKER_TIMEOUT_SEC,
        poll_interval_sec: float = DEFAULT_POLL_INTERVAL_SEC,
        prompt_template_path: Path | str | None = None,
        version: str | None = None,
        extra_env: dict[str, str] | None = None,
        config: Path | str | dict[str, Any] | None = None,
        skip_install: bool = False,
        logger: logging.Logger | None = None,
        mcp_servers: list[Any] | None = None,
        skills_dir: str | None = None,
        environment_logs_dir: PurePosixPath | None = None,
        **kwargs: Any,
    ) -> None:
        normalized_profile = str(harness_profile).strip()
        if normalized_profile not in VALID_HARNESS_PROFILES:
            raise ValueError(
                f"Invalid harness_profile {harness_profile!r}; expected one of "
                f"{', '.join(VALID_HARNESS_PROFILES)}"
            )
        normalized_backend = str(backend_agent).strip()
        if not normalized_backend:
            raise ValueError("backend_agent must be a non-empty Knotport agent id")

        effective_model = (
            model.strip()
            if isinstance(model, str) and model.strip()
            else (
                model_name.strip()
                if isinstance(model_name, str) and model_name.strip()
                else None
            )
        )
        effective_effort = (
            effort.strip() if isinstance(effort, str) and effort.strip() else None
        )
        if effective_effort is not None and effective_model is None:
            raise ValueError("effort requires model (or model_name) to be specified")

        super().__init__(
            logs_dir=logs_dir,
            prompt_template_path=prompt_template_path,
            version=version or knotport_ref,
            extra_env=extra_env,
            model_name=effective_model,
            logger=logger,
            mcp_servers=mcp_servers,
            skills_dir=skills_dir,
            config=config,
            skip_install=skip_install,
            environment_logs_dir=environment_logs_dir,
            **kwargs,
        )

        self.agent_config = KnotportAgentConfig(
            backend_agent=normalized_backend,
            model=effective_model,
            effort=effective_effort,
            harness_profile=normalized_profile,
            knotport_ref=str(knotport_ref).strip() or DEFAULT_KNOTPORT_REF,
            knotport_bundle_url=knotport_bundle_url,
            knotport_dir=knotport_dir,
            knotport_cli=knotport_cli,
            node_bin=node_bin,
            node_version=node_version,
            user_data_dir=user_data_dir,
            startup_timeout_sec=float(startup_timeout_sec),
            shutdown_timeout_sec=float(shutdown_timeout_sec),
            worker_timeout_sec=float(worker_timeout_sec),
            poll_interval_sec=float(poll_interval_sec),
        )
        self.backend_agent = self.agent_config.backend_agent
        self.model = self.agent_config.model
        self.effort = self.agent_config.effort
        self.harness_profile = self.agent_config.harness_profile
        self.knotport_ref = self.agent_config.knotport_ref
        self._last_dispatch_id: str | None = None
        self._last_worker_show: dict[str, Any] | None = None
        self._last_ready_info: dict[str, Any] | None = None

    @staticmethod
    def name() -> str:
        return "knotport"

    def get_version_command(self) -> str | None:
        return f"{shlex.quote(self.agent_config.knotport_cli)} --version"

    def build_headless_env(self, base_env: dict[str, str] | None = None) -> dict[str, str]:
        """Return environment variables with display keys stripped and profile dirs pinned."""
        merged = dict(base_env or {})
        merged.update(getattr(self, "extra_env", {}) or {})
        for key in DISPLAY_ENV_KEYS:
            merged.pop(key, None)
        merged["KNOTPORT_USER_DATA"] = self.agent_config.user_data_dir
        merged["KNOTPORT_USER_DATA_PATH"] = self.agent_config.user_data_dir
        merged["KNOTPORT_HARNESS_PROFILE"] = self.harness_profile
        return merged

    def _headless_env_prefix(self) -> list[str]:
        parts = ["env"]
        for key in DISPLAY_ENV_KEYS:
            parts.extend(["-u", key])
        parts.extend(
            [
                f"KNOTPORT_USER_DATA={self.agent_config.user_data_dir}",
                f"KNOTPORT_USER_DATA_PATH={self.agent_config.user_data_dir}",
                f"KNOTPORT_HARNESS_PROFILE={self.harness_profile}",
            ]
        )
        return parts

    def build_install_command(self) -> str:
        """Build the container setup command that installs Node 24, backend CLI, and Knotport."""
        cfg = self.agent_config
        knotport_entry = f"{cfg.knotport_dir}/knotportd-server.js"
        quoted_dir = shlex.quote(cfg.knotport_dir)
        quoted_entry = shlex.quote(knotport_entry)
        quoted_cli = shlex.quote(cfg.knotport_cli)
        quoted_node = shlex.quote(cfg.node_bin)
        quoted_node_version = shlex.quote(cfg.node_version)
        quoted_user_data = shlex.quote(cfg.user_data_dir)
        quoted_ref = shlex.quote(cfg.knotport_ref)

        install_node_step = (
            f"if [ ! -x {quoted_node} ]; then "
            "arch=$(uname -m); "
            'case "$arch" in '
            "x86_64|amd64) node_arch=x64 ;; "
            "aarch64|arm64) node_arch=arm64 ;; "
            '*) echo "Unsupported CPU architecture for Node 24: $arch" >&2; exit 1 ;; '
            "esac; "
            f'curl -fsSL "https://nodejs.org/dist/v{cfg.node_version}/node-v{cfg.node_version}-linux-${{node_arch}}.tar.gz" '
            "| tar -xz --strip-components=1 -C /usr/local; "
            "fi"
        )
        install_backend_cli_steps: list[str] = []
        if cfg.backend_agent == "claude":
            install_backend_cli_steps.append(
                "if ! command -v claude >/dev/null 2>&1; then "
                "npm install -g @anthropic-ai/claude-code; "
                "fi"
            )

        install_bundle_step = (
            f"curl -fsSL {shlex.quote(cfg.knotport_bundle_url)} | tar -xz -C {quoted_dir}"
            if cfg.knotport_bundle_url
            else (
                f"echo 'Knotport headless bundle missing at {knotport_entry} "
                f"(expected pre-baked image or knotport_bundle_url for ref {cfg.knotport_ref})' >&2 "
                "&& exit 1"
            )
        )
        marker_cleanup = " ".join(
            shlex.quote(f"{cfg.knotport_dir}/{marker}") for marker in PACKAGED_SLOT_MARKERS
        )
        smoke_cmd = " ".join(
            shlex.quote(part)
            for part in (
                *self._headless_env_prefix(),
                cfg.node_bin,
                knotport_entry,
                "--knotportd-smoke-load-check",
            )
        )
        return " && ".join(
            [
                "set -euo pipefail",
                f"mkdir -p /installed-agent {quoted_dir} {quoted_user_data}",
                install_node_step,
                f"test -x {quoted_node}",
                f"printf '%s\\n' {quoted_node_version} > /installed-agent/node-version.txt",
                *install_backend_cli_steps,
                f"if [ ! -f {quoted_entry} ] || [ ! -x {quoted_cli} ]; then {install_bundle_step}; fi",
                f"rm -f {marker_cleanup}",
                f"printf '%s\\n' {quoted_ref} > /installed-agent/knotport-ref.txt",
                smoke_cmd,
            ]
        )

    def build_daemon_start_argv(self) -> list[str]:
        """Build headless `knotportd` argv verified by the headless boot check.

        Standalone `knotportd` is inherently headless (passing `serve` or
        `--headless` fails with `Unknown argument`), and on Linux
        `ResourceTelemetryClient` automatically enters `fallback` mode because
        `openResourceSocket()` returns `null` off macOS.
        """
        cfg = self.agent_config
        return [
            *self._headless_env_prefix(),
            cfg.node_bin,
            f"{cfg.knotport_dir}/knotportd-server.js",
            "--port",
            "0",
            "--bind",
            "127.0.0.1",
            "--no-pairing",
            "--json",
        ]

    def build_daemon_start_command(
        self,
        ready_log_path: str = "/logs/agent/knotportd-ready.jsonl",
        stderr_log_path: str = "/logs/agent/knotportd-stderr.log",
        pid_file: str = "/tmp/knotportd.pid",
    ) -> str:
        """Build the shell command that starts headless `knotportd` in the background."""
        daemon_cmd = " ".join(shlex.quote(arg) for arg in self.build_daemon_start_argv())
        return (
            f"mkdir -p {shlex.quote(self.agent_config.user_data_dir)} "
            f"{shlex.quote(str(PurePosixPath(ready_log_path).parent))} && "
            f"nohup {daemon_cmd} > {shlex.quote(ready_log_path)} "
            f"2> {shlex.quote(stderr_log_path)} </dev/null & "
            f"echo $! > {shlex.quote(pid_file)}"
        )

    def build_worker_start_argv(self, spec_file: str) -> list[str]:
        """Build exact `knotport orchestration worker-start` arguments."""
        argv = [
            self.agent_config.knotport_cli,
            "orchestration",
            "worker-start",
            "--spec-file",
            spec_file,
            "--worktree",
            "current",
            "--agent",
            self.backend_agent,
            "--harness-profile",
            self.harness_profile,
        ]
        if self.model:
            argv.extend(["--model", self.model])
        if self.effort:
            argv.extend(["--effort", self.effort])
        argv.append("--json")
        return argv

    def build_worker_start_command(self, spec_file: str) -> str:
        """Build the shell command for `knotport orchestration worker-start`."""
        full_argv = [*self._headless_env_prefix(), *self.build_worker_start_argv(spec_file)]
        return " ".join(shlex.quote(arg) for arg in full_argv)

    def build_worker_show_argv(self, dispatch_id: str) -> list[str]:
        """Build exact `knotport orchestration worker-show` arguments."""
        return [
            self.agent_config.knotport_cli,
            "orchestration",
            "worker-show",
            "--dispatch",
            dispatch_id,
            "--json",
        ]

    def build_worker_show_command(self, dispatch_id: str) -> str:
        """Build the shell command for `knotport orchestration worker-show`."""
        full_argv = [*self._headless_env_prefix(), *self.build_worker_show_argv(dispatch_id)]
        return " ".join(shlex.quote(arg) for arg in full_argv)

    def build_daemon_stop_command(self, pid_file: str = "/tmp/knotportd.pid") -> str:
        """Build the shell command for clean `SIGTERM` shutdown of `knotportd`."""
        quoted_pid_file = shlex.quote(pid_file)
        wait_loops = max(1, int(self.agent_config.shutdown_timeout_sec * 5))
        return (
            f"if [ -f {quoted_pid_file} ]; then "
            f"pid=$(cat {quoted_pid_file}); "
            "if [ -n \"$pid\" ] && kill -0 \"$pid\" 2>/dev/null; then "
            "kill -TERM \"$pid\" 2>/dev/null || true; "
            f"i=0; while [ \"$i\" -lt {wait_loops} ] && kill -0 \"$pid\" 2>/dev/null; do "
            "sleep 0.2; i=$((i + 1)); done; "
            "if kill -0 \"$pid\" 2>/dev/null; then kill -KILL \"$pid\" 2>/dev/null || true; fi; "
            "fi; "
            f"rm -f {quoted_pid_file}; "
            "fi"
        )

    async def install(self, environment: BaseEnvironment) -> None:
        result = await self.exec_as_root(
            environment,
            self.build_install_command(),
            env=self.build_headless_env(),
        )
        if result.return_code != 0:
            raise RuntimeError(
                f"Failed to install/verify Knotport headless runtime "
                f"(exit={result.return_code}): {result.stderr or result.stdout}"
            )

    async def configure(self, environment: BaseEnvironment) -> None:
        container_logs = str(getattr(self, "environment_logs_dir", DEFAULT_CONTAINER_LOGS_DIR))
        cmd = (
            f"mkdir -p {shlex.quote(self.agent_config.user_data_dir)} "
            f"{shlex.quote(container_logs)}"
        )
        result = await self.exec_as_agent(environment, cmd, env=self.build_headless_env())
        if result.return_code != 0:
            raise RuntimeError(
                f"Failed to configure Knotport profile directories "
                f"(exit={result.return_code}): {result.stderr or result.stdout}"
            )

    async def _wait_for_daemon_ready(
        self,
        environment: BaseEnvironment,
        ready_log_path: str,
        stderr_log_path: str,
    ) -> dict[str, Any]:
        deadline = time.monotonic() + self.agent_config.startup_timeout_sec
        last_stdout = ""
        while time.monotonic() < deadline:
            res = await self.exec_as_agent(
                environment,
                f"cat {shlex.quote(ready_log_path)} 2>/dev/null || true",
                env=self.build_headless_env(),
            )
            last_stdout = res.stdout or ""
            ready = parse_ready_line(last_stdout)
            if ready is not None:
                return validate_ready_payload(ready)
            await asyncio.sleep(min(0.25, self.agent_config.poll_interval_sec))

        stderr_res = await self.exec_as_agent(
            environment,
            f"cat {shlex.quote(stderr_log_path)} 2>/dev/null || true",
            env=self.build_headless_env(),
        )
        raise TimeoutError(
            f"Timed out after {self.agent_config.startup_timeout_sec}s waiting for "
            f"knotport_server_ready\nstdout: {last_stdout}\nstderr: {stderr_res.stdout or ''}"
        )

    async def _poll_worker_until_terminal(
        self,
        environment: BaseEnvironment,
        dispatch_id: str,
    ) -> dict[str, Any]:
        deadline = time.monotonic() + self.agent_config.worker_timeout_sec
        last_payload: dict[str, Any] | None = None
        show_cmd = self.build_worker_show_command(dispatch_id)
        while time.monotonic() < deadline:
            try:
                res = await self.exec_as_agent(
                    environment,
                    show_cmd,
                    env=self.build_headless_env(),
                )
            except RuntimeError:
                res = ExecResult(stdout="", stderr="", return_code=1)
            if res.return_code == 0 and res.stdout:
                last_payload = parse_json_output(res.stdout)
                state = extract_worker_state(last_payload)
                if state in TERMINAL_WORKER_STATES:
                    return last_payload
            await asyncio.sleep(self.agent_config.poll_interval_sec)

        raise TimeoutError(
            f"Timed out after {self.agent_config.worker_timeout_sec}s waiting for "
            f"dispatch {dispatch_id} to settle (last payload: {last_payload!r})"
        )

    async def run(
        self,
        instruction: str,
        environment: BaseEnvironment,
        context: AgentContext,
    ) -> None:
        container_logs = str(getattr(self, "environment_logs_dir", DEFAULT_CONTAINER_LOGS_DIR))
        spec_path_container = f"{container_logs}/instruction.md"
        ready_log_path = f"{container_logs}/knotportd-ready.jsonl"
        stderr_log_path = f"{container_logs}/knotportd-stderr.log"
        pid_file = "/tmp/knotportd.pid"

        self.logs_dir.mkdir(parents=True, exist_ok=True)
        local_spec_path = self.logs_dir / "instruction.md"
        local_spec_path.write_text(instruction, encoding="utf-8")
        await environment.upload_file(local_spec_path, spec_path_container)

        start_daemon_res = await self.exec_as_agent(
            environment,
            self.build_daemon_start_command(
                ready_log_path=ready_log_path,
                stderr_log_path=stderr_log_path,
                pid_file=pid_file,
            ),
            env=self.build_headless_env(),
        )
        if start_daemon_res.return_code != 0:
            raise RuntimeError(
                f"Failed to launch headless knotportd (exit={start_daemon_res.return_code}): "
                f"{start_daemon_res.stderr or start_daemon_res.stdout}"
            )

        try:
            self._last_ready_info = await self._wait_for_daemon_ready(
                environment,
                ready_log_path=ready_log_path,
                stderr_log_path=stderr_log_path,
            )

            worker_start_res = await self.exec_as_agent(
                environment,
                self.build_worker_start_command(spec_path_container),
                env=self.build_headless_env(),
            )
            if worker_start_res.return_code != 0:
                raise RuntimeError(
                    f"knotport orchestration worker-start failed "
                    f"(exit={worker_start_res.return_code}): "
                    f"{worker_start_res.stderr or worker_start_res.stdout}"
                )
            start_receipt = parse_json_output(worker_start_res.stdout or "")
            dispatch_id = extract_dispatch_id(start_receipt)
            self._last_dispatch_id = dispatch_id

            final_show = await self._poll_worker_until_terminal(environment, dispatch_id)
            self._last_worker_show = final_show

            worker_show_local = self.logs_dir / "worker-show.json"
            worker_show_local.write_text(
                f"{json.dumps(final_show, indent=2, sort_keys=True)}\n",
                encoding="utf-8",
            )
            self.populate_context_post_run(context)
        finally:
            await self.exec_as_agent(
                environment,
                self.build_daemon_stop_command(pid_file=pid_file),
                env=self.build_headless_env(),
            )

    def populate_context_post_run(self, context: AgentContext) -> None:
        """Populate Harbor AgentContext with per-dispatch token usage and Knotport provenance."""
        payload = self._last_worker_show
        if payload is None:
            snapshot_path = self.logs_dir / "worker-show.json"
            if snapshot_path.is_file():
                payload = json.loads(snapshot_path.read_text(encoding="utf-8"))

        usage = parse_dispatch_usage(payload) if payload is not None else None
        if usage is not None:
            context.n_input_tokens = usage.harbor_input_tokens
            context.n_cache_tokens = usage.cached_tokens
            context.n_output_tokens = usage.output_tokens

        existing_metadata = dict(context.metadata or {})
        existing_metadata["knotport"] = {
            "harbor_version": HARBOR_PINNED_VERSION,
            "knotport_ref": self.knotport_ref,
            "backend_agent": self.backend_agent,
            "model": self.model,
            "effort": self.effort,
            "harness_profile": self.harness_profile,
            "dispatch_id": self._last_dispatch_id,
            "worker_state": extract_worker_state(payload) if payload is not None else None,
            "ready": self._last_ready_info,
            "usage": usage.to_metadata_dict() if usage is not None else None,
        }
        context.metadata = existing_metadata


# Preserve backwards-compatible class alias referenced in the Harbor integration contract notes.
KnotportAgent = KnotportHarborAgent

__all__ = [
    "DEFAULT_BACKEND_AGENT",
    "DEFAULT_HARNESS_PROFILE",
    "DEFAULT_KNOTPORT_CLI",
    "DEFAULT_KNOTPORT_DIR",
    "DEFAULT_KNOTPORT_REF",
    "DEFAULT_NODE_BIN",
    "DEFAULT_NODE_VERSION",
    "DEFAULT_USER_DATA_DIR",
    "DISPLAY_ENV_KEYS",
    "HARBOR_INSTALLED",
    "HARBOR_PINNED_COMMIT",
    "HARBOR_PINNED_TAG",
    "HARBOR_PINNED_VERSION",
    "VALID_HARNESS_PROFILES",
    "AgentCapabilities",
    "AgentContext",
    "BaseEnvironment",
    "BaseInstalledAgent",
    "ExecResult",
    "KnotportAgent",
    "KnotportAgentConfig",
    "KnotportHarborAgent",
    "ParsedDispatchUsage",
    "extract_dispatch_id",
    "extract_worker_state",
    "parse_dispatch_usage",
    "parse_json_output",
    "parse_ready_line",
    "validate_ready_payload",
]
