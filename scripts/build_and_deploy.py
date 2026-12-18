#!/usr/bin/env python3
"""
Local Build & GitHub Pages Deploy Script for ReelView (v3-consolidated).
Builds the web mirror, optionally builds PC (.exe) and Android (.apk) clients,
publishes >95 MB PC installers to GitHub Releases (avoiding GitHub's 100 MB file limit),
bundles smaller installers into web/dist/downloads/, and pushes web/dist/ to gh-pages.
"""
import argparse
import json
import os
import shutil
import subprocess
import tempfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB_DIR = ROOT / "web"
DIST_DIR = WEB_DIR / "dist"
PC_DIR = ROOT / "clients" / "pc"
ANDROID_DIR = ROOT / "clients" / "android"

REPO_SLUG = "FoggyGoofball/reelview-spa"
REPO_URL = f"https://github.com/{REPO_SLUG}.git"
HOSTED_URL = "https://foggygoofball.github.io/reelview-spa/"
BASE_PATH = "/reelview-spa/"
RELEASE_TAG = "v3.0.0"
GH_MAX_MB = 95.0


def run(cmd: list[str], cwd: Path, env: dict | None = None, check: bool = True) -> subprocess.CompletedProcess:
    print(f"\n>>> Running: {' '.join(cmd)} (in {cwd})", flush=True)
    merged_env = os.environ.copy()
    if env:
        merged_env.update(env)
    res = subprocess.run(cmd, cwd=str(cwd), env=merged_env, shell=(os.name == "nt"))
    if check and res.returncode != 0:
        raise SystemExit(f"Command failed with exit code {res.returncode}")
    return res


def find_latest_exe() -> Path | None:
    pc_dist = PC_DIR / "dist"
    exes = sorted(pc_dist.glob("*.exe"), key=lambda p: p.stat().st_mtime, reverse=True)
    return exes[0] if exes else None


def find_latest_apk() -> Path | None:
    apk_dir = ANDROID_DIR / "app" / "build" / "outputs" / "apk" / "debug"
    apks = sorted(apk_dir.glob("*.apk"), key=lambda p: p.stat().st_mtime, reverse=True)
    return apks[0] if apks else None


def publish_exe_to_github_release(exe_path: Path) -> str:
    gh = shutil.which("gh") or r"C:\Program Files\GitHub CLI\gh.EXE"
    if not Path(gh).exists() and not shutil.which("gh"):
        raise SystemExit("GitHub CLI (gh) is required to upload >95 MB PC installers to GitHub Releases.")

    staged = Path(tempfile.gettempdir()) / "ReelView-Setup.exe"
    shutil.copy2(exe_path, staged)

    view = subprocess.run([gh, "release", "view", RELEASE_TAG, "--repo", REPO_SLUG], capture_output=True)
    if view.returncode != 0:
        run(
            [
                gh, "release", "create", RELEASE_TAG, str(staged),
                "--repo", REPO_SLUG,
                "--title", f"ReelView {RELEASE_TAG}",
                "--notes", "ReelView consolidated desktop and mobile client release.",
            ],
            cwd=ROOT,
        )
    else:
        run(
            [gh, "release", "upload", RELEASE_TAG, str(staged), "--repo", REPO_SLUG, "--clobber"],
            cwd=ROOT,
        )
    return f"https://github.com/{REPO_SLUG}/releases/download/{RELEASE_TAG}/ReelView-Setup.exe"


def package_pc_artifact(downloads_dir: Path, exe_path: Path | None) -> str | None:
    if not exe_path or not exe_path.exists():
        print("  WARNING: No .exe found in clients/pc/dist", flush=True)
        return None
    size_mb = exe_path.stat().st_size / (1024 * 1024)
    if size_mb > GH_MAX_MB:
        print(f"  {exe_path.name} is {size_mb:.1f} MB (> {GH_MAX_MB:.0f} MB); publishing via GitHub Release {RELEASE_TAG}...", flush=True)
        return publish_exe_to_github_release(exe_path)
    target = downloads_dir / "ReelView-Setup.exe"
    shutil.copy2(exe_path, target)
    print(f"  Copied {exe_path.name} ({size_mb:.1f} MB) -> {target.relative_to(DIST_DIR)}", flush=True)
    return "downloads/ReelView-Setup.exe"


