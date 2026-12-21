# Local business server installer preview

This package installs a local copy of the Digital City Era app shell, a
business-specific self-hosted Supabase stack, and the cloud pairing/sync
worker. Choose a ZIP for the computer: Lite supports 2 GB RAM with either a
20 GB or 40 GB free-disk requirement; Full needs 4 GB RAM and 40 GB free disk.
The two Lite ZIPs have the same features. Both editions provide local product
editing, stock corrections, cash sales, and transaction history. Full also
includes team text chat. Lite starts only the database, sign-in, API, app, and
sync services. The stack is pinned to Supabase's
`self-hosted/v0.8.1` Docker release. The app and API bind to `127.0.0.1` by
default, so only the computer running Docker can open the app. During setup,
you can choose LAN access for phones, tablets, and other computers on a trusted
business network. The HTTP preview is not a native phone package or an
installable PWA.

**This is preview software.** A paired store server receives that store's
product names, prices, and stock, plus updates to that store's catalog. An
optional supplier pairing adds a read-only snapshot of only that supplier's
approved store-stock and sales view. Both pairings can use one installation,
with separate cloud credentials. A local server does not search or read other
stores' product names.
Cross-store product suggestions are available only in connected online add
forms. Cash sales are saved to the shared local database, deduct local stock
atomically, print named receipts, and queue a cloud transaction. Admins can
edit product details and adjust stock in both editions. Full also queues local
team messages; Lite leaves team chat and optional services stopped. Purchasing,
ICAN, BodaGoEra, attachments, and other offline
workflows are not enabled. Store accounts use **Admin** and **Cashier** roles;
supplier-only servers create a local Supplier Admin account. The first account
enters the store or supplier-company name. Wallet payments and invoice/bill-later
sales require the cloud app.

## Requirements

- Windows 10/11 with Docker Desktop in Linux-container mode and Git for Windows
  (Git Bash must be available as `bash`), or macOS with Docker Desktop, or a
  Linux host with Docker Engine and Compose.
- Node.js 20 or newer, Git, a running Docker engine, and Docker Compose 2.24.4
  or newer.
- All ZIPs need 2 CPU cores. Choose either 2 GB RAM Lite ZIP: one needs
  20 GB free disk and the other needs 40 GB. The 4 GB RAM Full ZIP needs
  40 GB free disk. On Windows/macOS, Docker Desktop shares host memory, so
  more than 2 GB is recommended for Lite.
- Internet during initial setup to download the pinned Supabase files and
  container images.
- Local-only access needs no LAN address or router changes. If you choose LAN
  access, use the server computer's fixed/reserved IPv4 address on the business
  network.
- **One-time platform setup is handled by Digital City Era. Customers do not
  run SQL or change Supabase settings.** Before enabling this feature, the
  platform administrator applies these migrations to the shared cloud project
  in order (tax files may be skipped if already deployed):
  `ADD_SUPERMARKET_TAX_INCLUSION_SETTING.sql`,
  `ADD_PRODUCT_TAX_INCLUSION_OVERRIDE.sql`,
  `backend/database/migrations/ADD_BUSINESS_LOCAL_SYNC_CONTROL_PLANE.sql`,
  `backend/database/migrations/ADD_BUSINESS_LOCAL_TEAM_MESSAGE_SYNC.sql`, and
  `backend/database/migrations/ADD_BUSINESS_LOCAL_SYNC_PROTOCOL_V2.sql`, and
  `backend/database/migrations/ADD_BUSINESS_LOCAL_CATALOG_SYNC.sql`.
- The platform administrator then applies
  `ADD_BUSINESS_LOCAL_STOCK_ADJUSTMENTS.sql` and
  `ADD_BUSINESS_LOCAL_CASH_SALES.sql`,
  `backend/database/migrations/ADD_RECEIPT_QR_AND_OFFLINE_STORE_PAGE.sql`, and
  `ADD_BUSINESS_LOCAL_PRODUCT_EDITING.sql` in that order. For supplier support,
  apply `ADD_SUPPLIER_STORE_INVENTORY_VISIBILITY.sql`, then
  `ADD_BUSINESS_LOCAL_SUPPLIER_ADMIN_SUPPORT.sql`, then
  `ADD_BUSINESS_LOCAL_SERVER_UPDATES.sql` and
  `ADD_BUSINESS_LOCAL_SERVER_UPDATE_TARGETING.sql`. If the setup page says it
  is waiting for platform setup, contact support; do not run these files.
