"""Refresh jobs run explicit, local images and keep non-snapshot JSON out of the ingest directories.

Daemon-free: Compose renders the configuration without a daemon, and deploy/ensure-images.sh runs against a
task-local fake `docker` that records its calls.
"""
import json
import os
from pathlib import Path
import shlex
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
JOBS = ("crawl", "ingest", "crawl-tvc", "ingest-tvc")
UNITS = {"unicourse-refresh.service": ("crawl", "ingest"),
         "unicourse-refresh-tvc.service": ("crawl-tvc", "ingest-tvc")}


def render(extra=""):
    env = {name: os.environ[name] for name in ("PATH", "HOME", "TMPDIR", "DOCKER_CONFIG")
           if name in os.environ}
    env["DOCKER_HOST"] = "unix:///nonexistent/test-only.sock"
    with tempfile.TemporaryDirectory(prefix="compose-config-") as directory:
        env_file = Path(directory) / "synthetic.env"
        env_file.write_text("UNICOURSE_DB_PASSWORD=synthetic-not-a-secret\n"
                            "UNICOURSE_TAG=release-synthetic\n"
                            "UNICOURSE_HOST=synthetic.invalid\n" + extra)
        result = subprocess.run(
            ["docker", "compose", "-f", str(ROOT / "deploy/compose.yaml"),
             "--env-file", str(env_file), "--profile", "jobs", "config", "--format", "json"],
            env=env, text=True, capture_output=True, timeout=15)
    if result.returncode or result.stderr:
        raise AssertionError(f"Compose config exited {result.returncode}: {result.stderr}")
    return json.loads(result.stdout)["services"]


class ComposeContract(unittest.TestCase):
    def test_jobs_never_pull(self):
        services = render()
        for name in JOBS:
            with self.subTest(service=name):
                self.assertEqual(services[name].get("pull_policy"), "never")

    def test_ingest_runs_the_serving_api_image(self):
        services = render("UNICOURSE_CRAWL_TAG=crawl-synthetic\n")
        for name in ("ingest", "ingest-tvc"):
            with self.subTest(service=name):
                self.assertEqual(services[name]["image"], services["api"]["image"])
                self.assertEqual(services[name]["image"], "unicourse-api:release-synthetic")

    def test_crawl_tag_is_independent_and_defaults_to_release_tag(self):
        pinned = render("UNICOURSE_CRAWL_TAG=crawl-synthetic\n")
        default = render()
        for name in ("crawl", "crawl-tvc"):
            with self.subTest(service=name):
                self.assertEqual(pinned[name]["image"], "unicourse-crawl:crawl-synthetic")
                self.assertEqual(default[name]["image"], "unicourse-crawl:release-synthetic")

    def test_tvc_report_is_not_imported_as_a_snapshot(self):
        services = render()
        command = services["crawl-tvc"]["command"]
        report = Path(command[command.index("--report") + 1])
        ingested = set()
        for name in ("ingest", "ingest-tvc"):
            ingested.update(Path(argument) for argument in services[name]["command"][1:])
        # unicourse-ingest reads only the *.json directly inside a directory argument.
        self.assertNotIn(report.parent, ingested)
        self.assertEqual(report.suffix, ".json")


class ComposeImageListing(unittest.TestCase):
    def test_config_images_lists_only_the_named_services_and_dependencies(self):
        # ensure-images.sh relies on this real Compose behaviour; its fake docker below cannot cover it.
        env = {name: os.environ[name] for name in ("PATH", "HOME", "TMPDIR", "DOCKER_CONFIG")
               if name in os.environ}
        env["DOCKER_HOST"] = "unix:///nonexistent/test-only.sock"
        with tempfile.TemporaryDirectory(prefix="compose-images-") as directory:
            env_file = Path(directory) / "synthetic.env"
            env_file.write_text("UNICOURSE_DB_PASSWORD=synthetic-not-a-secret\n"
                                "UNICOURSE_TAG=release-synthetic\nUNICOURSE_CRAWL_TAG=crawl-synthetic\n")
            result = subprocess.run(
                ["docker", "compose", "-f", str(ROOT / "deploy/compose.yaml"), "--env-file", str(env_file),
                 "--profile", "jobs", "config", "--images", "crawl", "ingest"],
                env=env, text=True, capture_output=True, timeout=15)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(set(result.stdout.split()),
                         {"unicourse-crawl:crawl-synthetic", "unicourse-api:release-synthetic", "postgres:17-alpine"})


