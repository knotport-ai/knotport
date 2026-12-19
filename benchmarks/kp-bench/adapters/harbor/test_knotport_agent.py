"""Unit tests for the Track A Harbor adapter (`knotport_agent.py`)."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
import sys
import tempfile
import unittest

ADAPTER_DIR = Path(__file__).resolve().parent
if str(ADAPTER_DIR) not in sys.path:
    sys.path.insert(0, str(ADAPTER_DIR))

from knotport_agent import (  # noqa: E402
    AgentContext,
    BaseEnvironment,
    ExecResult,
    HARBOR_PINNED_COMMIT,
    HARBOR_PINNED_TAG,
    HARBOR_PINNED_VERSION,
    KnotportAgent,
    KnotportHarborAgent,
    extract_dispatch_id,
    extract_worker_state,
    parse_dispatch_usage,
    parse_ready_line,
    validate_ready_payload,
)


class _FakeEnvironment(BaseEnvironment):
    """In-memory Harbor v0.30.0 BaseEnvironment stub recording commands and uploads."""

    def __init__(self, responses: list[ExecResult] | None = None) -> None:
        self.commands: list[tuple[str, dict[str, str] | None, str | int | None]] = []
        self.uploads: list[tuple[str, str, str]] = []
        self._responses = list(responses or [])

    @staticmethod
    def type() -> str:
        return "fake"

    def _validate_definition(self) -> None:
        return None

    async def start(self, force_build: bool = False) -> None:
        return None

    async def stop(self, delete: bool = False) -> None:
        return None

    async def exec(
        self,
        command: str,
        cwd: str | None = None,
        env: dict[str, str] | None = None,
        timeout_sec: int | None = None,
        user: str | int | None = None,
    ) -> ExecResult:
        self.commands.append((command, env, user))
        if self._responses:
            return self._responses.pop(0)
        return ExecResult(stdout="", stderr="", return_code=0)

    async def upload_file(self, source_path: Path | str, target_path: str) -> None:
        content = Path(source_path).read_text(encoding="utf-8")
        self.uploads.append((str(source_path), target_path, content))

    async def upload_dir(self, source_dir: Path | str, target_dir: str) -> None:
        return None

    async def download_file(self, source_path: str, target_path: Path | str) -> None:
        return None

    async def download_dir(self, source_dir: str, target_dir: Path | str) -> None:
        return None


class KnotportHarborAgentInstantiationTests(unittest.TestCase):
    def test_instantiates_frontier_native_and_guided_profiles(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            logs_dir = Path(tmp)
            frontier = KnotportHarborAgent(
                logs_dir=logs_dir,
                backend_agent="claude",
                model="claude-opus-5-5",
                effort="high",
                harness_profile="frontier-native",
                knotport_ref="v0.1.6",
            )
            guided = KnotportHarborAgent(
                logs_dir=logs_dir,
                backend_agent="codex",
                model_name="gpt-6",
                effort="medium",
                harness_profile="guided",
                knotport_ref="abc1234",
            )

            self.assertEqual(frontier.name(), "knotport")
            self.assertIs(KnotportAgent, KnotportHarborAgent)
            self.assertEqual(frontier.harness_profile, "frontier-native")
            self.assertEqual(frontier.backend_agent, "claude")
            self.assertEqual(frontier.model, "claude-opus-5-5")
            self.assertEqual(frontier.effort, "high")
            self.assertEqual(frontier.version(), "v0.1.6")

            self.assertEqual(guided.harness_profile, "guided")
            self.assertEqual(guided.backend_agent, "codex")
            self.assertEqual(guided.model, "gpt-6")
            self.assertEqual(guided.effort, "medium")
            self.assertEqual(guided.version(), "abc1234")

    def test_rejects_invalid_profile_and_effort_without_model(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            logs_dir = Path(tmp)
            with self.assertRaisesRegex(ValueError, "Invalid harness_profile"):
                KnotportHarborAgent(logs_dir=logs_dir, harness_profile="invalid-profile")

            with self.assertRaisesRegex(ValueError, "effort requires model"):
                KnotportHarborAgent(logs_dir=logs_dir, effort="high")

            with self.assertRaisesRegex(ValueError, "backend_agent"):
                KnotportHarborAgent(logs_dir=logs_dir, backend_agent="   ")

    def test_harbor_pin_constants_match_v0_30_0(self) -> None:
        self.assertEqual(HARBOR_PINNED_VERSION, "0.30.0")
        self.assertEqual(HARBOR_PINNED_TAG, "v0.30.0")
        self.assertEqual(HARBOR_PINNED_COMMIT, "90994b2f24c3f680e5e51fa583fbdd9ba691a480")


class KnotportHarborCommandGenerationTests(unittest.TestCase):
    def test_install_command_pins_ref_and_runs_smoke_load_check(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            agent = KnotportHarborAgent(
                logs_dir=Path(tmp),
                harness_profile="frontier-native",
                knotport_ref="v0.1.6",
                knotport_bundle_url="https://example.invalid/knotportd-linux-x64.tar.gz",
            )
            install_cmd = agent.build_install_command()
            self.assertIn("https://nodejs.org/dist/v24.22.3/node-v24.22.3-linux-", install_cmd)
            self.assertIn("npm install -g @anthropic-ai/claude-code", install_cmd)
            self.assertIn("https://example.invalid/knotportd-linux-x64.tar.gz", install_cmd)
            self.assertIn("/opt/knotportd/knotportd-server.js", install_cmd)
            self.assertIn("--knotportd-smoke-load-check", install_cmd)
            self.assertIn("v0.1.6", install_cmd)
            self.assertIn("-u DISPLAY", install_cmd)
            self.assertIn(".runtime-node", install_cmd)

    def test_daemon_start_and_stop_commands_use_verified_headless_contract(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            agent = KnotportHarborAgent(logs_dir=Path(tmp), harness_profile="guided")
            start_argv = agent.build_daemon_start_argv()
            start_cmd = agent.build_daemon_start_command()
            stop_cmd = agent.build_daemon_stop_command()

            self.assertIn("/opt/knotportd/knotportd-server.js", start_argv)
            self.assertIn("--port", start_argv)
            self.assertIn("--bind", start_argv)
            self.assertIn("127.0.0.1", start_argv)
            self.assertIn("--no-pairing", start_argv)
            self.assertIn("--json", start_argv)
            # Standalone knotportd rejects `serve` and `--headless` (verified by the headless boot check).
            self.assertNotIn("serve", start_argv)
            self.assertNotIn("--headless", start_argv)

            self.assertIn("-u DISPLAY", start_cmd)
            self.assertIn("-u WAYLAND_DISPLAY", start_cmd)
            self.assertIn("-u XAUTHORITY", start_cmd)
            self.assertIn("KNOTPORT_USER_DATA=/var/lib/knotport", start_cmd)
            self.assertIn("KNOTPORT_USER_DATA_PATH=/var/lib/knotport", start_cmd)
            self.assertIn("kill -TERM", stop_cmd)

    def test_worker_start_command_includes_profile_agent_model_and_effort(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            frontier = KnotportHarborAgent(
                logs_dir=Path(tmp),
                backend_agent="claude",
                model="claude-opus-5-5",
                effort="high",
                harness_profile="frontier-native",
            )
            frontier_argv = frontier.build_worker_start_argv("/logs/agent/instruction.md")
            self.assertEqual(
                frontier_argv,
                [
                    "/usr/local/bin/knotport",
                    "orchestration",
                    "worker-start",
                    "--spec-file",
                    "/logs/agent/instruction.md",
                    "--worktree",
                    "current",
                    "--agent",
                    "claude",
                    "--harness-profile",
                    "frontier-native",
                    "--model",
                    "claude-opus-5-5",
                    "--effort",
                    "high",
                    "--json",
                ],
            )
            frontier_cmd = frontier.build_worker_start_command("/logs/agent/instruction.md")
            self.assertIn("--harness-profile frontier-native", frontier_cmd)
            self.assertIn("--agent claude", frontier_cmd)
            self.assertIn("--model claude-opus-5-5", frontier_cmd)
            self.assertIn("--effort high", frontier_cmd)

            guided = KnotportHarborAgent(
                logs_dir=Path(tmp),
                backend_agent="codex",
                harness_profile="guided",
            )
            guided_argv = guided.build_worker_start_argv("/logs/agent/instruction.md")
            self.assertIn("--harness-profile", guided_argv)
            self.assertEqual(guided_argv[guided_argv.index("--harness-profile") + 1], "guided")
            self.assertEqual(guided_argv[guided_argv.index("--agent") + 1], "codex")
            self.assertNotIn("--model", guided_argv)
            self.assertNotIn("--effort", guided_argv)

    def test_headless_env_strips_display_variables(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            agent = KnotportHarborAgent(logs_dir=Path(tmp), harness_profile="frontier-native")
            env = agent.build_headless_env(
                {
                    "PATH": "/usr/bin",
                    "DISPLAY": ":99",
                    "WAYLAND_DISPLAY": "wayland-0",
                    "XAUTHORITY": "/tmp/.Xauthority",
                }
            )
            self.assertNotIn("DISPLAY", env)
            self.assertNotIn("WAYLAND_DISPLAY", env)
            self.assertNotIn("XAUTHORITY", env)
            self.assertEqual(env["KNOTPORT_USER_DATA"], "/var/lib/knotport")
            self.assertEqual(env["KNOTPORT_USER_DATA_PATH"], "/var/lib/knotport")
            self.assertEqual(env["KNOTPORT_HARNESS_PROFILE"], "frontier-native")


class DispatchUsageParsingTests(unittest.TestCase):
    def test_parses_complete_claude_wire_and_compact_usage_payloads(self) -> None:
        wire_payload = {
            "ok": True,
            "result": {
                "dispatchId": "ctx_claude_1",
                "state": "succeeded",
                "usage": {
                    "input_tokens": 10_000,
                    "output_tokens": 2_500,
                    "cached_input_tokens": 30_000,
                    "cache_write_input_tokens": 1_200,
                    "reports": 4,
                    "sources": ["claude-structured"],
                    "unreported_fields": [],
                    "updated_at": "2026-12-18T12:00:00Z",
                },
            },
        }
        parsed_wire = parse_dispatch_usage(wire_payload)
        self.assertIsNotNone(parsed_wire)
        assert parsed_wire is not None
        self.assertEqual(parsed_wire.input_tokens, 10_000)
        self.assertEqual(parsed_wire.output_tokens, 2_500)
        self.assertEqual(parsed_wire.cached_tokens, 30_000)
        self.assertEqual(parsed_wire.cache_write_tokens, 1_200)
        self.assertEqual(parsed_wire.harbor_input_tokens, 40_000)
        self.assertEqual(parsed_wire.unreported_fields, ())
        self.assertTrue(parsed_wire.cache_reported)
        self.assertEqual(parsed_wire.cache_hit_rate, 0.75)

        compact_payload = {
            "usage": {
                "input": 4_000,
                "output": 1_000,
                "cached": 12_000,
                "cache_write": 500,
                "reports": 2,
                "sources": ["claude"],
                "unreported_fields": [],
            }
        }
        parsed_compact = parse_dispatch_usage(compact_payload)
        self.assertIsNotNone(parsed_compact)
        assert parsed_compact is not None
        self.assertEqual(parsed_compact.harbor_input_tokens, 16_000)
        self.assertEqual(parsed_compact.cache_hit_rate, 0.75)

    def test_parses_partial_codex_usage_preserving_unreported_fields(self) -> None:
        codex_wire = {
            "ok": True,
            "result": {
                "dispatchId": "ctx_codex_1",
                "state": "succeeded",
                "usage": {
                    "input_tokens": 1_200,
                    "output_tokens": 300,
                    "cached_input_tokens": 4_800,
                    "cache_write_input_tokens": 0,
                    "reports": 3,
                    "sources": ["codex-structured"],
                    "unreported_fields": ["cache_write_input_tokens"],
                    "updated_at": "2026-12-18T12:00:05Z",
                },
            },
        }
        parsed = parse_dispatch_usage(codex_wire)
        self.assertIsNotNone(parsed)
        assert parsed is not None
        self.assertEqual(parsed.input_tokens, 1_200)
        self.assertEqual(parsed.output_tokens, 300)
        self.assertEqual(parsed.cached_tokens, 4_800)
        self.assertIsNone(parsed.cache_write_tokens)
        self.assertEqual(parsed.unreported_fields, ("cache_write",))
        self.assertTrue(parsed.cache_reported)
        self.assertEqual(parsed.cache_hit_rate, 0.8)

        codex_no_cache = {
            "usage": {
                "input": 8_000,
                "output": 1_500,
                "cached": None,
                "cache_write": None,
                "reports": 1,
                "sources": ["codex"],
                "unreported_fields": ["cached", "cache_write"],
            }
        }
        parsed_no_cache = parse_dispatch_usage(codex_no_cache)
        self.assertIsNotNone(parsed_no_cache)
        assert parsed_no_cache is not None
        self.assertEqual(parsed_no_cache.harbor_input_tokens, 8_000)
        self.assertIsNone(parsed_no_cache.cached_tokens)
        self.assertIsNone(parsed_no_cache.cache_write_tokens)
        self.assertFalse(parsed_no_cache.cache_reported)
        self.assertIsNone(parsed_no_cache.cache_hit_rate)
        self.assertEqual(parsed_no_cache.unreported_fields, ("cache_write", "cached"))

    def test_returns_none_for_null_usage_and_parses_readiness(self) -> None:
        self.assertIsNone(parse_dispatch_usage({"result": {"usage": None}}))
        ready = parse_ready_line(
            "boot noise\n"
            + json.dumps(
                {
                    "type": "knotport_server_ready",
                    "schemaVersion": 1,
                    "runtimeId": "rt_harbor_1",
                    "boundEndpoint": "ws://127.0.0.1:41234",
                    "health": {
                        "nodeVersion": "24.22.3",
                        "terminalDaemon": {
                            "state": "live",
                            "selfTest": {"ok": True, "coverage": "pty-spawn"},
                        },
                    },
                }
            )
        )
        self.assertIsNotNone(ready)
        assert ready is not None
        validated = validate_ready_payload(ready)
        self.assertEqual(validated["runtimeId"], "rt_harbor_1")
        self.assertEqual(extract_dispatch_id({"result": {"dispatchId": "ctx_42"}}), "ctx_42")
        self.assertEqual(extract_worker_state({"result": {"state": "succeeded"}}), "succeeded")


class KnotportHarborAgentLifecycleTests(unittest.TestCase):
    def test_end_to_end_run_populates_context_and_stops_daemon_with_sigterm(self) -> None:
        ready_json = json.dumps(
            {
                "type": "knotport_server_ready",
                "schemaVersion": 1,
                "runtimeId": "rt_e2e",
                "boundEndpoint": "ws://127.0.0.1:49999",
                "health": {
                    "nodeVersion": "24.22.3",
                    "terminalDaemon": {
                        "state": "live",
                        "selfTest": {"ok": True, "coverage": "pty-spawn"},
                    },
                },
            }
        )
        start_receipt = json.dumps({"ok": True, "result": {"dispatchId": "ctx_e2e_1", "state": "ready"}})
        running_show = json.dumps({"ok": True, "result": {"dispatchId": "ctx_e2e_1", "state": "running"}})
        done_show = json.dumps(
            {
                "ok": True,
                "result": {
                    "dispatchId": "ctx_e2e_1",
                    "state": "succeeded",
                    "usage": {
                        "input_tokens": 5_000,
                        "output_tokens": 1_200,
                        "cached_input_tokens": 15_000,
                        "cache_write_input_tokens": 600,
                        "reports": 2,
                        "sources": ["claude-structured"],
                        "unreported_fields": [],
                    },
                },
            }
        )

        env = _FakeEnvironment(
            responses=[
                ExecResult(stdout="", return_code=0),  # daemon start
                ExecResult(stdout=ready_json + "\n", return_code=0),  # ready log poll
                ExecResult(stdout=start_receipt + "\n", return_code=0),  # worker-start
                ExecResult(stdout=running_show + "\n", return_code=0),  # worker-show #1
                ExecResult(stdout=done_show + "\n", return_code=0),  # worker-show #2
                ExecResult(stdout="", return_code=0),  # daemon SIGTERM stop
            ]
        )

        with tempfile.TemporaryDirectory() as tmp:
            logs_dir = Path(tmp)
            agent = KnotportHarborAgent(
                logs_dir=logs_dir,
                backend_agent="claude",
                model="claude-sonnet-5-5",
                effort="medium",
                harness_profile="frontier-native",
                poll_interval_sec=0.001,
            )
            context = AgentContext()
            asyncio.run(agent.run("Fix the failing test suite.", env, context))

            self.assertEqual(len(env.uploads), 1)
            self.assertEqual(env.uploads[0][1], "/logs/agent/instruction.md")
            self.assertEqual(env.uploads[0][2], "Fix the failing test suite.")

            # Verify daemon start, worker-start, worker-show, and SIGTERM teardown order.
            cmd_strings = [cmd for cmd, _, _ in env.commands]
            self.assertIn("knotportd-server.js", cmd_strings[0])
            self.assertIn("worker-start", cmd_strings[2])
            self.assertIn("--harness-profile frontier-native", cmd_strings[2])
            self.assertIn("worker-show --dispatch ctx_e2e_1 --json", cmd_strings[3])
            self.assertIn("kill -TERM", cmd_strings[-1])

            # Verify Harbor AgentContext metrics & metadata.
            self.assertEqual(context.n_input_tokens, 20_000)
            self.assertEqual(context.n_cache_tokens, 15_000)
            self.assertEqual(context.n_output_tokens, 1_200)
            assert context.metadata is not None
            kp_meta = context.metadata["knotport"]
            self.assertEqual(kp_meta["dispatch_id"], "ctx_e2e_1")
            self.assertEqual(kp_meta["harness_profile"], "frontier-native")
            self.assertEqual(kp_meta["usage"]["cache_hit_rate"], 0.75)

            # Verify standalone populate_context_post_run backfills from persisted worker-show.json.
            fresh_agent = KnotportHarborAgent(logs_dir=logs_dir, harness_profile="frontier-native")
            backfilled = AgentContext()
            fresh_agent.populate_context_post_run(backfilled)
            self.assertEqual(backfilled.n_input_tokens, 20_000)
            self.assertEqual(backfilled.n_output_tokens, 1_200)

    def test_daemon_sigterm_still_runs_when_worker_start_fails(self) -> None:
        ready_json = json.dumps(
            {
                "type": "knotport_server_ready",
                "schemaVersion": 1,
                "runtimeId": "rt_err",
                "boundEndpoint": "ws://127.0.0.1:48888",
                "health": {
                    "nodeVersion": "24.22.3",
                    "terminalDaemon": {
                        "state": "live",
                        "selfTest": {"ok": True, "coverage": "pty-spawn"},
                    },
                },
            }
        )
        env = _FakeEnvironment(
            responses=[
                ExecResult(stdout="", return_code=0),  # daemon start
                ExecResult(stdout=ready_json + "\n", return_code=0),  # ready log
                ExecResult(stdout="", stderr="agent failed to launch", return_code=1),  # worker-start
                ExecResult(stdout="", return_code=0),  # daemon stop in finally
            ]
        )

        with tempfile.TemporaryDirectory() as tmp:
            agent = KnotportHarborAgent(
                logs_dir=Path(tmp),
                harness_profile="guided",
                poll_interval_sec=0.001,
            )
            with self.assertRaises(RuntimeError) as raised:
                asyncio.run(agent.run("Solve task", env, AgentContext()))
            self.assertIn("worker-start", str(raised.exception))
            self.assertIn("agent failed to launch", str(raised.exception))

            self.assertIn("kill -TERM", env.commands[-1][0])


if __name__ == "__main__":
    unittest.main()
