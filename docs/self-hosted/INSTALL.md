# Installing AureonCare on your own computer

For practices that keep AureonCare and their records on their own computer instead of in
AureonCare's cloud. No technical knowledge is needed: you run an installer and answer a few
questions. It takes about five minutes.

## What you need

- **A main computer** that stays on during opening hours: Windows 10 or 11 (64-bit), or a Mac
  with macOS 12 or later. At least 8 GB of memory and 20 GB of free disk space. The
  practice's records are kept on it.
- **Your licence file** (it ends in `.aclicence`). AureonCare emails it when you buy AureonCare
  for your own computer.
- **Somewhere for backups away from that computer:** a USB drive, a network drive, or a synced
  folder (OneDrive, Dropbox, iCloud Drive).
- **The practice's other computers** (optional), on the same office network.

## 1. Install on the main computer

| Computer | Download | Then |
|---|---|---|
| Windows | `AureonCare-Setup-<version>.exe` (or the `.msi`, for IT departments) | Double-click it and follow the steps. |
| Mac with Apple silicon (M1 or later) | `AureonCare-<version>-arm64.dmg` | Open it and drag AureonCare to Applications. |
| Intel Mac | `AureonCare-<version>-x64.dmg` | Open it and drag AureonCare to Applications. |

The first time you open it, Windows or macOS may say the publisher could not be verified:
- **Windows:** choose *More info* → *Run anyway*.
- **Mac:** in Applications, right-click AureonCare → *Open* → *Open*.

## 2. Answer the setup questions

AureonCare opens a setup window:

1. Choose **This is the practice's main computer**.
2. **Licence:** choose your `.aclicence` file, or paste its text.
3. **Your practice:** name, country and time zone. These can be changed later in Settings.
4. **Administrator:** the first person who signs in. They add the rest of the team. Their
   password needs at least 12 characters, with upper and lower case letters, a number and a
   symbol.
5. **Other computers and backups:** leave *Allow other computers in the practice* on if other
   computers will use AureonCare. Choose the backup folder (the USB drive, network drive or
   synced folder).
6. AureonCare sets itself up. This takes a minute or two.
7. **Recovery key:** print it or write it down, and keep it somewhere safe away from the
   computer. Backups cannot be restored without it, and AureonCare cannot recover it for you.
8. Choose **Open AureonCare** and sign in as the administrator. You are asked to set up
   two-factor sign-in with an authenticator app on your phone.

If Windows asks whether to let AureonCare accept network connections, choose **Allow** for
private networks.

## 3. The practice's other computers

On each one, install AureonCare in the same way, then:

1. Choose **Connect to the practice's AureonCare**. It finds the main computer by itself.
   If it doesn't, type the address shown on the main computer (AureonCare icon → *Server and
   backups*).
2. Compare the **security code** with the one on the main computer. If they match, choose
   **The codes match: connect**.

These computers keep no patient records. They use AureonCare from the main computer, and the
connection is encrypted.

## Every day

- AureonCare starts by itself when the main computer starts. Closing its window keeps it
  running for the other computers. Its icon stays in the system tray (Windows) or the menu
  bar (Mac).
- **Don't shut the main computer down while others are working.** Sleep is fine after hours.
- To stop AureonCare: AureonCare icon → *Quit*. This stops it for everyone.

## Backups

- AureonCare backs up every night at 2 am. If the computer is off then, it backs up when it
  next starts. It keeps the last 14 backups. AureonCare pauses for a few seconds while it
  copies.
- **Back up now** is in the AureonCare icon's menu.
- Each backup is encrypted with the recovery key and checked after it is written.
- To change the time, the number kept or the folder: AureonCare icon → *Server and backups*.

## Moving to a new computer, or recovering

1. Install AureonCare on the new computer.
2. Choose **Restore from a backup**, choose the newest backup file (`.acbackup`) and enter the
   recovery key.
3. On the other computers: AureonCare icon → *Connection* → *Connect to another*, and connect
   to the new main computer.

To go back to an earlier backup on the same computer: AureonCare icon → *Server and backups* →
*Restore a backup*. Anything entered after that backup is lost.

## Google and Microsoft connections

Under *Settings → Telehealth Setup* and *Settings → Backup & Restore*, **Connect** for Google
Meet, Google Drive, Microsoft Teams and OneDrive works on an installed server too:

1. Click **Connect** in the AureonCare app, on any of the practice's computers.
2. Your web browser opens Google's or Microsoft's sign-in. Sign in and allow access.
3. The browser shows *Connected*. Close that tab; AureonCare shows the connection a moment later.

The sign-in comes back to the computer you clicked on and goes from there to your practice's
server. Your account's tokens are kept on your server only. Use the AureonCare app for this, not
a web browser pointed at the server, which cannot receive the sign-in.

## WhatsApp and Zoom (AureonCare Connect)

WhatsApp replies and Zoom need to reach your server from the internet, which an office computer
normally cannot be. *Settings → AureonCare Connect* lets them reach it through AureonCare's
cloud, with no router or firewall changes:

1. Choose WhatsApp and/or Zoom, read the box *Before you switch it on*, tick it and click
   **Switch on**.
2. On *Settings → WhatsApp* or *Settings → Telehealth Setup*, click **Connect**. The sign-up
   opens in your browser on AureonCare's site; finish it there. AureonCare shows the connection
   within a minute.

Messages for those services are encrypted with a key only your server holds while they wait,
and deleted once your server collects them. Your records stay on your server. You can switch it
off at any time. Details: [CONNECT.md](CONNECT.md).

## Email (optional)

So AureonCare can send appointment reminders, invoices and password resets, enter your email
provider's SMTP details under AureonCare icon → *Server and backups* → *Email*.

## Licence renewal

AureonCare warns 45 days before the licence ends. Add a new licence in AureonCare →
*Settings* → *Licence*. If a licence ends, AureonCare keeps working for 30 more days. After
that it becomes read-only until a new licence is added. Nothing is lost.

## Updates

Install the new version over the old one: download it and run it. Your records, settings and
backups stay. AureonCare updates its database by itself the next time it starts.

## Your responsibilities

With AureonCare on your own computer, the practice looks after:

- the computer's security: a sign-in password, the disk encrypted (BitLocker on Windows,
  FileVault on a Mac), and operating-system updates;
- keeping backups away from the computer, and the recovery key safe;
- who is in the office.

Under HIPAA or GDPR, the practice is responsible for these records. AureonCare does not
receive them.

## Help

| Problem | What to do |
|---|---|
| Other computers say "AureonCare cannot be reached" | Check that the main computer is on and AureonCare is running there (its icon is in the tray or menu bar), and that the computers are on the same network. |
| The other computer doesn't find the main one | Type the address shown on the main computer. Check *Allow other computers* is on there. |
| "This backup cannot be opened with that recovery key" | Check the key (letters and digits; the dashes are optional), and that the backup is from this practice. |
| AureonCare shows "Needs attention" | AureonCare icon → *Server and backups* → *Start again*. If it continues, send AureonCare the files in *Open the logs folder*; they contain no patient records. |

Where things are kept (for IT):
- **Windows:** `%APPDATA%\AureonCare\data`
- **Mac:** `~/Library/Application Support/AureonCare/data`

These folders hold the database (`pgdata`), uploaded documents (`uploads`), logs and this
computer's keys (`config.json`). Uninstalling AureonCare leaves them in place.
