"""Package the committed viewer, without reading local notebooks or credentials."""
import hashlib
import io
import json
import os
import re
import subprocess
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
guides = ["PRIVACY.md", "SECURITY.md", "CONTRIBUTING.md", ".github/ISSUE_TEMPLATE/feedback.md"]
paths = [
    ".agents/plugins/marketplace.json", ".gitattributes", "plugin", "src", "scripts", "docs",
    "examples/weekly-orders.ipynb", "tests/运行验收.ipynb", "tests/*.test.mjs",
    "package.json", "package-lock.json", "tsconfig.json", "LICENSE", "NOTICE.md",
    "README.md", "README.zh-CN.md", "ROADMAP.md", "CHANGELOG.md", ".github/workflows/check.yml", *guides,
]


def git(*args):
    # Git writes ZIP timestamps in local time. Match UTC runners on every machine.
    return subprocess.check_output(["git", *args], cwd=root, env={**os.environ, "TZ": "UTC"})


commit = git("rev-parse", "HEAD").decode().strip()
if git("diff", "--name-only", commit, "--", *paths):
    raise SystemExit("Commit or set aside changes to release files before packaging.")
version = json.loads(git("show", commit + ":package.json"))["version"]
if not re.fullmatch(r"\d+\.\d+\.\d+(?:-[\w.-]+)?", version, re.ASCII):
    raise SystemExit("Invalid package version")
name = f"codex-jupyter-viewer-{version}-{commit[:12]}"
data = git("archive", "--format=zip", "--prefix=" + name + "/", commit, "--", *paths)
with zipfile.ZipFile(io.BytesIO(data)) as archive:
    if archive.testzip() is not None:
        raise SystemExit("ZIP integrity check failed")

    def read(path):
        return archive.read(name + "/" + path)

    for path in ["plugin/.codex-plugin/plugin.json", "package-lock.json"]:
        if json.loads(read(path))["version"] != version:
            raise SystemExit("Version mismatch in " + path)
    for path in ["plugin/dist/viewer.html", "plugin/dist/server.mjs"]:
        if version.encode() not in read(path):
            raise SystemExit("Rebuild and commit " + path)
    if read("plugin/dist/kernel.py") != read("src/kernel.py"):
        raise SystemExit("Rebuild and commit the Python helper")
    for path in [*guides, "LICENSE", "NOTICE.md", "README.md", "README.zh-CN.md",
                 ".agents/plugins/marketplace.json", "plugin/.mcp.json", "plugin/bin/launch.sh",
                 "plugin/dist/THIRD_PARTY_NOTICES.txt", "scripts/prepare-local.mjs",
                 "docs/install.md", "scripts/install.mjs", "scripts/check-release.mjs",
                 "scripts/verify-install.mjs", "tests/install.test.mjs",
                 "tests/运行验收.ipynb", "examples/weekly-orders.ipynb", "CHANGELOG.md"]:
        if not read(path):
            raise SystemExit("Empty file in release: " + path)
    notices = read("plugin/dist/THIRD_PARTY_NOTICES.txt")
    locked = json.loads(read("package-lock.json"))["packages"]
    for package, source in json.loads(read("docs/third-party/sources.json")).items():
        entry = locked.get("node_modules/" + package, {})
        if (entry.get("version") != source["version"] or entry.get("license") != source["spdx"]
                or entry.get("resolved") != source["archive"] or entry.get("integrity") != source["integrity"]):
            raise SystemExit("Check the license source for " + package)
        text = read("docs/third-party/" + source["supplement"])
        header = (package + " " + source["version"] + "\n").encode()
        if not text or hashlib.sha256(text).hexdigest() != source["license_sha256"] or header + text not in notices:
            raise SystemExit("Check the bundled license for " + package)

target = root / "release" / (name + ".zip")
target.parent.mkdir(exist_ok=True)
target.write_bytes(data)
checksum = hashlib.sha256(data).hexdigest() + "  " + target.name
target.with_suffix(".zip.sha256").write_bytes((checksum + "\n").encode())
print(checksum)
