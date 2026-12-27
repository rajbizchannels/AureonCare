# AureonCare Connect

An optional relay that lets services needing to **call back** reach a practice's installed
AureonCare server: WhatsApp (replies, confirmations, appointment buttons, and the one-click
sign-up) and Zoom (one-click sign-in, and keeping it signed in). It is off until a practice
administrator switches it on.

Google Meet, Google Drive, Microsoft Teams and OneDrive do not need it: an installed server
signs in to them directly (see [BUILDING.md](BUILDING.md#google-and-microsoft-connections)).

## How it works

```
 WhatsApp / Zoom ──► app.aureoncare.tech/api/connect ──(sealed, waits ≤ 7 days)──┐
                                                                                  │  the installed server
 Practice's server ◄──────────── collects over HTTPS, every 5–30 s ◄──────────────┘  opens the connection
```

1. **Switching on** (Settings → *AureonCare Connect*): an administrator chooses WhatsApp and/or
   Zoom and accepts the terms shown. The server makes an X25519 key pair; the private key stays
   on the server, sealed at rest. It registers with the cloud using its **licence**, which the
   cloud checks is one it issued and has not withdrawn. The cloud keeps the public key and a hash
   of the relay token. One registration per licence: switching on from another computer (for
   example after moving) replaces the previous one, and the WhatsApp number moves with it.
2. **Deliveries**: a WhatsApp delivery for a number connected through Connect is checked against
   AureonCare's Meta app secret as usual, then **encrypted at once** to the installation's key
   (ephemeral X25519, AES-256-GCM) and stored. AureonCare cannot read it. Other numbers are
   handled by the cloud as before.
3. **Collecting**: the installed server asks for what waits (every 5 seconds while there is
   traffic, easing to 30 when quiet), opens each delivery, hands it to the same code the cloud
   uses, and acknowledges it; acknowledged deliveries are deleted. Anything not collected within
   7 days is deleted.
4. **Connecting a service** happens on AureonCare's site, in the practice's browser, from a
   one-time link (30 minutes, used once):
   - **WhatsApp**: Meta's Embedded Signup runs on app.aureoncare.tech. The cloud exchanges the
     sign-up code (this needs AureonCare's Meta app secret) and registers the number, then seals
     the business's token to the installation. The installation saves the connection, subscribes
     the account and creates its messages itself, and from then on sends to WhatsApp directly.
   - **Zoom**: Zoom's sign-in returns to app.aureoncare.tech, which exchanges the code with
     AureonCare's Zoom secret and seals the sign-in to the installation. When the sign-in needs
     refreshing, the installation asks the cloud, which refreshes it and returns the new tokens
     without keeping them.

Switching off deletes the registration's waiting deliveries and its WhatsApp routing at once.
A withdrawn licence stops it too.

## What passes through AureonCare

| Service | Passes through the cloud | Stored in the cloud |
|---|---|---|
| WhatsApp | Messages and status updates for the practice's number (sent by Meta to AureonCare's app). The business token once, at sign-up. | Encrypted to the installation until collected (≤ 7 days). The number → installation route. |
| Zoom | The sign-in once; each refresh. | Encrypted sign-in until collected. Refreshed tokens are not kept. |

Patient records, appointments, documents and everything else stay on the practice's server.
Because WhatsApp messages can contain health information, Connect is covered by AureonCare's
Business Associate Agreement and data processing agreement; the administrator who switches it
on, and when, is recorded on both sides.

## Set-up at AureonCare (once)

- **Database**: apply migration `159_connect_relay.sql` in production. Installed servers apply
  it themselves on their next start.
- **Zoom**: in the Zoom Marketplace app, add the redirect URL
  `https://app.aureoncare.tech/api/connect/zoom/callback` to *Redirect URL for OAuth* and the
  *OAuth allow list*. `AC_ZM_CID` and `AC_ZM_CSK` are the existing values.
- **WhatsApp**: nothing new. The sign-up page runs on app.aureoncare.tech, already allowed for
  the Meta JavaScript SDK, and deliveries arrive at the existing webhook.
- **Watching**: platform console → *Licences* → *AureonCare Connect* lists installations, their
  services and WhatsApp numbers, last contact and how many deliveries wait.

Installed servers reach the cloud at `https://app.aureoncare.tech` (override with
`AC_CONNECT_URL`, for testing).

## Not covered yet

- **Card payments** (Stripe): taking a payment calls Stripe with AureonCare's platform key, so
  it needs the cloud to make each call for the installation, not only to relay. Planned as the
  next step.
- **Webex**: not offered on installed servers.

## Code

| | |
|---|---|
| Cloud | `backend/routes/connect.js`, `backend/services/connectRelay.js`, the divert in `backend/routes/whatsappWebhook.js` |
| Installed server | `backend/services/connectClient.js`, `/api/self-hosted/connect` in `backend/routes/selfHosted.js`, `frontend/src/components/admin/ConnectTab.js` |
| Both | `backend/utils/connectCrypto.js`, migration 159 |
| Tests | `backend/test/selfhosted/connect.test.js` (24 checks) |
