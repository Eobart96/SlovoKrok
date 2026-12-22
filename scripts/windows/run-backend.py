"""Run the backend with the venv's base interpreter and installed packages."""

from pathlib import Path
import runpy
import site
import sys


project = Path(__file__).resolve().parents[2]
backend = project / "backend"
packages = backend / ".venv" / "Lib" / "site-packages"
if not packages.is_dir():
    raise SystemExit("Backend dependencies are missing; run setup-backend.cmd.")
sys.path.insert(0, str(backend))
site.addsitedir(str(packages))
# Keep the project's pinned dependencies ahead of global Python packages.
sys.path.remove(str(packages))
sys.path.insert(1, str(packages))

if __name__ == "__main__":
    sys.argv = ["uvicorn", *sys.argv[1:]]
    runpy.run_module("uvicorn", run_name="__main__")
