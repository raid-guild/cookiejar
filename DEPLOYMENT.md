# CookieJar Railway deployment

Live URL: https://cookiejar.raidguild.org

Railway service domain: https://cookiejar-production.up.railway.app

- Project: `91ce093b-1fed-44da-8dc2-ae88e0031d10` (RaidGuild Playground)
- Environment: `production` / `dbcd38e4-6d53-4129-88af-e431d2fd68f3`
- Service: `cookiejar` / `79e922c2-7554-4efe-bf46-d0ccfc3d2056`
- Successful deployment: `31f87b43-5ac5-4687-b0ed-161449c039af`
- Volume: `cookiejar-volume` / `6619215c-cf5c-435d-9cee-d125b36f4adc`, mounted at `/data`
- Database: `/data/cookiejar.sqlite` (SQLite WAL files use the same volume)
- Single replica, public port 8080, health endpoint `/api/health`

Verified on December 10, 2026: Railway reported SUCCESS; HTTPS root, About, demo, direct Gnosis jar route, and health returned 200; signed-out My Jars returned 401. The deployed process reports the database exists at the persistent path. Secure cookie flags and foreign-origin protections were checked without a wallet session. All 21 local tests, TypeScript checks, frontend build, and Docker build passed; the Docker container's health and deep links also passed.

No Safe configuration transaction, wallet signature, or token transfer was performed. Safe signer setup is documented at `/about#gnosis-setup`. Existing local records were not uploaded; the deployed SQLite database starts fresh.

Keep this service attached to its volume across redeployments. Back up the SQLite database using a consistent SQLite backup procedure; no automated backup schedule was configured by this deployment.

## Signer administration update

Per-jar administration is available at `/jar/:network/:safe/admin`; `/demo/admin` is isolated illustrative UI. Current Safe owners can inspect policies and prepare a Safe Transaction Builder JSON batch, then import it into Safe for threshold approval. No onchain configuration is submitted by the app. Token-only revocation preserves unrelated allowances. Re-enabling a disabled module requires review of existing policies.

The final deployed admin reader was checked against the example Gnosis Safe through public RPC from Railway: Safe v1.5.0, threshold 2 with 3 owners, approved module disabled, no delegates, complete enumeration. The admin-state and batch-preparation APIs reject signed-out requests with 401.

Footer update: shared Built by RaidGuild credit on the app, About, and Admin pages uses the unmodified official crossed-swords SVG from the RaidGuild brand gallery. Live SVG hash matched the local official asset; build and TypeScript checks passed.

Canonical domain update: Railway custom domain `cookiejar.raidguild.org` is active. Production `APP_ORIGIN` is `https://cookiejar.raidguild.org`; canonical-domain protected requests return 200 with Secure cookie flags. The previous Railway origin is no longer the allowed origin for browser mutations.
