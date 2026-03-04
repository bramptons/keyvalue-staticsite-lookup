# Cost Centre Lookup — Azure Dashboard Widget

A lightweight, dependency-free single-page application (SPA) that lets users search for cost centre codes stored in **Azure Table Storage** or **Azure Blob Storage**. It is designed to be pinned as a tile in an Azure dashboard and can be deployed as an **Azure Static Web App** or an **Azure App Service** static site.

---

## Features

| Feature | Detail |
|---|---|
| **Dual storage backend** | Azure Table Storage (with full pagination) or Azure Blob Storage (JSON or CSV) |
| **Live search** | Debounced, client-side filtering with matched-text highlighting |
| **Copy to clipboard** | One-click copy of any cost centre code |
| **Zero dependencies** | Vanilla HTML / CSS / ES5-compatible JavaScript — no build step required |
| **Responsive** | Works at any widget width including small Azure dashboard tiles |
| **Secure** | CSP, HSTS, and `frame-ancestors` headers; SAS tokens scoped to read-only |
| **Azure dashboard ready** | `frame-ancestors` policy allows embedding from `*.azure.com` |

---

## File Structure

```
├── index.html                  SPA entry point
├── src/
│   ├── app.js                  Application logic (config, fetch, search, UI)
│   └── styles.css              Lightweight Azure-inspired CSS
├── staticwebapp.config.json    Azure Static Web Apps routing & security headers
├── config.example.json         Configuration reference (not used at runtime)
└── sample-data/
    ├── costcentres.json        Sample JSON data for Blob Storage
    └── costcentres.csv         Sample CSV data for Blob Storage
```

---

## Quick Start

### 1 — Prepare your Azure Storage

**Option A — Azure Table Storage**

1. Create a storage account and add a table (e.g. `CostCentres`).
2. Each row must have at minimum a `PartitionKey`, `RowKey`, and a display column (e.g. `Name`).
3. Generate a **read-only** SAS token:  
   _Storage account → Shared access signature → Allowed services: **Table** → Allowed resource types: **Object** → Permissions: **Read** → Generate SAS and connection string._

**Option B — Azure Blob Storage (JSON or CSV)**

1. Create a storage account, add a container (e.g. `data`), and upload one of the sample data files as your starting point.
2. Generate a **read-only** SAS token:  
   _Storage account → Shared access signature → Allowed services: **Blob** → Allowed resource types: **Object** → Permissions: **Read** → Generate SAS and connection string._

**CORS** — In the storage account, navigate to _Resource sharing (CORS)_ and add the origin of your deployed app (or `*` for development):

| Property | Value |
|---|---|
| Allowed origins | `https://your-app.azurestaticapps.net` |
| Allowed methods | `GET` |
| Allowed headers | `*` |
| Exposed headers | `x-ms-continuation-nextpartitionkey, x-ms-continuation-nextrowkey` |
| Max age | `300` |

### 2 — Deploy the app

**Azure Static Web Apps (recommended)**

```bash
# Fork / clone this repo, then in the Azure portal:
# Create → Static Web App → connect to this repository
# Build details: App location "/"  Output location "/"
```

**Azure App Service**

Deploy the repository root as a static site — no build step is needed.

### 3 — Configure the widget

1. Open the deployed URL in a browser.
2. The settings panel opens automatically on first use.
3. Enter your **Storage Account Name**, **SAS Token**, and storage-specific details.
4. Click **Save & Connect** — settings are persisted in `localStorage`.

---

## Adding to an Azure Dashboard

1. Open the [Azure portal](https://portal.azure.com) and navigate to your dashboard.
2. Click **Edit** → **Add tile** → **Markdown** (or use the **Website** tile if available in your portal version).
3. For a **Markdown** tile, add a hyperlink; for a **Website**/**iframe** tile, paste the app's HTTPS URL directly.
4. Resize the tile to your preferred dimensions — the UI scales automatically.

---

## Security Considerations

- **SAS tokens** are stored in the browser's `localStorage`. Use tokens scoped to **read-only** access with a reasonable expiry date. Rotate them periodically.
- The `Content-Security-Policy` header restricts `connect-src` to `*.table.core.windows.net` and `*.blob.core.windows.net` only.
- `frame-ancestors` is set to `'self' https://*.azure.com` — the app can only be embedded from the Azure portal or itself. Adjust in `staticwebapp.config.json` if needed.
- All traffic is forced over HTTPS via `Strict-Transport-Security`.

---

## Data Format Reference

### JSON (Blob Storage)

```json
[
  { "code": "CC-0100", "name": "IT Infrastructure", "department": "Information Technology", "description": "..." },
  { "code": "CC-0200", "name": "Finance Operations",  "department": "Finance", "description": "..." }
]
```

### CSV (Blob Storage)

```csv
code,name,department,description
CC-0100,IT Infrastructure,Information Technology,"Core servers, networking, and data-centre costs"
CC-0200,Finance Operations,Finance,Day-to-day finance and accounting operations
```

### Azure Table Storage

| PartitionKey | RowKey   | Name              | Description                                    |
|---|---|---|---|
| IT           | CC-0100  | IT Infrastructure | Core servers, networking, and data-centre costs |
| Finance      | CC-0200  | Finance Operations| Day-to-day finance and accounting operations    |

Set **Code Column** to `RowKey` and **Name Column** to `Name` in the app settings.

---

## Configuration Options

| Setting | Description |
|---|---|
| Storage Type | `Azure Table Storage` or `Azure Blob Storage` |
| Storage Account Name | The storage account name (without `.core.windows.net`) |
| SAS Token | Read-only SAS token (with or without the leading `?`) |
| **Table options** | |
| Table Name | Name of the Azure Table |
| Code Column | Column holding the cost centre code (default: `RowKey`) |
| Name / Description Column | Column shown as the label |
| Search Columns | Comma-separated columns included in search |
| **Blob options** | |
| Container Name | Blob container name |
| File Name | Blob file name (e.g. `costcentres.json`) |
| File Format | `json` or `csv` |
| Code Field | JSON/CSV field holding the cost centre code |
| Name / Description Field | Field shown as the label |
| Search Fields | Comma-separated fields included in search |
