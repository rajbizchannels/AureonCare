# GTM stack rebuild runbook (Windows + WSL2)

Sanitised. Replace every `<placeholder>` with your own value. Never store real passwords or API keys in this file, in the repo, or in shell history. Keep them in a password manager and in n8n / Twenty / Listmonk credentials.

Stack: Twenty (CRM) · Listmonk (email) · n8n (workflows) · LeadOcean MCP (data).
Runtime: all services run inside WSL Ubuntu. The WSL virtual disk and every cache live on D:.

## Known constraints (from the last rebuild)

| Symptom | Cause | Rule |
|---|---|---|
| `EPERM chmod` during `yarn install` | `/mnt/d` does not support Linux file modes | Never install `node_modules` on `/mnt/d`. Source and installs stay under `~/gtm`. |
| `Cannot find module .../node_modules/...` from `/mnt/c/...` | Windows npm on PATH | `appendWindowsPath = false` in `/etc/wsl.conf` |
| `corepack: command not found` on Node 26 | Node 25+ no longer bundles Corepack | Install Corepack from npm: `npm i -g corepack` |
| `No matching version found for yarn@4` | `yarn@4` is not an npm tag | Use Corepack, which reads `packageManager` from the repo |
| `Usage Error: must be run from a project folder` | Yarn 4 `config set` is project-scoped | Add `-H` for global settings |
| n8n: "not supported by Node 22.20.0, needs >=24" | n8n version requirement | n8n runs on Node 24, Twenty on Node 26.5.1 |
| `Cannot find module '.../setup-db.js'` | Server not built | Run `yarn nx build twenty-server` first |
| `Cannot find module 'packages/vite/bin/vite.js'` | `npx vite` resolving wrongly on Windows | Build in WSL; or run `yarn vite build` inside each package |
| `Nx Daemon was not able to compute the project graph` | Stale Nx workspace data | `yarn nx reset`; set `NX_DAEMON=false` if it recurs |
| `connection refused 127.0.0.1:5432` after restart | WSL does not start services at login | Start Postgres and Redis at each WSL start (section 9) |
| `password authentication failed` | Role password differs from `.env` | Use `ALTER USER`, then match `.env`; avoid special characters |
| `bun: not found` / `unzip is required` | Listmonk UI build needs Bun and unzip | Install `unzip` before Bun |
| Twenty `twenty-shared` bundler error (`?source module ... can only import its own files`) | Upstream build at the pinned commit on Windows paths | Build in WSL. If it persists, pick a released tag instead of a commit. |

## 0. Decide the layout

```
D:\marketingtools\
  wsl\                  WSL virtual disk (ext4.vhdx). Everything Linux lives here.
  npm-cache\            npm cache (mirrored in WSL config)
  yarn-cache\           yarn cache (mirrored in WSL config)
  docs\gtm\             spec and runbook copies
  n8n-workflows\        exported workflow JSON
  exports\              LeadOcean exports (no secrets)
  backups\              pg_dump files
```

Windows itself still installs under `C:\Program Files\WSL` and uses `%TEMP%` on C:. Those cannot move.

## 1. Back up and clean (PowerShell)

```powershell
$stamp = Get-Date -Format yyyyMMdd
if (Test-Path D:\marketingtools) { Move-Item D:\marketingtools D:\marketingtools-backup-$stamp }
$root = "D:\marketingtools"
"wsl","npm-cache","yarn-cache","docs\gtm","n8n-workflows","exports","backups" | ForEach-Object {
  New-Item -ItemType Directory -Force "$root\$_" | Out-Null
}
```

Delete `D:\marketingtools-backup-*` only after you have checked it.

## 2. Install Ubuntu on D: (PowerShell)

```powershell
wsl --list -v
wsl --unregister Ubuntu          # destructive: removes the existing Linux disk
wsl --update
wsl --install -d Ubuntu --location "D:\marketingtools\wsl"
Get-ChildItem D:\marketingtools\wsl -Recurse -Filter ext4.vhdx
```

Create the Linux user when Ubuntu opens. Use `<linux-user>` below.

## 3. Stop Windows PATH leaking into WSL (Ubuntu)

```bash
sudo tee /etc/wsl.conf >/dev/null <<'EOF'
[interop]
appendWindowsPath = false
EOF
```

