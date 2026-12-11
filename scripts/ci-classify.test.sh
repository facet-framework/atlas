#!/bin/sh
# Real Git commits in a scratch repository exercise the CI classifier.
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/atlas-ci-classify.XXXXXX")
trap 'rm -r "$work"' EXIT
trap 'exit 1' HUP INT TERM
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
export GIT_AUTHOR_NAME=Fixture GIT_AUTHOR_EMAIL=fixture@example.invalid
export GIT_COMMITTER_NAME=Fixture GIT_COMMITTER_EMAIL=fixture@example.invalid

repo="$work/repo"
mkdir -p "$repo/frontend" "$repo/backend"
git -C "$repo" init -q -b main
cat > "$repo/frontend/package.json" <<'JSON'
{"name":"x","version":"1.0.0","dependencies":{"a":"1.0.0"}}
JSON
cat > "$repo/frontend/package-lock.json" <<'JSON'
{"name":"x","version":"1.0.0","packages":{"":{"name":"x","version":"1.0.0"},"node_modules/a":{"version":"1.0.0"}}}
JSON
echo '# readme' > "$repo/README.md"
echo 'package main' > "$repo/backend/main.go"
git -C "$repo" add .
git -C "$repo" commit -qm base
base=$(git -C "$repo" rev-parse HEAD)

failures=0
# expect <label> <expected> <command that edits the tree>
expect() {
    label=$1
    want=$2
    shift 2
    git -C "$repo" reset -q --hard "$base"
    (cd "$repo" && "$@")
    git -C "$repo" add -A
    git -C "$repo" commit -qm change
    got=$(cd "$repo" && sh "$root/scripts/ci-classify.sh" "$base" HEAD)
    if [ "$got" = "$want" ]; then
        echo "ok   $label: $got"
    else
        echo "FAIL $label: want $want, got $got"
        failures=$((failures + 1))
    fi
}

md_only() { echo 'more' >> README.md; echo '# c' > CHANGELOG.md; }
pkg_version() { sed -i 's/"version":"1.0.0","dep/"version":"1.0.1","dep/' frontend/package.json; }
pkg_dep() { sed -i 's/"a":"1.0.0"/"a":"2.0.0"/' frontend/package.json; }
md_and_go() { echo more >> README.md; echo '// c' >> backend/main.go; }
lock_version() {
    sed -i 's/"version":"1.0.0","packages":{"":{"name":"x","version":"1.0.0"}/"version":"1.0.1","packages":{"":{"name":"x","version":"1.0.1"}/' frontend/package-lock.json
}
lock_dep() { sed -i 's/"node_modules\/a":{"version":"1.0.0"}/"node_modules\/a":{"version":"2.0.0"}/' frontend/package-lock.json; }
pkg_version_and_lock() { pkg_version; lock_version; }
pkg_deleted() { rm frontend/package.json; }

expect "md only" docs-only md_only
expect "package.json version only" docs-only pkg_version
expect "package.json dependency change" full pkg_dep
expect "md and go" full md_and_go
expect "lockfile version only" docs-only lock_version
expect "lockfile dependency change" full lock_dep
expect "package.json and lockfile version" docs-only pkg_version_and_lock
expect "package.json deleted" full pkg_deleted

git -C "$repo" reset -q --hard "$base"
got=$(cd "$repo" && sh "$root/scripts/ci-classify.sh" 0000000000000000000000000000000000000000 HEAD)
[ "$got" = full ] || { echo "FAIL unknown base: $got"; failures=$((failures + 1)); }
got=$(cd "$repo" && sh "$root/scripts/ci-classify.sh" "$base" HEAD)
[ "$got" = full ] || { echo "FAIL empty diff: $got"; failures=$((failures + 1)); }

[ "$failures" -eq 0 ]