class UnitContract(unittest.TestCase):
    def test_units_check_images_of_exactly_the_services_they_run(self):
        for unit, services in UNITS.items():
            with self.subTest(unit=unit):
                lines = (ROOT / "deploy/systemd" / unit).read_text().splitlines()
                pre = [line.split("=", 1)[1] for line in lines if line.startswith("ExecStartPre=")]
                self.assertEqual(pre, ["/bin/bash ensure-images.sh " + " ".join(services)])
                start = next(line for line in lines if line.startswith("ExecStart="))
                script = shlex.split(start.split("=", 1)[1])[-1]
                run = [command.split()[-1] for command in script.split(";")]
                self.assertEqual(tuple(run), services)


class DockerCleanupContract(unittest.TestCase):
    def test_cleanup_keeps_tagged_images_and_volumes(self):
        unit = (ROOT / "deploy/systemd/docker-cleanup.service").read_text()
        start = [line.split("=", 1)[1] for line in unit.splitlines() if line.startswith("ExecStart=")]
        self.assertEqual(len(start), 1)
        script = shlex.split(start[0])[-1].replace("$$", "$")
        commands = [part.split("||")[0].split() for part in script.split(";") if "docker" in part]
        self.assertEqual(commands, [["docker", "container", "prune", "-f"],
                                    ["docker", "image", "prune", "-f"],
                                    ["docker", "builder", "prune", "-f", "--filter", "until=168h"]])
        for words in commands:
            self.assertNotIn("--all", words)
            self.assertNotIn("-a", words)

    def test_cleanup_reports_failure_after_running_every_step(self):
        unit = (ROOT / "deploy/systemd/docker-cleanup.service").read_text()
        script = shlex.split(next(line for line in unit.splitlines()
                                  if line.startswith("ExecStart=")).split("=", 1)[1])[-1].replace("$$", "$")
        with tempfile.TemporaryDirectory(prefix="docker-cleanup-") as directory:
            calls = Path(directory) / "calls"
            fake = Path(directory) / "docker"
            fake.write_text(f"#!/bin/sh\necho \"$*\" >> {calls}\n[ \"$1\" = image ] && exit 1\nexit 0\n")
            fake.chmod(0o700)
            result = subprocess.run(["/bin/bash", "-c", script], capture_output=True, text=True, timeout=10,
                                    env={**os.environ, "PATH": f"{directory}:{os.environ['PATH']}"})
            self.assertEqual(result.returncode, 1)
            self.assertEqual(len(calls.read_text().splitlines()), 3)


FAKE_DOCKER = r"""#!/usr/bin/python3
import json, os, pathlib, sys
args = sys.argv[1:]
state = pathlib.Path(os.environ['FIXTURE_STATE'])
present = set(json.loads(state.read_text()))
with open(os.environ['FIXTURE_CALLS'], 'a') as calls:
    calls.write(json.dumps(args) + '\n')
if args[0] == 'compose':
    assert args[1:5] == ['--env-file', os.environ['UNICOURSE_ENV_FILE'], '--profile', 'jobs'], args
    assert args[5:7] == ['config', '--images'], args
    print(os.environ['FIXTURE_LISTED'])
elif args[:2] == ['image', 'inspect']:
    sys.exit(0 if args[2] in present else 1)
elif args[:2] == ['load', '-i']:
    present.add(pathlib.Path(args[2]).read_text().strip())
    state.write_text(json.dumps(sorted(present)))
else:
    sys.exit(99)
"""