def package_android_artifact(downloads_dir: Path, apk_path: Path | None) -> str | None:
    if not apk_path or not apk_path.exists():
        print("  WARNING: No .apk found in android debug outputs", flush=True)
        return None
    target = downloads_dir / "ReelView.apk"
    shutil.copy2(apk_path, target)
    size_mb = target.stat().st_size / (1024 * 1024)
    print(f"  Copied {apk_path.name} ({size_mb:.1f} MB) -> {target.relative_to(DIST_DIR)}", flush=True)
    return "downloads/ReelView.apk"


def build_web():
    print("\n=== [1] Building Web Mirror (Vite) ===", flush=True)
    run(["npm", "run", "build"], cwd=WEB_DIR, env={"VITE_BASE_URL": BASE_PATH})
    (DIST_DIR / ".nojekyll").write_text("", encoding="utf-8")
    index_html = DIST_DIR / "index.html"
    if index_html.exists():
        shutil.copy2(index_html, DIST_DIR / "404.html")


def build_pc(downloads_dir: Path) -> str | None:
    print("\n=== [2] Building PC Client (Electron) ===", flush=True)
    run(["npm", "run", "electron:make"], cwd=PC_DIR)
    return package_pc_artifact(downloads_dir, find_latest_exe())


def build_android(downloads_dir: Path) -> str | None:
    print("\n=== [3] Building Android Client (Gradle) ===", flush=True)
    gradlew = ANDROID_DIR / ("gradlew.bat" if os.name == "nt" else "gradlew")
    run([str(gradlew), "assembleDebug"], cwd=ANDROID_DIR)
    return package_android_artifact(downloads_dir, find_latest_apk())


def update_manifest(pc_url: str | None, android_url: str | None):
    manifest = {
        "version": "3.0.0",
        "updatedAt": datetime.now(timezone.utc).isoformat(),
        "webUrl": HOSTED_URL,
        "downloads": {
            "pc": pc_url,
            "android": android_url,
        },
    }
    raw = json.dumps(manifest, indent=2)
    (DIST_DIR / "version.json").write_text(raw, encoding="utf-8")
    (WEB_DIR / "public" / "version.json").write_text(raw, encoding="utf-8")
    print("\nUpdated dist/version.json & web/public/version.json", flush=True)


def push_gh_pages():
    print("\n=== [4] Pushing web/dist to gh-pages ===", flush=True)
    tmpdir = Path(tempfile.mkdtemp(prefix="reelview_ghpages_"))
    try:
        for item in DIST_DIR.iterdir():
            dst = tmpdir / item.name
            if item.is_dir():
                shutil.copytree(item, dst)
            else:
                shutil.copy2(item, dst)
        run(["git", "init", "-b", "gh-pages"], cwd=tmpdir)
        run(["git", "config", "user.name", "FoggyGoofball"], cwd=tmpdir)
        run(["git", "config", "user.email", "FoggyGoofball@users.noreply.github.com"], cwd=tmpdir)
        run(["git", "remote", "add", "origin", REPO_URL], cwd=tmpdir)
        run(["git", "add", "-A"], cwd=tmpdir)
        run(["git", "commit", "-m", f"deploy: update reelview-spa ({datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')})"], cwd=tmpdir)
        run(["git", "push", "--force", "origin", "gh-pages"], cwd=tmpdir)
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)


def main():
    parser = argparse.ArgumentParser(description="Build ReelView and deploy to GitHub Pages")
    parser.add_argument("--skip-pc", action="store_true", help="Skip Electron PC build")
    parser.add_argument("--skip-android", action="store_true", help="Skip Android APK build")
    parser.add_argument("--reuse-existing", action="store_true", help="Package existing .exe/.apk without rebuilding them")
    parser.add_argument("--skip-push", action="store_true", help="Build locally without pushing to gh-pages")
    args = parser.parse_args()

    build_web()
    downloads_dir = DIST_DIR / "downloads"
    downloads_dir.mkdir(parents=True, exist_ok=True)

    if args.reuse_existing:
        pc_url = package_pc_artifact(downloads_dir, find_latest_exe())
        android_url = package_android_artifact(downloads_dir, find_latest_apk())
    else:
        pc_url = None if args.skip_pc else build_pc(downloads_dir)
        android_url = None if args.skip_android else build_android(downloads_dir)

    update_manifest(pc_url, android_url)

    if not args.skip_push:
        push_gh_pages()
        print(f"\nDeployed successfully to {HOSTED_URL}", flush=True)


if __name__ == "__main__":
    main()
