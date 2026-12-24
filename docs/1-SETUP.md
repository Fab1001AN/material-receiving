# Setup

Choose one place to run it. The application is the same either way, and you can move later with a backup and restore.

| | Cloud hosting | Your own server or PC |
|---|---|---|
| Good for | Access from anywhere, no server to look after | Data stays in the building, works if the internet is down |
| Needs | A host that runs Docker, and a PostgreSQL 14+ database | An always-on computer with Docker, and someone to maintain it |
| HTTPS (needed for tablet cameras) | Usually provided by the host | Provided by the included Caddy service, see below |

## Option A: cloud hosting

1. Put this folder in a **private** GitHub repository.
2. At your host, create a PostgreSQL database and turn on daily backups.
3. Create a web service from the repository. It uses the `Dockerfile`.
4. Set these environment variables: `DATABASE_URL`, `ADMIN_USERNAME`, `ADMIN_NAME`, `ADMIN_PASSWORD` (10 or more characters), `TRUST_PROXY=true`, `PHOTO_STORAGE`.
   - `PHOTO_STORAGE=database` is simplest: photos are covered by the database backup.
   - `PHOTO_STORAGE=disk` needs a permanent disk mounted at `/app/data/photos`. Without one, photos are lost at every update.
5. Set the health check path to `/healthz`, then deploy.

If the database uses a certificate your host signs itself, the first start fails with a certificate message. Use the host's private database address with `DB_SSL=off`, or set `DB_SSL=no-verify`.

## Option B: your own server

1. Install Docker. Copy this folder to the server.
2. Copy `.env.example` to `.env` and fill it in. Use the same database password in both places, letters and numbers only.
3. `SITE_ADDRESS` must be a real name you own, such as `materials.yourcompany.com`, pointing at the server.
   - If the server can be reached from the internet on ports 80 and 443, the certificate is automatic.
   - If it is only on your factory network, ask your IT provider for a certificate for that name. A bare address such as `http://192.168.1.20` will not work with tablet cameras.
4. Run `docker compose up -d --build`.

## First sign-in

1. Open the address and sign in with the administrator name and password. Then remove `ADMIN_PASSWORD` from the settings.
2. **Settings > General**: company name, time zone, automatic sign-out.
3. **Settings > Employees**: add each person. Use the **same username as in your other software**, so the accounts can be linked later. Adjust individual permissions with the checkboxes.
4. **Storage Locations > Add racks**: enter the first and last rack, the sections and the levels, and every position is created, from `R1 A1 L1` (rack 1, section A1, level 1). Add racks with fewer sections separately. Use **New location** for floor areas. Set what each one is good for. "Preferred" places are suggested first.
5. **Settings > Opening inventory**: download the template, fill in what is already in the building, and import it.
6. **Purchase Orders > Import**: download the template and import your open orders.
7. On every factory tablet, sign in as administrator, open **Settings > Devices** and approve it. Employees can then tap their name and enter a PIN. PINs do not work on any other device.

## Printing

The app opens the browser's print window. The first time on each device, choose the printer, **A4**, **Landscape**, and turn off headers and footers. The browser usually remembers.

- Browsers do not let a website print silently, and never tell it whether paper came out. The app therefore says "sent to the print window", never "printed", and offers **Print again**.
- On an iPad or Android tablet the printer must support AirPrint or Android printing.
- If a tablet changes the page layout, use **Open as PDF** and print that.
- A Windows receiving computer can skip the print window: start Chrome with `--kiosk-printing` and set the default printer. Later, a small print service can collect sheets from the `print_requests` table.

## Backups

With Option B, `backups/` receives a copy every day and keeps 30 days. **Also copy that folder to another place**, because a failed disk would take both.

Practise a restore before relying on it, using a separate empty database:

```bash
DATABASE_URL=postgres://.../materials_test sh scripts/restore.sh backups/materials-DATE.dump backups/photos-DATE.tar.gz
```

With Option A and photos in the database, your host's database backups cover everything.

## Before the first real delivery

- [ ] Take a photo on the actual tablet.
- [ ] Print a sheet from the actual tablet to the actual printer, and read it from across the aisle.
- [ ] Receive a small test PO, then correct it with "Received by mistake".
- [ ] Turn off the network, press Receive & Print, turn it back on and press again. There should be one receipt.
- [ ] Have your IT provider review who can reach the server and the database.
