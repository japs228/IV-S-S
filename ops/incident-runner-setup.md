# Running the incident pull on an always-on computer

The portal refuses GitHub's own servers (HTTP 502), so the daily pull runs on
a computer you own that stays on, through a GitHub "self-hosted runner". The
runner only picks up jobs labelled `incident-pull`, which is just this one.

## One-time setup (Mac)

1. Make sure Python 3 is installed: in Terminal, `python3 --version`.
   If it's missing, install it from python.org.
2. On GitHub, open the repo's **Settings → Actions → Runners → New
   self-hosted runner**, choose **macOS**, and run the commands it shows, in
   Terminal, one at a time.
   - When `./config.sh` asks for **additional labels**, type `incident-pull`.
   - Accept the defaults for everything else.
3. Make it start on its own, even after a restart:
   `./svc.sh install` then `./svc.sh start` (in the same runner folder).
4. Keep the computer awake at 5 AM: **System Settings → Energy** (or
   Battery → Options) → turn on **Prevent automatic sleeping when the display
   is off**, and keep it plugged in.
5. Protect your computer: this repo is public, so in **Settings → Actions →
   General → Fork pull request workflows**, choose **Require approval for all
   external contributors**. Never approve a workflow run from someone you
   don't know.
6. Test it: **Actions → Daily incident pull → Run workflow**.

The first run installs Playwright and Chromium into `~/.ivss-incident-pull`
and `~/Library/Caches/ms-playwright` (a few minutes); later runs reuse them.

## If the computer was off

GitHub keeps a queued job for up to 24 hours and runs it as soon as the
runner is back. Every pull recounts everything, so nothing is missed.
