# Weekly wiki sync on the owner's machine

strinova.org answers GitHub's runners with HTTP 403, so the weekly sync runs here as a
systemd user timer (Mondays 10:17 local time; a missed Monday runs at the next start).
It needs `wrangler login` on this machine and SSH access to the GitHub repo.

Install (from the repo root): the service runs in its own clone, which it moves to
origin/main itself.

```bash
git clone git@github.com:hongphucle1010/CelestiaGoonerBot.git ~/.local/share/celestia-wiki-sync
cp workers/celestia/systemd/celestia-wiki-sync.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now celestia-wiki-sync.timer
```

If Node is not at `~/.nvm/versions/node/v24.15.0`, fix `PATH` in the copied service.

Check: `systemctl --user list-timers celestia-wiki-sync.timer`, logs:
`journalctl --user -u celestia-wiki-sync -n 50`. Run now: `systemctl --user start
celestia-wiki-sync`. The service moves that clone to origin/main itself, so edit code
elsewhere.
