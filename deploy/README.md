# Deploy on the VPS

The app runs with Docker Compose in `/home/deploy/projects/yarin-portal`. A systemd timer deploys new
commits of the live branch (`game-v2`) by itself, every 5 minutes:

```sh
cp deploy/yarin-autodeploy.service deploy/yarin-autodeploy.timer /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now yarin-autodeploy.timer
journalctl -u yarin-autodeploy -n 50     # what the last runs did
cat /var/lib/yarin-autodeploy/bad        # a commit that failed and was rolled back (if any)
```

A manual deploy takes the same lock, so the two never run together:

```sh
flock /run/lock/yarin-autodeploy.lock sh -c 'git pull -q --ff-only && GIT_COMMIT=$(git rev-parse HEAD) docker compose up -d --build'
```

`/api/health` shows the running commit.
