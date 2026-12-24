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

## Planned: Dispatch Check removes a unit's materials when it ships

**Status: requested and decided by Karan on December 24, 2026. Not built yet.**

When someone marks a unit as dispatched in Dispatch Check:

1. This app marks the unit as **Done** and subtracts everything still in stock that is assigned to it, in every category. No "dispatched with unit" label on the inventory screens: the items simply leave the list.
2. Material already issued to production was subtracted then, and is not subtracted again.
3. The activity log keeps, for each item: the location it was stored in at that time, the date it was consumed, and the unit's ship date. For material issued earlier, the consumed date is the day it was issued.
4. **Warning:** if the unit still has damaged or held items, or items outstanding on a PO, show a notification that lists them. These are left as they are for someone to deal with.
5. **Dispatch cancelled or moved to another date:** nothing comes back into stock, because the unit is already built. The unit stays Done, and the log records the new ship date and keeps the old one.
6. Sending the same dispatch twice, or dispatching again after a new date, subtracts nothing more.
7. If this app cannot be reached, the dispatch still goes ahead and the update is sent again later.

Project numbers are written **TM 1020** in both apps. Both apps add TM by themselves when someone types or imports only `1020`, `tm1020` or `TM-1020`.

## Usernames

Each employee has a username and individual permissions. Give people the same username as in your other software. When the two are linked, one sign-in service can recognise that username, while the permissions set here continue to decide what each person can do. That link is not built yet: it depends on how the other software signs people in.

## Reading PDF purchase orders later

A future PDF reader only needs to produce the same rows as the Excel import, so the existing preview, checks and duplicate protection apply. It would probably need a paid service, so it needs your approval first.
