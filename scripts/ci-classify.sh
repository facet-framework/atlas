#!/bin/sh
# Classify a change for CI: sh scripts/ci-classify.sh <base> <head>.
# Prints "docs-only" when every changed file is a Markdown file, a package.json
# whose only change is the top-level "version", or a package-lock.json whose only
# change is the root package version entries. Prints "full" for anything else,
# including an unusable revision range.
set -eu
[ "$#" -eq 2 ] || { echo "usage: ci-classify.sh <base> <head>" >&2; exit 2; }
base=$1
head=$2

full() { echo full; exit 0; }

git rev-parse -q --verify "$base^{commit}" >/dev/null 2>&1 || full
git rev-parse -q --verify "$head^{commit}" >/dev/null 2>&1 || full
files=$(git diff --name-only --no-renames -z "$base...$head" 2>/dev/null | tr '\0' '\n') || full
[ -n "$files" ] || full

# Equal after deleting the given jq path, and the file exists on both sides.
same_without() {
    expr=$1
    path=$2
    a=$(git show "$base:$path" 2>/dev/null | jq -S "$expr") || return 1
    b=$(git show "$head:$path" 2>/dev/null | jq -S "$expr") || return 1
    [ "$a" = "$b" ]
}

for f in $files; do
    case "$f" in
        *.md) ;;
        package.json | */package.json) same_without 'del(.version)' "$f" || full ;;
        package-lock.json | */package-lock.json)
            same_without 'del(.version) | del(.packages[""].version)' "$f" || full ;;
        *) full ;;
    esac
done
echo docs-only
