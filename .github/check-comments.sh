#!/usr/bin/env bash
# Comments end up in the published CSS and source maps, so ids from a private tracker
# (P10:, Task 10.7a, M23:) and names of review notes must not be in them.
# Run from the root of the repository: bash .github/check-comments.sh
found=$(grep -rnE --exclude-dir={node_modules,dist,.turbo} \
  '\b[PLHMC][0-9]+([:/]| \()|[Tt]ask[ -][0-9]+\.[0-9]|[Pp]hase [0-9]|[Rr]eview fix|-(review|report)\.md' \
  packages tests)
status=$?
# 1 means no match. Anything above is a failure of grep itself, such as a missing folder.
if [ "$status" -eq 1 ]; then exit 0; fi
echo "$found"
echo "::error::found an internal ticket id in a comment"
exit 1