- The shared cloud project already has the Digital City Era `public.products`
  and `public.inventory` tables. These setup migrations add the sync layer,
  not the full business application schema.

## Install

1. While signed in as the owner, open **Offline server settings**. Choose
   **Store**, **Supplier**, or **Both**. Both requires an owned supermarket and
   supplier company, and creates two one-time codes.
2. Download one of these ZIPs and extract it on the server computer:
   `business-local-server-2gb-ram-lite-20gb-disk.zip` for 2 GB RAM and at least
   20 GB free disk; `business-local-server-2gb-ram-lite-40gb-disk.zip` for the
   same Lite features with 40 GB free disk; or
   `business-local-server-4gb-ram-full-40gb-disk.zip` for 4 GB RAM and 40 GB
   free disk. Each ZIP preselects its edition and checks both minimums. The
   package includes the built app shell, so it must be rebuilt after app
   updates.
3. On Windows, use File Explorer's **Extract All** on the downloaded ZIP, then
   double-click `local-server/installers/install-windows.cmd` inside the
   extracted folder. Do not run the launcher from the ZIP preview: it needs the
   neighboring installer files. The launcher starts Node.js and keeps the
   window open so you can read setup errors. Do not double-click `install.js`;
   Windows Script Host cannot run Node.js files. You can also open Git Bash in
   the extracted package directory and run the command below. On macOS or
   Linux, use a terminal there and run:

   ```sh
   node local-server/installers/install.js
   ```

4. Enter a new installation folder, choose local-only or LAN access, and type
   `YES` after reviewing the preview limitations. The installer asks for the
   cloud Supabase project URL, public anon/publishable key, and pairing code.
   For Both, paste the Store code first and Supplier code second, separated by
   a comma. It checks cloud setup before consuming either code.

   - **Folder:** type a full path that starts with the drive and a backslash and
     sits one folder inside the drive, for example
     `D:\Servers\DigitalCityLocalServer`. It must not exist yet — the installer
     never overwrites an existing folder — and its drive needs the free-space
     amount listed for the selected ZIP.
   - **Access:** local-only (the default) keeps the app on `127.0.0.1`. Choose
     LAN only if other devices need access; then provide the server's LAN IPv4
     address and reserve it in the router. LAN mode uses HTTP, so keep it on a
     trusted business network and do not forward its ports to the internet.
   - **Cloud values:** paste URL and public key separately. Paste both pairing
     codes together, Store first, separated by a comma. Create codes only when
     the installer asks for them: each code works once and expires after 10
     minutes.

When startup finishes, the installer creates a **STIMA** desktop shortcut on
the host computer. It opens the chosen local or LAN address. In local-only
mode, open `http://127.0.0.1:8080` on the server computer.

## Before you start (Windows)

The Offline server settings page has a step-by-step guide with copy buttons for
every command. In short, Docker Desktop needs the Windows **Virtual Machine
Platform** feature and a current WSL:

```powershell
# Administrator PowerShell, then restart Windows (Restart, not Shut down)
Enable-WindowsOptionalFeature -Online -FeatureName VirtualMachinePlatform -NoRestart
wsl --install --no-distribution --web-download
```

Start Docker Desktop, wait for **Engine running**, and check that
`docker info --format "{{.OSType}}"` prints `linux`.

## First sign-in

Open the STIMA desktop shortcut or the app address printed by the installer.
Local-only mode uses `http://127.0.0.1:8080`; LAN mode uses the selected server
IPv4 address. On a new server the sign-in page opens on
**Create the Admin account** (or Supplier Admin for a supplier-only server).
Enter the one-time setup code (the
installer prints it; to show it again, run
`Select-String LOCAL_SETUP_TOKEN .env.local-sync` in the install folder), your
name, a username (3-64 letters, numbers, `.`, `_` or `-`, no spaces) and a PIN
of 6-12 digits, typed twice. There is no PIN recovery email on a local server,
so keep a written copy somewhere safe. After the Admin exists the setup code
stops working and the page shows only the normal staff sign-in.

After signing in, the **Home** page links to the store cashier and product
tools, or the supplier stock-and-sales view for a supplier-only server. Admins
can manage local accounts. Both mode includes store tools and the supplier
stock view. The same pairing and PIN sign-in flow is used for both editions.

## Products and stock

Admins can add products, edit the name, selling price, barcode, SKU, tax rate,
and stock thresholds, and change stock with a reason and optional note. Changes
are saved locally and synced to the paired supermarket when internet returns.
Product names and prices are saved with each sale, so old receipts remain
readable after later product edits.

