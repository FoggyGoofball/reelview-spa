#!/usr/bin/env python3
"""
Local Build & GitHub Pages Deploy Script for ReelView (v3-consolidated).
Builds the web mirror, optionally builds PC (.exe) and Android (.apk) clients,
bundles installers into web/dist/downloads/, and pushes web/dist/ to gh-pages.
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

REPO_URL = "https://github.com/FoggyGoofball/reelview-spa.git"
HOSTED_URL = "https://foggygoofball.github.io/reelview-spa/"
BASE_PATH = "/reelview-spa/"


def run(cmd: list[str], cwd: Path, env: dict | None = None):
    print(f"\n>>> Running: {' '.join(cmd)} (in {cwd})", flush=True)
    merged_env = os.environ.copy()
    if env:
        merged_env.update(env)
    res = subprocess.run(cmd, cwd=str(cwd), env=merged_env, shell=(os.name == "nt"))
    if res.returncode != 0:
        raise SystemExit(f"Command failed with exit code {res.returncode}")


def build_web():
    print("\n=== [1] Building Web Mirror (Vite) ===", flush=True)
    run(["npm", "run", "build"], cwd=WEB_DIR, env={"VITE_BASE_URL": BASE_PATH})
    # SPA routing support & disable Jekyll on GitHub Pages
    (DIST_DIR / ".nojekyll").write_text("", encoding="utf-8")
    index_html = DIST_DIR / "index.html"
    if index_html.exists():
        shutil.copy2(index_html, DIST_DIR / "404.html")


def build_pc(downloads_dir: Path) -> str | None:
    print("\n=== [2] Building PC Client (Electron) ===", flush=True)
    run(["npm", "run", "electron:make"], cwd=PC_DIR)
    pc_dist = PC_DIR / "dist"
    exes = sorted(pc_dist.glob("*.exe"), key=lambda p: p.stat().st_mtime, reverse=True)
    if not exes:
        print("  WARNING: No .exe found in clients/pc/dist", flush=True)
        return None
    target = downloads_dir / "ReelView-Setup.exe"
    shutil.copy2(exes[0], target)
    print(f"  Copied {exes[0].name} -> {target.relative_to(DIST_DIR)}", flush=True)
    return "downloads/ReelView-Setup.exe"


def build_android(downloads_dir: Path) -> str | None:
    print("\n=== [3] Building Android Client (Gradle) ===", flush=True)
    gradlew = ANDROID_DIR / ("gradlew.bat" if os.name == "nt" else "gradlew")
    run([str(gradlew), "assembleDebug"], cwd=ANDROID_DIR)
    apk_dir = ANDROID_DIR / "app" / "build" / "outputs" / "apk" / "debug"
    apks = sorted(apk_dir.glob("*.apk"), key=lambda p: p.stat().st_mtime, reverse=True)
    if not apks:
        print("  WARNING: No .apk found in android debug outputs", flush=True)
        return None
    target = downloads_dir / "ReelView.apk"
    shutil.copy2(apks[0], target)
    print(f"  Copied {apks[0].name} -> {target.relative_to(DIST_DIR)}", flush=True)
    return "downloads/ReelView.apk"


def update_manifest(pc_path: str | None, android_path: str | None):
    manifest = {
        "version": "3.0.0",
        "updatedAt": datetime.now(timezone.utc).isoformat(),
        "webUrl": HOSTED_URL,
        "downloads": {
            "pc": pc_path,
            "android": android_path,
        },
    }
    (DIST_DIR / "version.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print("\nUpdated dist/version.json", flush=True)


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
        run(["git", "add", "-A"], cwd=tmpdir)
        run(["git", "commit", "-m", f"deploy: {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')}"], cwd=tmpdir)
        run(["git", "remote", "add", "origin", REPO_URL], cwd=tmpdir)
        run(["git", "push", "--force", "origin", "gh-pages"], cwd=tmpdir)
        print(f"\nDeployed successfully to {HOSTED_URL}", flush=True)
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)


def main():
    parser = argparse.ArgumentParser(description="Build ReelView and deploy to GitHub Pages")
    parser.add_argument("--skip-pc", action="store_true", help="Skip Electron PC build")
    parser.add_argument("--skip-android", action="store_true", help="Skip Android APK build")
    parser.add_argument("--skip-push", action="store_true", help="Build locally without pushing to gh-pages")
    args = parser.parse_args()

    build_web()
    downloads_dir = DIST_DIR / "downloads"
    downloads_dir.mkdir(parents=True, exist_ok=True)

    pc_rel = None if args.skip_pc else build_pc(downloads_dir)
    android_rel = None if args.skip_android else build_android(downloads_dir)
    update_manifest(pc_rel, android_rel)

    if not args.skip_push:
        push_gh_pages()
    else:
        print("\nSkipped git push (--skip-push). Built files are in web/dist/.", flush=True)


if __name__ == "__main__":
    main()