Then in PowerShell: `wsl --shutdown`, reopen Ubuntu, and check:

```bash
which -a npm      # must start with /home/<linux-user>/.nvm
echo $HOME        # must be /home/<linux-user>
```

## 4. Install base tools (Ubuntu)

```bash
sudo apt update && sudo apt install -y curl git unzip build-essential postgresql redis-server
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
source ~/.bashrc
nvm install 26.5.1      # Twenty and Listmonk builds
nvm install 24          # n8n
curl -fsSL https://bun.sh/install | bash
source ~/.bashrc
```

Go for Listmonk (use the version from its `go.mod`):

```bash
cd /tmp
wget https://go.dev/dl/go1.24.7.linux-amd64.tar.gz
sudo rm -rf /usr/local/go
sudo tar -C /usr/local -xzf go1.24.7.linux-amd64.tar.gz
echo 'export PATH=$PATH:/usr/local/go/bin:$HOME/go/bin' >> ~/.bashrc
source ~/.bashrc
```

## 5. Caches on D: and Yarn (Node 26.5.1)

```bash
nvm use 26.5.1
npm config set cache /mnt/d/marketingtools/npm-cache
npm install -g corepack@latest
corepack enable
yarn config set -H cacheFolder /mnt/d/marketingtools/yarn-cache
yarn -v        # 4.x expected
```

If `yarn -v` shows 1.x, run `corepack prepare yarn@4 --activate` from inside the repo folder.

If an EPERM appears on a cache path, move that cache back under `~/.cache` and keep everything else as is.

## 6. Clone sources (inside WSL, not /mnt)

```bash
mkdir -p ~/gtm && cd ~/gtm
git clone https://github.com/twentyhq/twenty.git
git -C twenty checkout <twenty-commit-or-tag>        # last working: efc9e86
git clone https://github.com/knadh/listmonk.git
git -C listmonk checkout <listmonk-tag>               # pin a release tag
git clone https://github.com/rajbizchannels/AureonCare.git   # for docs/gtm
```

## 7. Databases

```bash
sudo service postgresql start
sudo service redis-server start
sudo -u postgres psql -c "CREATE USER twenty WITH PASSWORD '<twenty-db-password>';"
sudo -u postgres psql -c "CREATE DATABASE twenty OWNER twenty;"
sudo -u postgres psql -c "CREATE USER listmonk WITH PASSWORD '<listmonk-db-password>';"
sudo -u postgres psql -c "CREATE DATABASE listmonk OWNER listmonk;"
PGPASSWORD='<twenty-db-password>' psql -h localhost -U twenty -d twenty -c "select 1;"
```

The last command must print `1`. If it fails with "password authentication failed", run `ALTER USER` again with the same value you put in `.env`.

## 8. Deploy Twenty (Node 26.5.1)

```bash
nvm use 26.5.1
cd ~/gtm/twenty
yarn install
cp packages/twenty-server/.env.example packages/twenty-server/.env
```

Edit `packages/twenty-server/.env`:

- `PG_DATABASE_URL=postgres://twenty:<twenty-db-password>@localhost:5432/twenty`
- `REDIS_URL=redis://localhost:6379`
- `APP_SECRET=<output of: openssl rand -base64 32>`

Build and initialise:

```bash
NX_NO_CLOUD=true yarn nx build twenty-server --skip-nx-cache
ls packages/twenty-server/dist/database/scripts/setup-db.js     # must exist
yarn workspace twenty-server database:init:prod
```

If the build reports missing `twenty-shared` or `twenty-ui` output, build them first inside WSL:

```bash
cd ~/gtm/twenty/packages/twenty-shared && yarn vite build
cd ~/gtm/twenty/packages/twenty-ui && yarn vite build
cd ~/gtm/twenty && NX_NO_CLOUD=true yarn nx build twenty-server --skip-nx-cache --excludeTaskDependencies
```

If `nx` reports a daemon error: `NX_DAEMON=false` and `yarn nx reset`.

Run three terminals:

```bash
cd ~/gtm/twenty/packages/twenty-server && yarn start:prod      # API, port 3000
cd ~/gtm/twenty/packages/twenty-server && yarn worker:prod     # worker
cd ~/gtm/twenty && NX_NO_CLOUD=true npx nx start twenty-front  # UI, port 3001
```