While adding, the local form can suggest matching names and barcodes from this
server's own catalog. Choosing one copies its name and barcode into a new
product form; it does not link or edit the existing product. Use **Edit** on
the inventory list to update an existing item, or **Change stock** to record an
audited quantity adjustment.

The local product source is limited to this store's own catalog. A product from
another store is never suggested or loaded by the local server.

- **Pair the server to the supermarket entry.** Only a supermarket's products
  and stock are copied to a server. On the Offline server settings page, the
  "Choose the business" list shows each entry as *supermarket* or *business
  profile*; a server paired to a business profile can add and edit products
  locally, but those changes do not sync to a supermarket. The pairing cannot
  be switched later without reinstalling.
- **Changes are sent as differences** ("+24", "-3"), never as final numbers, so
  an offline change cannot overwrite stock the cloud changed meanwhile (online
  sales, other deliveries). The cloud never lets stock drop below zero.
- **Platform administrator only: cloud migrations.** The platform
  administrator applies `ADD_BUSINESS_LOCAL_STOCK_ADJUSTMENTS.sql`,
  `ADD_BUSINESS_LOCAL_CASH_SALES.sql`, then
  `ADD_BUSINESS_LOCAL_PRODUCT_EDITING.sql` once in the cloud Supabase project
  (also served from `/local-server-migrations/`). Without the latest migration,
  product edits stay on the node and the cloud quarantines their events. A new
  product keeps the id the server gave it, so the cloud catalog updates the same
  row. Barcodes
  are unique across **all** stores in the cloud: a barcode or SKU that another
  store already uses is refused by the cloud (the product then exists on the
  server only), so use real barcodes, or leave the barcode blank to get a
  generated one. A server paired to a business profile can add products
  locally, but they never reach the cloud.
- Products that are not stock-controlled (listing-only, service and batch
  products) cannot be changed here.

## Safe local-server updates

After the platform administrator applies `ADD_BUSINESS_LOCAL_SERVER_UPDATES.sql`
and `ADD_BUSINESS_LOCAL_SERVER_UPDATE_TARGETING.sql`, the online Admin page
shows **Safe local-server updates** beside the offline server downloads. The
owner must select a named server that is responding, confirm that exact server,
and then watch its live status. The page polls the selected node every two
seconds and reports downloading, installing, successful completion, or the
actual failure. A queued request is never shown as success. Only the selected
node is targeted; another paired machine is not changed. The selected node
polls the cloud queue when it has internet, downloads only an HTTPS release
manifest, checks the manifest and every app file with SHA-256, stages the files,
and atomically swaps only `local-server/web/app`. The server keeps the previous
app in `local-server/web/.backups` and automatically restores it if promotion
fails.

This update path never runs SQL, recreates Docker containers, changes `.env` or
`.env.local-sync`, or touches PostgreSQL, Storage, receipts, staff accounts,
queued sales, or Docker named volumes. Local runtime configuration is excluded
from the release files. The agent also has no Docker socket, so an app release
cannot ask the host to replace the database.

Installations created by a ZIP that predates this update agent need a one-time
bootstrap: download `business-local-server-updater.zip` from the Admin page,
extract it, and run `local-server-updater/installers/update-existing-windows.cmd`
on the existing host. It pauses only the cloud sync agent; the local web app
and nginx service stay running. It creates a rollback copy, installs the
updater-capable agent and app shell, copies verified assets before publishing
the new index, reapplies the complete local sync schema (including product
deletion and cash sales), and starts the sync agent again. If that bridge fails, it restores the previous app and
agent without replacing the database volume.
After this one supervised step, future owner clicks update the server without
another reinstall. Never use `docker compose down -v`; that can delete local
data.

## If setup stops part-way

Once the installer has printed `Paired 1 business node` or `Paired 2 business
nodes`, the pairing code(s) are used up and the configuration is saved. If it then stops (for example `unexpected EOF`
while pulling images because the internet dropped), do not re-run the
installer: it refuses an existing folder. Resume from PowerShell in the
install folder. For a Full install, use:

```powershell
cd D:\Servers\DigitalCityLocalServer
$c = @('compose','--env-file','.env','--env-file','.env.local-sync','-f','docker-compose.yml','-f','docker-compose.local-business.yml')
docker @c pull db api-gw auth rest realtime storage imgproxy meta functions studio supavisor
docker @c up -d --wait --wait-timeout 180 db auth
Get-Content local-server\agent\sql\local-sync-storage.sql -Raw | docker @c exec -T db psql -U postgres -d postgres -v ON_ERROR_STOP=1
docker @c up -d --build --wait --wait-timeout 180
```

