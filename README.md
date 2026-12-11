# CookieJar

Source: [raid-guild/cookiejar](https://github.com/raid-guild/cookiejar).

Live app: [cookiejar.raidguild.org](https://cookiejar.raidguild.org).

CookieJar is a spending desk for Safe Allowance Module transfers. Safe's normal m-of-n signers add approved spenders and set each spender's allowance in Safe. CookieJar records a wallet-signed spending reason in SQLite before asking the spender's wallet to submit the transfer. The app never holds private keys.

## Run locally

Requires Node 20+. Install dependencies once, then start the API and Vite in separate terminals:

```sh
npm ci
npm run api
npm run dev
```

Open `http://127.0.0.1:5173/` for the real app, `/demo` for illustrative data with no wallet or database access, and `/about` for setup guidance. `/jar/gnosis/0x…` opens a specific Safe in real mode. The root page can recall your last selected network and Safe from that browser, but does not silently load an allowance.

## One-process deployment

```sh
npm ci
npm run build
PORT=4173 npm start
```

`npm start` serves the built app and `/api` from one Express process. Before binding to a nonlocal `HOST`, set an exact `APP_ORIGIN` (for example `https://cookiejar.example.org`) and put TLS in front of Node. Nonlocal origins must use HTTPS; session cookies get `Secure` on HTTPS. `DATABASE_PATH` can point to a durable SQLite file; the default is `data/spend.sqlite` relative to the working directory. The server uses WAL and a busy timeout. Back up the database if signed records matter. No separate database service is needed.

`GET /api/health` checks database availability without exposing records. The server accepts browser writes only from the configured origin, and expires login challenges, sessions, and unused drafts. The environment examples are in `.env.example`. Only bind `HOST=0.0.0.0` when you are ready to expose the app behind your TLS endpoint; local development binds to loopback.

Shareable links contain only the network and Safe address. Names in **My Jars** are personal to the wallet that signed in and are saved in this CookieJar instance's SQLite database. On localhost, links work only on the computer running the app; a deployed app can share its own public origin. Saving a jar is a bookmark operation and grants no spending access.

## Safe setup and compatibility

The configured networks are Ethereum USDC, Gnosis **USDC.e**, Optimism USDC, and Base USDC. Gnosis USDC.e differs from legacy bridged USDC. Contract addresses live in `server/config.js`. The approved Allowance Module v1.0.0 address is `0x691f59471bfd2b7d639dcf74671a2d648ed1e331` from Safe's [module changelog](https://github.com/safe-fndn/safe-modules/blob/main/modules/allowances/CHANGELOG.md). The app checks deployed code, module version, Safe-enabled status, token decimals, and the connected wallet's delegate allowance before live spending. Safe's standard spending-limit UI may enable a different module version; check the enabled address and version before using this app. Existing older modules are rejected.

For a 100 USDC/day policy, the Safe signers add each approved spender, select the exact configured token, set 100 USDC, and choose a 1,440-minute reset. CookieJar shows the actual onchain limit rather than assuming it. Each spender needs network gas to submit a transfer. The first version supports injected EOA wallets, one configured token per network, and no gas reimbursement. Smart-contract delegates, WalletConnect, and alternate USDC variants are not implemented.

The `/about` page links to a Gnosis Safe example. It is only a link; it is not automatically saved or configured. The `/about` walkthrough explains how signers can configure that or another Gnosis Safe; check its live module, allowance, and balance before spending.

Reasons are required inside CookieJar, stored with a wallet signature, and verified against onchain transaction details. Someone can bypass the reason ledger by calling the Allowance Module directly. Direct module transfers are therefore outside CookieJar's recorded activity. A payment uses one reason signature and one onchain transaction approval: the module accepts an empty transfer signature when the approved spender is the transaction caller. The reason records the allowance nonce at signing, but the direct transfer is not bound to that nonce. If another spend advances it before execution, CookieJar marks a successful matching transfer as **executed, record mismatch** and warns that funds were sent. Older transfers with a typed transfer signature remain verifiable.

## Checks

```sh
npm test
npx tsc --noEmit
npm run build
npm run check:networks
```

`check:networks` only reads public RPCs for chain ID, module code/version, token code, and token decimals. It never connects a wallet or sends a transaction. Live transfer submission still requires a funded test Safe and a person to approve it in their wallet; no transfer was made while building this app.

## Railway deployment

The repository includes a multi-stage Node 22 `Dockerfile` and `railway.json`. Railway builds the frontend and installs production Node dependencies (including native `better-sqlite3`) inside the image. It runs one Express process for the app and API. Keep **one replica** while using a single SQLite volume.

Attach a persistent Railway volume at `/data`. Configure these service variables:

```text
HOST=0.0.0.0
NODE_ENV=production
DATABASE_PATH=/data/cookiejar.sqlite
APP_ORIGIN=https://cookiejar-production.up.railway.app
```

Railway sets `PORT` for the service; the current service uses `PORT=8080`. `APP_ORIGIN` must exactly match the public browser origin, with no trailing slash or path. On HTTPS, CookieJar sets `Secure` on session cookies. The volume is mounted at runtime, so database files must not be created during the build. Railway mounts `/data` as root; the image runs as root to write there. The `.dockerignore` and `.railwayignore` exclude local databases, credentials, and generated artifacts from upload.

Open `/api/health` after deployment, then `/about` and a jar link. A green health check confirms the Node server and SQLite connection, not Safe-module compatibility or a successful live transfer. Run `npm run check:networks` for a read-only check of the four configured public RPCs. Before any real spend, connect an approved wallet and let the allowance load automatically and verify the actual allowance. No real transfer was performed during development.

The Gnosis-specific signer procedure is on `/about`. In Transaction Builder, the Safe itself calls `enableModule(address)` if needed, then calls the approved module’s `addDelegate(address)` and `setAllowance(address,address,uint96,uint16,uint32)` for each spender. For 100 USDC.e per 1,440-minute period, the base-unit amount is `100000000`, the USDC.e address is `0x2a22f9c3b484c3629090feed35f17ff8f88f76f0`, and reset base is `0`. Each action has native value `0` and operation `CALL`; the Safe threshold signs and executes the batch. Check that Safe's standard spending-limit UI enabled the exact compatible v1.0.0 module address before using it with CookieJar.

## Footer brand asset

The Built by RaidGuild footer uses the unmodified official Moloch 800 crossed-swords symbol from https://www.brand.raidguild.org/assets/logos/symbol-m800.svg, linked from the official logo gallery at https://www.brand.raidguild.org/logos. The local asset is `public/raidguild-crossed-swords.svg`.

## Portal registration

CookieJar is registered as a public, no-auth prototype in Portal, with a thumbnail matching the app's 1200x630 unfurl image. Registration metadata is in `integrations/portal/registration.json`; the reusable payload is in `integrations/portal/module.json`. Optional profile-attribution findings and registration steps are in `integrations/portal/README.md`. Profile handoff is not enabled, and Portal signup is not required to use CookieJar.

### Queue in Safe

A current Safe owner can stage and prepare the allowance batch, select **Queue in Safe**, review the Safe, network, nonce and calls, then sign the Safe transaction in their connected wallet. CookieJar sends the signed proposal to the Safe Queue Service. The remaining Safe owners approve and execute it in Safe. JSON download and Transaction Builder import remain available as a fallback. Direct queueing supports Safe v1.3–v1.5 on the four configured networks. The server uses the official MultiSendCallOnly deployment for multiple calls and compares the EIP-712 transaction hash with the Safe contract before asking for a signature. The queue draft expires after ten minutes.

The Safe Queue Service accepts anonymous API access with lower rate limits. For production volume, configure a server-only `SAFE_API_KEY`. No signing key is held by CookieJar.

## Optional supporter pass

The About page links to the canonical [CookieJar supporter pass](https://store.raidguild.org/products/cookiejar-supporter-pass). This is an informational link only: CookieJar does not read payment state, issue claims, or display purchase/profile badges. Purchase is optional and never gates use.

Future badge integration must keep two independent informational states:

- **Portal profile:** consented, currently verified public wallet association, independent of purchase. Remove when verification is lost.
- **CookieJar supporter:** active, claimed purchase, verified through a bounded, authenticated Commerce status contract. Invalidate cached state on refunds or claim changes; remove the badge after refund or loss of the active claim.

Neither badge changes Safe permissions, voting, or CookieJar functionality. Acceptance: guests can use CookieJar without purchase; an opted-in verified profile can show its Portal badge without buying; an active claimed purchase can show the supporter badge independently. These badge features are not active yet.

## Public jar links

A shared `/jar/<network>/<safe>` link shows the configured six-decimal token balance and submitted CookieJar payment records without wallet sign-in. The records list displays date, status, full spender and recipient wallet addresses, amount, and transaction link. It is a ledger of payments recorded through CookieJar, not a complete index of direct Allowance Module transfers. The public balance uses a 30-second in-memory cache (7 seconds for failures), with four concurrent reads and a 40-miss-per-minute budget per server instance. No blockchain log scan is performed for the records list.

`GET /api/history` is public but sends `Cache-Control: private, no-store` and `Vary: Cookie`. Anonymous and unrelated viewers receive only submitted transaction metadata, with `reason: null` and `reasonVisible: false`. A current Safe owner sees all reasons and unsubmitted records. A currently registered spender with a positive onchain limit sees reasons and unsubmitted records for their own wallet, even when the current period's allowance is exhausted. Revoked or zero-limit wallets lose this view; failed permission checks hide reasons. The API projects only the documented record fields and excludes signatures, signed messages, nonce, and internal errors. Transaction hashes and record IDs are never used as authorization. Allowance and record mutations still require the existing authenticated wallet permissions. Saved jar names remain personal.