class EnsureImages(unittest.TestCase):
    def run_script(self, listed, present=(), archives=None, services=("crawl", "ingest")):
        directory = tempfile.TemporaryDirectory(prefix="ensure-images-")
        self.addCleanup(directory.cleanup)
        path = Path(directory.name)
        (path / "bin").mkdir()
        (path / "bin/docker").write_text(FAKE_DOCKER)
        (path / "bin/docker").chmod(0o700)
        (path / "images").mkdir()
        for name, image in (archives or {}).items():
            (path / "images" / name).write_text(image)
        state = path / "state.json"
        state.write_text(json.dumps(sorted(present)))
        calls = path / "calls.jsonl"
        calls.touch()
        result = subprocess.run(
            ["/bin/bash", str(ROOT / "deploy/ensure-images.sh"), *services],
            env={**os.environ, "PATH": f"{path / 'bin'}:{os.environ['PATH']}",
                 "UNICOURSE_ENV_FILE": str(path / "compose.env"),
                 "UNICOURSE_IMAGE_DIR": str(path / "images"),
                 "FIXTURE_STATE": str(state), "FIXTURE_CALLS": str(calls),
                 "FIXTURE_LISTED": "\n".join(listed)},
            capture_output=True, text=True, timeout=15)
        made = [json.loads(line) for line in calls.read_text().splitlines()]
        return result, made, set(json.loads(state.read_text()))

    LISTED = ("unicourse-crawl:crawl-a", "postgres:17-alpine", "unicourse-api:release-b")

    def test_present_images_pass_without_loading(self):
        result, calls, _ = self.run_script(self.LISTED, present={"unicourse-crawl:crawl-a", "unicourse-api:release-b"})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(calls[0][:5], ["compose", "--env-file", calls[0][2], "--profile", "jobs"])
        self.assertEqual(calls[0][5:], ["config", "--images", "crawl", "ingest"])
        self.assertFalse([call for call in calls if call[0] == "load"])
        # Dependencies such as postgres are not ours to check or restore.
        self.assertFalse([call for call in calls if "postgres:17-alpine" in call])

    def test_pruned_image_is_restored_from_its_archive(self):
        result, calls, present = self.run_script(
            self.LISTED, present={"unicourse-api:release-b"},
            archives={"unicourse-crawl_crawl-a.tar": "unicourse-crawl:crawl-a"})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("restored unicourse-crawl:crawl-a", result.stdout)
        self.assertIn("unicourse-crawl:crawl-a", present)
        self.assertEqual([call[:2] for call in calls if call[0] == "load"], [["load", "-i"]])

    def test_missing_image_without_archive_fails(self):
        result, _, _ = self.run_script(self.LISTED, present={"unicourse-crawl:crawl-a"})
        self.assertEqual(result.returncode, 1)
        self.assertIn("unicourse-api:release-b is missing", result.stderr)

    def test_archive_with_another_image_does_not_count(self):
        result, _, _ = self.run_script(
            self.LISTED, present={"unicourse-api:release-b"},
            archives={"unicourse-crawl_crawl-a.tar": "unicourse-crawl:something-else"})
        self.assertEqual(result.returncode, 1)
        self.assertIn("unicourse-crawl:crawl-a is missing", result.stderr)

    def test_latest_is_refused_even_when_present(self):
        result, calls, _ = self.run_script(("unicourse-api:latest",), present={"unicourse-api:latest"})
        self.assertEqual(result.returncode, 1)
        self.assertIn("no explicit tag", result.stderr)
        self.assertFalse([call for call in calls if call[:2] == ["image", "inspect"]])

    def test_requires_services(self):
        result, calls, _ = self.run_script(self.LISTED, services=())
        self.assertEqual(result.returncode, 2)
        self.assertEqual(calls, [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
