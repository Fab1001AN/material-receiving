# How it works, and why

| Decision | Reason |
|---|---|
| One small Node.js service and one PostgreSQL database | Inexpensive, runs in the cloud or on site, and one developer can understand it |
| All rules in `src/core`, separate from the web server | The same rules serve the screens, imports, API and tests |
| No large frameworks on the server, one library (`pg`) | Little to keep updated |

## Quantities

| Quantity | Where |
|---|---|
| Ordered, received, awaiting replacement | `po_lines` |
| Available, on hold, damaged, incorrect, rejected | `stock`, per item and location |
| Issued, returned to supplier, count corrections | `batches` |

Outstanding is always calculated: ordered + awaiting replacement - received. Available never includes anything outstanding.

Every change is also written to `movements`, which the database refuses to edit or delete. For every item: received + corrections = in stock + issued + returned to supplier. Settings > General shows whether this holds.

## Unique records

Each receipt line in each location becomes its own record (`batches`). Identical fans from two deliveries, two POs, two jobs or two racks are never merged. Employees do not see or type these numbers.

## Why a delivery cannot be received twice

1. Each action carries a one-time key. A second click or a network retry returns the first result.
2. The PO is locked while a receipt is saved, so simultaneous receipts take turns.
3. Each item is sent with the received quantity that was on screen. If a colleague received some meanwhile, the save is refused and the screen updates.
4. The database itself refuses more than was ordered, and any quantity below zero.

## Security

- PINs work only on approved devices, lock for five minutes after five misses, and are never accepted for administrators. PINs and passwords are stored only as scrypt hashes.
- The server checks permission on every request. Hidden buttons are only for tidiness.
- Shared stations sign out after ten idle minutes.
- API keys are stored as hashes and shown once.

## Choices to confirm

- Returning material from production, releasing holds, supplier returns and corrections are for administrators by default. Each can be given to individuals.
- More than was ordered cannot be received. An administrator changes the PO first.
- Up to 10 pieces print one sheet each. Above that, one sheet per lot is suggested. Both can be changed.
- Totals count pieces. Boxes and lengths are listed beside them, because 150 ft of hose is not 150 pieces.
- Location suggestions use the settings and availability people maintain. The app does not know how full a rack is.
- "Restricted" places can be used only by administrators, which suits a quarantine area.
