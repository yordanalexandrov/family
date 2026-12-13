#!/bin/sh
# docs/conventions.md → "Definition of done": a README with an `## Interface` section names every function, const and
# class that the .ts/.tsx files beside it export (types and specs aside), so the list never falls behind the code.
# Usage: check-readme-exports.sh [repo root, default .]
set -eu

root=${1:-.}
missing=$(find "$root/apps" "$root/packages" -name node_modules -prune -o -name README.md -print | sort | while read -r readme; do
  grep -q '^## Interface' "$readme" || continue
  for file in "$(dirname "$readme")"/*.ts "$(dirname "$readme")"/*.tsx; do
    case $file in *'*'* | *.spec.ts | *.spec.tsx) continue ;; esac
    sed -nE 's/^export (async )?(function|const|class) ([A-Za-z0-9_]+).*/\3/p' "$file" | while read -r name; do
      grep -qw -- "$name" "$readme" || echo "$readme: $(basename "$file"):$name"
    done
  done
done)

if [ -n "$missing" ]; then
  echo "::error::exports missing from the Interface section of their README"
  printf '%s\n' "$missing"
  exit 1
fi
