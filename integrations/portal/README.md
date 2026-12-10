# Portal module registration

CookieJar was registered on December 10, 2026 as a public external prototype with authentication disabled. The module record is ID 62 and its thumbnail is Media ID 382. The anonymous public catalog entry, canonical launch URL, and thumbnail were verified. `module.json` is the reusable registration payload; `registration.json` records the verified production registration. Check the authenticated registry before any future create to avoid duplicates.

Canonical app URL: https://cookiejar.raidguild.org

## Initial registration

Use an authorized editor/admin automation identity at https://portal.raidguild.org. Check the `modules` collection for slug `cookiejar` and the name before writing. POST the prepared JSON to `/api/modules`, or PATCH an existing CookieJar record rather than making a duplicate. Verify the saved record and `/api/public/modules` projection; public catalog caching can take five minutes.

The record is public, external, and `authMode: none`, so the Portal card opens CookieJar directly. CookieJar's wallet sign-in, Safe permissions, and My Jars work independently of Portal signup. `prototype` reflects that no live wallet transfer has been verified during development; changing an enabled module to active/experimental can trigger Portal notifications and should be an explicit editorial decision.

Portal's ops skill requires a dedicated automation identity for automated publishing. The module collection requires editor/admin rights; an agent role alone is insufficient. Do not grant roles, use human credentials for automated publishing, or bypass collection access to register the module.

## Optional profile attribution: defer until useful

Portal already implements a short-lived signed launch (HS256 JWT and optional signed state). It is separate from module registration and is not full OAuth/OIDC. CookieJar does not currently consume it.

If contributor names/profile links would materially improve spending review, add an opt-in profile attachment while retaining direct wallet-only access. A profile must never grant Safe spending/admin rights. Include a chosen profile attribution snapshot in the spender's signed reason, and allow profile disconnection without disabling payments.

An implementation needs a server-verified launch token and one-use state bound to the initiating CookieJar wallet session; issuer, audience, type, module, expiry and replay checks; a shared secret in both services; token removal from browser URLs; explicit consent; and a small SQLite association. Collect profile/user IDs, handle/name, wallet association, and verification time only. Email, credentials and Portal roles are unnecessary.

Portal currently supplies only the profile's verified DAO wallet on Gnosis (chain 100). It does not prove every possible spending-wallet association. A matching wallet can be labeled a verified match; a different wallet needs a separate signed linking statement and accurate labeling.

Portal module records have one auth mode: changing the public record to `signed_launch` makes its Portal launch require login, although direct CookieJar visits could remain wallet-only. Keep the public no-auth launch initially; design the optional connect flow separately rather than quietly turning the catalog link into a signup requirement.

## Sources

- [Module schema](https://github.com/raid-guild/portal/blob/staging/src/collections/Modules.ts)
- [Module access](https://github.com/raid-guild/portal/blob/staging/src/access/modules.ts)
- [Launch behavior](https://github.com/raid-guild/portal/blob/staging/src/app/%28frontend%29/modules/moduleDisplay.ts)
- [Integration guide](https://github.com/raid-guild/portal/blob/staging/docs/external-module-integration-guide.md)
- [Actual launch route](https://github.com/raid-guild/portal/blob/staging/src/app/%28frontend%29/api/modules/%5Bslug%5D/launch/route.ts)
- [Ops skill](https://github.com/raid-guild/portal/blob/staging/.agents/skills/portal-ops-skill/SKILL.md)

## Social preview

CookieJar publishes Open Graph and Twitter large-image metadata referencing `https://cookiejar.raidguild.org/og-cookiejar.png`. The 1200x630 image and editable outlined SVG source are in `public/og-cookiejar.png` and `public/og-cookiejar.svg`. The Portal thumbnail uses the same reviewed artwork. No private wallet or payment data is included.
