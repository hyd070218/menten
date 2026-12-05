"""Prepare the embedded Windows interpreter and locked dependency wheels."""
import hashlib
import shutil
import subprocess
import sys
import urllib.request
import zipfile
from pathlib import Path

dest, cache = map(Path, sys.argv[1:3])
cache.mkdir(parents=True, exist_ok=True)
dest.mkdir(parents=True, exist_ok=True)
archive = cache / "runtime.zip"
digest = "1ec066fb61ba5e8c73e29e048cd07c26850f74585e3a116005135b31b8004890"
if not archive.exists() or hashlib.sha256(archive.read_bytes()).hexdigest() != digest:
    urllib.request.urlretrieve("https://www.python.org/ftp/python/3.13.11/python-3.13.11-embed-amd64.zip", archive)
if hashlib.sha256(archive.read_bytes()).hexdigest() != digest:
    raise RuntimeError("Python runtime checksum mismatch")
with zipfile.ZipFile(archive) as z:
    z.extractall(dest)
required = Path(__file__).with_name("edge-requirements.txt")
wheels = cache / "wheels"
wheels.mkdir(exist_ok=True)
subprocess.run([sys.executable, "-m", "pip", "download", "--disable-pip-version-check", "--quiet",
                "--dest", str(wheels), "--only-binary=:all:", "--platform", "win_amd64",
                "--python-version", "3.13", "--implementation", "cp", "--abi", "cp313",
                "-r", str(required)], check=True)
packages = dest / "Lib" / "site-packages"
for line in required.read_text().splitlines():
    package, version = line.split("==")
    prefix = package.lower().replace("-", "_") + "-" + version + "-"
    matches = [p for p in wheels.glob("*.whl") if p.name.lower().startswith(prefix)]
    if len(matches) != 1:
        raise RuntimeError(f"Expected one Windows wheel for {line}")
    with zipfile.ZipFile(matches[0]) as z:
        z.extractall(packages)
        for name in z.namelist():
            if ".data/purelib/" in name or ".data/platlib/" in name:
                raise RuntimeError(f"Wheel needs installer relocation: {name}")
(dest / "python313._pth").write_bytes(b"python313.zip\r\n.\r\nLib/site-packages\r\n")
