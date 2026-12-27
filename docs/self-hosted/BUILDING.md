# Building and issuing the installers (AureonCare staff)

## What is in an installer

The desktop app in `desktop/` (Electron) carries:

- the AureonCare server (`backend/`) and its production dependencies;
- the web app (`frontend/build`);
- PostgreSQL 17 for that platform (`@embedded-postgres/*`);
- AureonCare's licence-checking public key.

On first run the app does the following:

- creates a database in the user's app-data folder, listening on 127.0.0.1 only with a
  generated password;
- generates the server's secrets and a backup recovery key;
- runs every migration, then creates the practice and its administrator
  (`backend/scripts/selfhosted-setup.js`);
- runs the server with `AC_SELF_HOSTED=1`, which hides signup and the platform console and
  takes plan limits from the licence.

Other computers connect over HTTPS on port 47312 with a self-signed certificate, pinned by its
fingerprint. They find the server by UDP broadcast on port 47313.

Backups are cold copies: the database is stopped for the few seconds the copy takes. They are
encrypted with AES-256-GCM using the recovery key, and read back to check them after writing.

## Build

1. **Once**, in production: apply migration `158_selfhosted_licences.sql` and redeploy. The
   build downloads the licence key from `https://app.aureoncare.tech/api/self-hosted/public-key`.
2. In GitHub, go to **Actions → Desktop installers → Run workflow**. Optionally give a version
   number.
3. The installers are attached to the run as artifacts:
   - Windows: `.exe` and `.msi`
   - macOS: `.dmg` for Apple silicon and for Intel
4. To publish them as a GitHub release instead, push a tag `desktop-v1.2.3`.

The workflow also runs `desktop/test/headless.test.js` against the packaged files on Windows and
Apple-silicon macOS, using a throwaway test licence. That test covers database creation, setup,
sign-in, access from another computer, backup and restore.

### Code signing

Without signing, the installers work, but Windows SmartScreen and macOS Gatekeeper warn that the
publisher is unknown. To sign, add these repository secrets:

| Secret | What |
|---|---|
| `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD` | Windows code-signing certificate (`.pfx`, base64) and its password. An EV certificate removes the SmartScreen warning at once. |
| `MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD` | Apple *Developer ID Application* certificate (`.p12`, base64) and its password. |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | To notarise the Mac app, so it opens without the right-click step. |

### Google and Microsoft connections

An installed server has no public web address, so it cannot use AureonCare's cloud sign-in apps.
It signs in through two *desktop* sign-in apps instead (the way installed mail and calendar
programs do, RFC 8252). The sign-in opens in the person's browser and comes back to
`http://127.0.0.1:47314/oauth/return` on that computer, where the AureonCare app hands it to the
practice's server. Every sign-in uses PKCE. Tokens go from Google or Microsoft straight to the
practice's server; nothing passes through AureonCare.

Create these once, then add their ids as **repository variables** (Settings → Secrets and
variables → Actions → *Variables*). They are variables, not secrets: a desktop app's ids are
shipped inside every installer and are not confidential.

| Variable | Where it comes from |
|---|---|
| `AC_DESKTOP_GG_CID`, `AC_DESKTOP_GG_CSK` | Google Cloud console → the AureonCare project → *APIs & Services* → *Credentials* → *Create credentials* → *OAuth client ID* → type **Desktop app**, name "AureonCare installed server". Copy its client ID and client secret (Google documents a desktop client's secret as not confidential). It uses the project's existing consent screen and scopes (Calendar, Meet spaces, Drive files). Google's verification of the app covers the new client; if Google asks, add it to the verification request. |
| `AC_DESKTOP_MS_CID` | Microsoft Entra admin centre → *App registrations* → *New registration*, name "AureonCare installed server", accounts in **any organisational directory and personal Microsoft accounts**. Under *Authentication* → *Add a platform* → **Mobile and desktop applications**, add the redirect URI `http://127.0.0.1/oauth/return`, and set *Allow public client flows* to **Yes**. Under *API permissions* add Microsoft Graph delegated `OnlineMeetings.ReadWrite`, `User.Read`, `Files.ReadWrite`, `offline_access`. Copy the *Application (client) ID*. Do not create a client secret. |

Without them the installers still build; Google Meet, Google Drive, Microsoft Teams and OneDrive
are then hidden on installed servers. Zoom and WhatsApp use AureonCare Connect ([CONNECT.md](CONNECT.md)); Webex is not offered.

### Locally

```
cd frontend && npm ci && npm run build
cd ../desktop && npm ci
AC_LICENCE_PUBKEY_FILE=<key.pem> node build/prepare-resources.js
npx electron-builder --linux AppImage   # or --win / --mac on those systems
```

Tests:
- Run as a normal user (PostgreSQL refuses to run as root).
- `node test/make-test-licence.js /tmp/lic`
- Headless test: `AC_DESKTOP_LICENCE_KEY=/tmp/lic/test-key.pem AC_TEST_LICENCE=/tmp/lic/test.aclicence node test/headless.test.js`
- Window test: `xvfb-run node test/ui.test.js` with `AC_APP=dist/linux-unpacked/aureoncare-server`. It drives the packaged app.

## Issuing a licence

In the platform console, go to **Licences → Issue** and enter:
- the licensee;
- the number of practitioners and locations;
- the date it runs until.

Download the `.aclicence` file and send it to the practice with the installer links.

To renew, issue a new licence and send it. The practice adds it under Settings → Licence.

**Revoking** marks a licence as revoked in the console. An installed server can't be reached
from the cloud, so revoking doesn't stop an installation that already has the licence. Licences
run to their end date: issue shorter terms where that matters.

## Ports and data (for practices' IT)

| | |
|---|---|
| 127.0.0.1:54329 | PostgreSQL (this computer only) |
| 127.0.0.1:47311 | AureonCare server (this computer only) |
| 0.0.0.0:47312 | HTTPS for the practice's other computers (only with *Allow other computers* on) |
| UDP 47313 | Discovery by the other computers (same) |

If a port is in use, the next free one (+10) is used.

Data lives in `%APPDATA%\AureonCare\data` (Windows) or
`~/Library/Application Support/AureonCare/data` (Mac):
- `pgdata`: the database
- `uploads`: documents
- `tls`: the network certificate
- `logs`
- `config.json`: keys, readable by this user only
