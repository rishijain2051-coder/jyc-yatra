# JYC Yatra

QR attendance for yatras (pilgrim round trips) at checkpoints, plus yatri, room and stay management.
It works fully offline and syncs whenever a network shows up. Built for JYC Jodhpur by Draveta Technologies.

```
web/       The app (plain HTML/CSS/JS, no build step). It runs inside the Android app, in any browser, and as a PWA.
server/    The sync server. Node 22.13+, zero dependencies, SQLite built in.
android/   A Kotlin WebView wrapper. web/ is bundled into the APK, so the app works from the moment it's installed.
```

## What it does

- **Checkpoint phones** scan the static QR on each yatri's ID card. The phone gives instant feedback (solid green,
  amber or red), shows the yatri's photo for a face check, and draws the trip so far as a route line.
- **Offline first.** Every scan is saved on the phone straight away. Phones sync when there is signal, or hand over
  their scans as a file (Quick Share, Bluetooth, WhatsApp) to the Super Admin phone, which uploads them later.
- **Super Admin:**
  - trips, yatris (CSV import, photo capture) and rooms (manual allocation, check-in and check-out)
  - ID cards: A6 lanyard or CR80, chosen per trip
  - a review queue and manual corrections
  - reports and roll call (who is missing at the bus or meal hall)
  - WhatsApp links for room details and yatra counts
  - a dashboard you can customise
- **Public card page.** Anyone who scans a card with a normal phone camera sees the yatri's name, blood group,
  medical notes and emergency contact, with Call and WhatsApp buttons. It shows the stay building but never the room
  number.
- **Hindi.** Hindi names are compulsory for the trip, every checkpoint and every yatri. They print on the cards and
  show on the public page. On the scan screens Hindi is a per-phone switch (the अ button), off until a volunteer turns
  it on.
- **Leaderboards** are off unless the Super Admin turns them on for a trip. When they are off, reports list each
  yatri's count by Yatri No. with no ranking.

## How counting works

- One yatra is one pass along the trip's route. The default route is `C1, C2, C3, C3, C2, C1`: each checkpoint scans
  going and coming back, and the far end scans on arrival and on departure. You can change the route per trip.
- **Missed scans.** A trip that misses a scan waits in **Review** until the Super Admin approves it. A trip that is
  still being walked shows as "In progress", not as a problem. You can set "missed scans that still count
  automatically" per trip.
- **Duplicates.** Scanning the same person at the same checkpoint within 90 s is ignored.
- **Back-to-back yatras.** The C1 scan that ends one yatra also starts the next.
- **Fast trips** still count, but are flagged.
- **Corrections.** Approve or reject a trip, void a wrong scan, or add or remove yatras by hand with a reason.
- **Counts are always recalculated from the raw scans,** so phones that sync late or out of order can never conflict.
- **Phone clocks** are corrected against the server at every sync.

## Run the server

```powershell
cd server
node server.js
```

On first start the server creates a Super Admin key and a checkpoint key, stores them in `server/data/jyc.db` and
prints them. You can also set `ADMIN_KEY` / `SCANNER_KEY`. **Back up `server/data/jyc.db`**: it holds every
yatri, room and scan. Move it with `DATA_DIR`.

- **At the venue:** run it on a laptop on the phones' Wi-Fi. No internet is needed. The setup QR automatically gives
  phones the laptop's network address.
- **Online:** a VPS with a domain behind HTTPS (for example Caddy: `yatra.example.in { reverse_proxy localhost:8080 }`).
  Use a host with a persistent disk; free tiers with temporary disks lose the database.
- **Browsers** need HTTPS (or localhost) to use the camera. The Android app doesn't.

## Build the Android app

Requirements: JDK 17 and the Android SDK (platform 35, build-tools 35).

```powershell
powershell -ExecutionPolicy Bypass -File android\build.ps1
```

`build.ps1` copies `web/` into the APK and writes `dist/JYC-Yatra.apk`. Release signing reads
`android/keystore.properties`, which is not in the repository. **Keep the same keystore for every update**: an APK
signed with a different key forces phones to uninstall first, and that deletes any scans not yet synced.

## Set up a trip

1. Install the APK, choose **Connect with server address and key**, and enter the Super Admin key.
2. Create the trip: names in English and Hindi, checkpoints, route, helpline, card size, leaderboards on or off.
   Set **Public website for card QR** before printing cards.
3. Add yatris, or **Import CSV**. The template is under Reports, and the "Name (Hindi)" column is required.
   Add rooms and assign yatris.
4. **More → ID cards → Print.**
5. **More → Devices:** each checkpoint phone taps **Scan setup code** and scans its checkpoint's QR.

## Tests

```powershell
cd server
npm test
```

This runs the counting rules: missed and duplicate scans, back-to-back trips, corrections on shared boundaries,
in-progress trips, out-of-order sync and more. It then runs a server smoke test covering auth, sync, permissions,
paging, last-write-wins and the public page.
