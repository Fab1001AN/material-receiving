# Connecting your other software

Nothing is connected yet, and nothing in your other software was changed.

## What was reviewed

You confirmed that the HVACFlow project on GitHub is **not** your production planning website. It was read, not changed. The planning website itself has not been reviewed, because it was not available. This app therefore makes no assumption about how it is built: any system that can send a web request can connect.

## Needed before connecting

1. Where is the planning software, and what was it built with?
2. Where are its projects, units and users stored? Does each have a permanent ID?
3. Does it have a server side that can keep a secret key? A page that runs only in the browser cannot hold one safely.
4. Which ERP or accounting product holds the purchase orders, and can it export or send them?

## Ready now

| Step | What to do |
|---|---|
| Link to planning | **Settings > Connections**: enter its address, and optionally a link to one unit |
| Link from planning | Open `https://YOUR-ADDRESS/#/job/TM%201020/AHU-1` |
| Show materials in planning | Create a read-only key, then call `GET /api/v1/projects/TM%201020/units/AHU-1/materials` |
| Send projects and units here | Create a key that can sync, then call `POST /api/v1/projects/sync` |
| Send purchase orders here | `POST /api/v1/purchase-orders/sync`, or keep using the Excel/CSV import |

Full details are in `openapi.json`.

## Who owns what

- **Planning software:** project numbers, names, units and their IDs.
- **This app:** purchase order receiving, stock, locations and photos.
- **Future fabrication app:** fabricated parts and routing. It should use the planning system's project and unit IDs too.

Until projects are synced, this app adds a job or unit when it first sees one on a PO or in opening inventory. On the first sync these are matched by job and unit number and given the planning system's IDs. A conflict stops the sync with a message rather than creating a second project.

If the planning software is unavailable, receiving carries on as normal. The next sync catches up.

## Usernames

Each employee has a username and individual permissions. Give people the same username as in your other software. When the two are linked, one sign-in service can recognise that username, while the permissions set here continue to decide what each person can do. That link is not built yet: it depends on how the other software signs people in.

## Reading PDF purchase orders later

A future PDF reader only needs to produce the same rows as the Excel import, so the existing preview, checks and duplicate protection apply. It would probably need a paid service, so it needs your approval first.
