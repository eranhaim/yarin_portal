#!/usr/bin/env bash
# Deploys new commits of the live branch on the VPS. A systemd timer runs it every few minutes
# (deploy/yarin-autodeploy.service + .timer). The daily fix agent only pushes to GitHub; this script
# brings its commits (and every other push) to the server.
#
# - One run at a time (flock). Manual deploys should take the same lock.
# - Fast-forward only. A history rewrite on GitHub stops the script; a person must look.
# - After the build it waits for /api/health to answer with the new commit. If the build fails or the
#   health check does not pass, it goes back to the last good commit and remembers the bad one, so the
#   timer does not try it again and again. A newer commit on GitHub is tried as usual.
set -euo pipefail

DIR=${DIR:-/home/deploy/projects/yarin-portal}
BRANCH=${BRANCH:-game-v2}
STATE=${STATE:-/var/lib/yarin-autodeploy}
LOCK=${LOCK:-/run/lock/yarin-autodeploy.lock}

mkdir -p "$STATE"
exec 9>"$LOCK"
flock -n 9 || exit 0

cd "$DIR"
git fetch -q origin "$BRANCH"
current=$(git rev-parse HEAD)
target=$(git rev-parse "origin/$BRANCH")
[ "$current" = "$target" ] && exit 0
if [ "$(cat "$STATE/bad" 2>/dev/null)" = "$target" ]; then exit 0; fi
if ! git merge-base --is-ancestor "$current" "$target"; then
  echo "origin/$BRANCH is not a fast-forward of $current; not deploying" >&2
  exit 1
fi

port=$(grep -E '^WEB_PORT=' .env | tail -1 | cut -d= -f2)
port=${port:-8096}

healthy() {
  for _ in $(seq 1 30); do
    if curl -fsS --max-time 5 "http://127.0.0.1:$port/api/health" | grep -q "\"commit\":\"$1\""; then return 0; fi
    sleep 4
  done
  return 1
}

echo "deploying $current -> $target"
git merge -q --ff-only "$target"
if GIT_COMMIT=$target docker compose up -d --build && healthy "$target"; then
  echo "$target" > "$STATE/good"
  rm -f "$STATE/bad"
  docker image prune -f --filter label=com.docker.compose.project=yarin-portal >/dev/null || true
  echo "deployed $target"
  exit 0
fi

echo "deploy of $target failed; going back to $current" >&2
echo "$target" > "$STATE/bad"
git reset -q --hard "$current"
GIT_COMMIT=$current docker compose up -d --build || true
exit 1