`up -d --wait --wait-timeout 180` gives a cold Windows Docker Desktop database
three minutes to initialize. If `db` is unhealthy, collect the reason and
retry the containers without deleting the database volume:

```powershell
docker @c logs --no-color --tail 160 db
docker @c rm --stop --force db auth
docker @c up -d --wait --wait-timeout 180 db auth
```

For Lite, include the Lite overlay in every Compose command and start only the
Lite services (a bare `up -d` starts the Full service set):

```powershell
cd D:\Servers\DigitalCityLocalServer
$c = @('compose','--env-file','.env','--env-file','.env.local-sync','-f','docker-compose.yml','-f','docker-compose.local-business.yml','-f','docker-compose.lite.yml')
docker @c pull db api-gw auth rest
docker @c up -d --wait --wait-timeout 180 db auth
Get-Content local-server\agent\sql\local-sync-storage.sql -Raw | docker @c exec -T db psql -U postgres -d postgres -v ON_ERROR_STOP=1
docker @c up -d --build --wait --wait-timeout 180 api-gw rest business-local-sync-agent business-local-app
```
The installer performs the same DB/Auth recreation and retry automatically. The
database, its encryption-key config, and Storage are stored in unique Docker
named volumes, not the extracted Windows folder. Do not use `docker compose
down -v`; that deletes local data. If the
logs mention Windows containers, the legacy Hyper-V backend, or PostgreSQL
permission errors, switch Docker Desktop to the WSL 2 based Linux engine and
run the new ZIP again.

If the failed attempt used an older ZIP that mounted PostgreSQL into the
extracted folder, revoke that half-created node from **Offline server settings**
and create a fresh pairing code before using this release in a new install
folder. Docker will reuse any matching images already downloaded; the fix does
not require deleting the image cache.

If the installer fails **before** pairing (wrong prompt, bad folder), delete
the half-made install folder and start again with a new folder name.

The installer generates unique local keys, creates a one-time Admin setup
code, installs local Admin/Cashier PIN sign-in, keeps the local app and API
gateway bound to loopback only, and starts the chosen service
set, app shell, and transport agent. Lite omits Realtime, Storage, Functions,
Studio, and Supavisor and caps the services' combined memory budgets near
1.3 GB. Full also runs the optional services and local team chat. The generated
`.env` and `.env.local-sync` files contain private server credentials; keep
them on the server computer and restrict the Windows account or POSIX file
permissions that can read them.

By default the app and API bind only to `127.0.0.1`. LAN mode binds only to the
selected server address, uses HTTP, and should stay on a trusted business
network. In Full/LAN mode, team messages are not private from other LAN users.
Cloud synchronization uses a separate outbound connection and continues when
internet is available in either mode. The generated `.env` records the unique
Docker volume names so a normal stop/start keeps the local database intact.

## After installation

In local-only mode, the app is at `http://127.0.0.1:8080` and the API is at
`http://127.0.0.1:8000`. In LAN mode, use the server IPv4 address shown by the
installer instead of `127.0.0.1`. The local node is registered to one business
in cloud control-plane metadata. In Full, team messages are written to
the local database while offline, pushed to the cloud when it is reachable, and
pulled back to other paired nodes. Pairing queues existing team-message
history and this supermarket's current catalog; cloud product and stock changes
continue syncing while the node is paired. Lite does not start team chat or
Realtime. Protocol v3 acknowledges an event
only after the local inbox stores it. A cash sale updates the local receipt
ledger, stock mirror, and outbox together; the node sync worker publishes the
sale when internet returns. Cloud sync is enabled by the platform administrator
as a one-time setup. Customers do not need to run SQL; if setup is unavailable,
contact support before pairing. Unsupported event types are quarantined in the
local inbox.

To stop the stack, run from the chosen installation folder:

```sh
docker compose --env-file .env --env-file .env.local-sync \
  -f docker-compose.yml -f docker-compose.local-business.yml down
```

This command stops containers but keeps the database and Storage data. Receipts
remain in the local ledger after shutdown; choose **All time** in Transaction
History to review sales from earlier days. Do not use `down -v` unless you
intend to delete the database. Automated backup, restore, and TLS certificates
still need work before production use. App-shell updates and rollback are
available through the owner update control described above. Local staff PINs
currently control app access only.

To rebuild the downloadable packages from the repository, build the frontend
from `frontend` with `npm run build`, then run `local-server/package-preview.ps1`
from PowerShell. The owner page links to all three ZIPs.
