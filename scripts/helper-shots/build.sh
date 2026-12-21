#!/bin/bash
# Usage: bash scripts/helper-shots/build.sh [out dir] [theme ...]   (see README.md)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(cd "$HERE/../.." && pwd)"
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
OUT="${1:-$(mktemp -d)}"; shift || true
mkdir -p "$OUT" "$WORK/src/Components" "$WORK/home"
cp "$ROOT"/helper/*.swift "$WORK/src/"; cp "$ROOT"/helper/Components/*.swift "$WORK/src/Components/"; rm "$WORK/src/main.swift"
# The sample data is set through properties the app keeps read only.
sed -i '' 's/private(set) //' "$WORK"/src/*.swift
# No socket and no look at the real listener, so the sample state stays as set. A moved patch point stops the build.
python3 - "$WORK/src" <<'PY'
import sys
def patch(name, points):
    p = f"{sys.argv[1]}/{name}"; s = open(p).read()
    for at in points:
        assert s.count(at) == 1, f"helper-shots: patch point moved in helper/{name}: {at!r}"
        s = s.replace(at, at + "    if SHOTS { return }\n")
    open(p, "w").write(s)
patch("AppClient.swift", [
    "then handler: @escaping (AppMessage) -> Void) {  // internal for AppConfirm.swift\n",
    "  private func connect() {\n",
])
patch("StephenControl.swift", ["  func refresh() {\n"])
# Sample Mac permissions, not this Mac's (Shots.swift sets them).
p = f"{sys.argv[1]}/OnboardingSheet.swift"; s = open(p).read(); at = "func readPermissions() -> [String: Bool] {\n"
assert s.count(at) == 1, f"helper-shots: patch point moved in helper/OnboardingSheet.swift: {at!r}"
open(p, "w").write(s.replace(at, at + "  if SHOTS { return SHOTS_PERMISSIONS }\n"))
# Hover and an open editor can't happen offscreen: Shots.swift sets them.
p = f"{sys.argv[1]}/Components/ChatThread.swift"; s = open(p).read()
for v in ["hovering", "editing"]:
    at = f"@State private var {v} = false"
    assert s.count(at) == 1, f"helper-shots: patch point moved in helper/Components/ChatThread.swift: {at!r}"
    s = s.replace(at, f"@State private var {v} = SHOTS_{v.upper()}")
open(p, "w").write(s)
PY
echo 'let SHOTS = true' >> "$WORK/src/AppClient.swift"
xcrun swiftc -swift-version 5 -parse-as-library -o "$WORK/shots" $(find "$WORK/src" -name '*.swift') "$HERE/Shots.swift" \
  -framework AppKit -framework AVFoundation -framework CoreAudio -framework CoreGraphics -framework ServiceManagement -framework SwiftUI
"$WORK/shots" "$OUT" "$WORK/home" "$@"
echo "Screenshots are in $OUT"
