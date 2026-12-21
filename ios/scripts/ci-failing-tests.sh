#!/usr/bin/env bash
# Prints every failing-test line of an xcodebuild log in full (GRE-9427).
# ios.yml prints this before its `tail -300` summary, which can cut off the
# failures of a long run. scripts/greatstone-flaky-tests.mjs reads these lines.
#   Swift Testing: "✘ Test name() recorded an issue at File.swift:12:5: ..."
#                  "✘ Test name() failed after 1.2 seconds with 1 issue."
#                  (xcodebuild may print 􀢄 in place of ✘)
#   XCTest:        "File.swift:12: error: -[Tests.Case testName] : ..."
#                  "Test Case '-[Tests.Case testName]' failed (0.1 seconds)."
# Usage: ios/scripts/ci-failing-tests.sh build/xcodebuild.log
log="${1:?usage: ci-failing-tests.sh <xcodebuild.log>}"
echo "=== Failing tests (every line) ==="
grep -E "(✘|􀢄) Test |error: -\[|Test Case '.*' failed" "$log" || echo "(no failing-test lines)"
echo "=== End of failing tests ==="
