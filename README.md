# Purchased Material Receiving & Inventory

Receives purchased HVAC components against purchase orders, prints A4 identification sheets, and tracks where everything is.

SEARCH PO, SELECT RECEIVED COMPONENTS, CONFIRM QUANTITY, SELECT LOCATION, OPTIONAL PHOTO, RECEIVE & PRINT

| Guide | For |
|---|---|
| [docs/1-SETUP.md](docs/1-SETUP.md) | Putting it online, first sign-in, tablets, printing, backups |
| [docs/2-CONNECTING.md](docs/2-CONNECTING.md) | Linking your planning software, PO system and usernames |
| [docs/3-DESIGN.md](docs/3-DESIGN.md) | How it works inside, and why |
| [docs/openapi.json](docs/openapi.json) | API reference for developers |

## For developers

Node.js 22 and PostgreSQL 14 or newer.

```bash
npm ci && npm run build
DEMO_DATABASE_URL=postgres://USER:PASS@localhost:5432/materials_demo npm run demo   # sample data, own database
TEST_DATABASE_URL=postgres://USER:PASS@localhost:5432/postgres npm test             # creates and removes test databases
```

`src/core` holds every business rule and knows nothing about web servers. `src/server` runs it. `web/src` is the interface. `src/demo` and `scripts/build-preview.js` are for demonstration only.