Then open `http://localhost:3001`, create the workspace, and create an API key for n8n under Settings → APIs & Webhooks. Store it in a password manager.

## 9. Deploy Listmonk

```bash
cd ~/gtm/listmonk
make build-frontend        # needs bun + unzip
ls static/admin/dist | head
make build
./listmonk --new-config
nano config.toml
```

`config.toml`:
- `[db]`: `host = "localhost"`, `port = 5432`, `user = "listmonk"`, `password = "<listmonk-db-password>"`, `database = "listmonk"`
- `[app]`: `address = "0.0.0.0:9000"`

```bash
./listmonk --install
./listmonk
```

Open `http://localhost:9000`, create the admin user. Then:
- Settings → General: sender identity and postal address (required for US footers)
- Settings → Privacy: double opt-in and unsubscribe handler on
- Settings → SMTP: sending server
- Admin → Users: API user `n8n` with a list/subscriber role; generate its token
- Lists: one per market and specialty (spec §7), consent lists set to double opt-in

## 10. Deploy n8n (Node 24, project folder, not global)

```bash
nvm use 24
mkdir -p ~/gtm/n8n && cd ~/gtm/n8n
npm init -y
npm install n8n@latest
./node_modules/.bin/n8n --version
./node_modules/.bin/n8n start
```

Open `http://localhost:5678` and create the owner account. Run n8n from this folder, not from a global install, so no shim points at Windows.

Credentials in n8n:
- **Twenty GTM** — Header Auth: `Authorization` = `Bearer <twenty-api-key>`; base `http://localhost:3000`
- **Listmonk GTM** — Basic Auth: user `n8n`, password = API token; base `http://localhost:9000`

## 11. Start after a restart (every session)

WSL does not start services at login. Run this first:

```bash
sudo service postgresql start
sudo service redis-server start
pg_isready -h localhost -p 5432
```

Optional: allow these two commands without a password (`sudo visudo`):

```
<linux-user> ALL=(root) NOPASSWD: /usr/sbin/service postgresql start, /usr/sbin/service redis-server start
```

Then start the apps:

```bash
cd ~/gtm/listmonk && ./listmonk
cd ~/gtm/twenty/packages/twenty-server && yarn start:prod
cd ~/gtm/twenty/packages/twenty-server && yarn worker:prod
cd ~/gtm/twenty && NX_NO_CLOUD=true npx nx start twenty-front
cd ~/gtm/n8n && nvm use 24 && ./node_modules/.bin/n8n start
```

Node version reminder: `nvm use 26.5.1` for Twenty and Listmonk terminals; `nvm use 24` for n8n. Each terminal keeps its own version.

## 12. Backups and deliverables (WSL → D:)

```bash
pg_dump -U twenty -h localhost twenty > /mnt/d/marketingtools/backups/twenty-$(date +%Y%m%d).sql
pg_dump -U listmonk -h localhost listmonk > /mnt/d/marketingtools/backups/listmonk-$(date +%Y%m%d).sql
cp ~/gtm/AureonCare/docs/gtm/*.md /mnt/d/marketingtools/docs/gtm/
```

Export n8n workflows (menu → Download) into `D:\marketingtools\n8n-workflows`. Backup files contain personal data: keep them on D: only and never commit them.

## 13. Verify after rebuild

- `which -a npm` → `/home/<linux-user>/.nvm/...` (no `/mnt/c`)
- `npm config get cache` → `/mnt/d/marketingtools/npm-cache`
- `curl -i http://localhost:3000/healthz` → any HTTP status (Twenty API)
- `http://localhost:3001` loads; workspace login works
- `curl -i http://localhost:9000/api/health` → any HTTP status (Listmonk)
- `http://localhost:5678` loads (n8n)
- n8n credentials "Test" succeed for Twenty and Listmonk
- After `wsl --shutdown` and reopening, section 11 brings everything back
- `Test-Path C:\Users\<windows-user>\AppData\Roaming\npm` is `False` after the new install (old leftovers only)

## 14. Known issues to track

- Twenty commit `efc9e86` fails the `twenty-shared` build on Windows paths with a `?source` import error. Re-test on the WSL copy first; if it still fails, pin a released Twenty tag.
- Vite timing messages (`PLUGIN_TIMINGS`) are informational, not failures. Check the exit code.
- Nx Cloud prompts are disabled by `NX_NO_CLOUD=true`.
