"""macOS smoke benchmark. Run from the repository root after a native Cargo build."""

import argparse
import json
import os
from pathlib import Path
import socket
import statistics
import subprocess
from tempfile import TemporaryDirectory
import time


def cpu_seconds(pid):
    # Two external measurements, outside the helper. macOS time is cumulative user + system.
    stamp = subprocess.check_output(["ps", "-p", str(pid), "-o", "time="], text=True)
    minutes, seconds = stamp.strip().split(":")
    return 60 * int(minutes) + float(seconds)


def connect(address, active=True):
    client = socket.socket(socket.AF_UNIX)
    client.settimeout(4)
    client.connect(address)
    client.sendall(json.dumps(dict(v=1, capability="resourceTelemetry", active=active)).encode() + b"\n")
    stream = client.makefile("rb")
    client.close()
    assert json.loads(stream.readline()) == dict(v=1, capability="resourceTelemetry")
    return stream


def read(stream):
    return json.loads(stream.readline(256 * 1024))


def measure(binary, directory, count):
    address = str(directory / "telemetry.sock")
    volume = directory / "workspace"
    volume.mkdir()
    args = [binary, "resources", "--socket", address, "--workspace", volume]
    with subprocess.Popen(args) as helper:
        for _ in range(200):
            if Path(address).is_socket():
                break
            assert helper.poll() is None
            time.sleep(0.025)
        assert (directory.stat().st_mode & 0o777) == 0o700
        assert (os.stat(address).st_mode & 0o777) == 0o600
        assert subprocess.run(args, stderr=subprocess.DEVNULL, timeout=3).returncode != 0
        with connect(address, False) as idle:
            read(idle)
            first = read(idle)
            idle_gap = read(idle)["sampledAtMs"] - first["sampledAtMs"]
            assert 900 <= idle_gap <= 1400
        with connect(address) as stream:
            for _ in range(4):
                read(stream)
            cpu = cpu_seconds(helper.pid)
            start = time.monotonic()
            rows = [read(stream) for _ in range(count)]
            elapsed = time.monotonic() - start
            usage = 100 * (cpu_seconds(helper.pid) - cpu) / elapsed
        time.sleep(1.2)
        with connect(address) as stream:
            resumed = read(stream)
            assert resumed["seq"] > rows[-1]["seq"]
            volume.rmdir()  # Simulate loss of the disk probe's target, never a user workspace.
            failed = read(stream)
            assert failed["stale"] and failed["host"]["diskFreeGiB"] is None
            volume.mkdir()
            assert not read(stream)["stale"]
        # Let the helper expire by its own idle policy.
        assert helper.wait(timeout=38) == 0
        assert not Path(address).exists()
    assert all(not row["stale"] and row["residentBytes"] > 0 for row in rows)
    assert all(row["seq"] == prev["seq"] + 1 for prev, row in zip(rows, rows[1:]))
    assert all(0 <= row["host"]["cpuBusyPct"] <= 100 for row in rows)
    rss = [row["residentBytes"] / 2**20 for row in rows]
    latency = [row["probeMicros"] / 1000 for row in rows]
    sources = sorted({row["power"]["source"] for row in rows})
    print(json.dumps(dict(
        samples=count, hz=round(count / elapsed, 3), idleMs=idle_gap,
        p95Ms=statistics.quantiles(latency, n=100, method="inclusive")[94],
        maxMs=max(latency), cpuPct=round(usage, 3),
        rssMiB=[min(rss), max(rss)], rssDeltaMiB=rss[-1] - rss[0],
        reconnect=[rows[-1]["seq"], resumed["seq"]], staleAndRecovered=True,
        sources=sources, idleExit=True
    ), indent=2))
    assert usage < 3 and max(rss) - min(rss) < 5 and 1.8 <= count / elapsed <= 2.1


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--binary", default=Path(os.getenv("CARGO_TARGET_DIR", "native/target")) / "debug/knotportd-rs")
    parser.add_argument("--samples", default=60, type=int)
    options = parser.parse_args()
    with TemporaryDirectory(dir="/tmp") as directory:
        measure(options.binary, Path(directory), options.samples)
