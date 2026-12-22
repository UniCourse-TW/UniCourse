"""scripts/crawl-all.sh crawls the current and the next term and only fails a school on a real error.

Runs against a task-local fake `corepack` that stands in for every crawler (no school websites): FAKE_CRAWLS maps
"<slug> <term>" to ok (write the snapshot), unpublished (exit 3, TermNotPublishedError) or error (exit 1).
"""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
FAKE_COREPACK = r"""#!/usr/bin/env python3
import json, os, sys
args = sys.argv[1:]
log = os.environ["FAKE_LOG"]
with open(log, "a") as handle:
    handle.write(" ".join(args) + "\n")
directory = args[args.index("--dir") + 1]
script = args[args.index("run") + 1]
if script == "terms":
    print("115-1 115-2")
    sys.exit(0)
slug = os.path.basename(directory)
term = args[args.index("--term") + 1]
out = args[args.index("--out") + 1]
outcome = json.loads(os.environ.get("FAKE_CRAWLS", "{}")).get(f"{slug} {term}", "ok")
if outcome == "ok":
    with open(out, "w") as handle:
        json.dump({"school": slug, "term": term}, handle)
    sys.exit(0)
sys.exit(3 if outcome == "unpublished" else 1)
"""


class CrawlAll(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="crawl-all-")
        base = Path(self.tmp.name)
        self.bin = base / "bin"
        self.bin.mkdir()
        (self.bin / "corepack").write_text(FAKE_COREPACK)
        (self.bin / "corepack").chmod(0o755)
        self.out = base / "snapshots"
        self.log = base / "calls.log"
        self.log.write_text("")

    def tearDown(self):
        self.tmp.cleanup()

    def run_script(self, *args, crawls=None, extra_env=None):
        env = {"PATH": f"{self.bin}:{os.environ['PATH']}", "HOME": os.environ.get("HOME", "/tmp"),
               "SNAPSHOT_DIR": str(self.out), "FAKE_LOG": str(self.log), "FAKE_CRAWLS": json.dumps(crawls or {}),
               "CRAWL_SKIP": "ncu ntua ncku"}
        env.update(extra_env or {})
        return subprocess.run(["bash", str(ROOT / "scripts/crawl-all.sh"), *args], env=env, text=True,
                              capture_output=True, timeout=60)

    def crawled(self):
        return [line for line in self.log.read_text().splitlines() if " run crawl " in line]

    def test_crawls_current_and_next_term_and_replaces_earlier_files(self):
        self.out.mkdir()
        (self.out / "ntu.json").write_text("{}")        # single-term name of earlier versions
        (self.out / "ntu-114-2.json").write_text("{}")  # a term that is no longer crawled
        (self.out / "ntua-115-1.json").write_text("{}")  # another school's file: untouched
        (self.out / "tvc").mkdir()
        (self.out / "tvc" / "ntu-115-1.json").write_text("{}")
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("== terms 115-1 115-2", result.stdout)
        self.assertIn(", 0 failed", result.stdout)
        names = {path.name for path in self.out.iterdir() if path.is_file()}
        self.assertIn("ntu-115-1.json", names)
        self.assertIn("ntu-115-2.json", names)
        self.assertIn("nthu-115-2.json", names)
        self.assertNotIn("ntu.json", names)
        self.assertNotIn("ntu-114-2.json", names)
        self.assertIn("ntua-115-1.json", names)
        self.assertTrue((self.out / "tvc" / "ntu-115-1.json").exists())
        self.assertFalse(any(" ncu " in line or "crawlers/ncku " in line for line in self.crawled()))

    def test_an_unpublished_term_is_skipped_but_a_school_with_no_term_or_an_error_fails(self):
        result = self.run_script(crawls={
            "nthu 115-1": "unpublished",                             # the feed already moved to 115-2
            "nchu 115-1": "unpublished", "nchu 115-2": "unpublished",  # nothing at all: failure
            "ntu 115-2": "error",                                    # a real error in the next term: failure
            "fcu 115-2": "unpublished",                              # next term not out yet: fine
        })
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn("== nthu 115-1 not published", result.stdout)
        done = [line for line in result.stdout.splitlines() if line.startswith("== done")]
        self.assertEqual(len(done), 1)
        self.assertTrue(done[0].endswith(", 2 failed: nchu ntu"), done[0])
        names = {path.name for path in self.out.iterdir()}
        self.assertIn("nthu-115-2.json", names)
        self.assertNotIn("nthu-115-1.json", names)
        self.assertIn("ntu-115-1.json", names)
        self.assertNotIn("ntu-115-2.json", names)
        self.assertIn("fcu-115-1.json", names)

    def test_term_argument_and_override(self):
        result = self.run_script("--term", "114-2")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertTrue(self.crawled())
        self.assertTrue(all("--term 114-2 " in line for line in self.crawled()))
        self.assertNotIn("run terms", self.log.read_text())
        self.log.write_text("")
        result = self.run_script(extra_env={"CRAWL_TERMS": "115-2"})
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertTrue(all("--term 115-2 " in line for line in self.crawled()))

    def test_limit_is_refused(self):
        result = self.run_script("--limit", "5")
        self.assertEqual(result.returncode, 2)
        self.assertEqual(self.crawled(), [])


if __name__ == "__main__":
    unittest.main()
