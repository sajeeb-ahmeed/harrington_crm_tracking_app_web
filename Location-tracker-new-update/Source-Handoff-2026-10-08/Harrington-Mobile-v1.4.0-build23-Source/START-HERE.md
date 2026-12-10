# Harrington source handoff — 8 October 2026

## What these files are

Separate current working-source snapshots: web v3.6.30 and mobile v1.4.0 / native build 23, including the latest mobile reliability fixes. These are not claims of zero bugs or byte-identical deployed server source. SOURCE-MANIFEST.json records hashes of included original files. Existing uncommitted source changes are included.

No live system is changed by this handoff. Preserve the original projects for current production maintenance. Multi-company work belongs only in workspaces/Harrington-MultiCompany.

## Excluded deliberately

Actual environment files, passwords, signing keys, credentials.json, node_modules, build output, caches, user-upload storage and database records. This is a source backup, NOT a complete disaster-recovery backup. Keep production environment settings, database/uploads backups and Android release signing credentials separately in secure storage. The original files have not been deleted. Historical QA scripts may refer to dedicated test accounts; treat the source archives as private.

## Web setup

Extract the web ZIP to its own folder. Use Node 22 and npm ci. Fill an environment file from .env.example with a dedicated local database before npm run dev. For an authorized production deployment use NAMECHEAP-CPANEL-DEPLOY.md, supply production environment privately, then npm run build. No prebuilt .next/dist are included: do not upload this source ZIP expecting the old deployment workflow without rebuilding. Never seed/reset the live database during local testing.

## Mobile setup

Extract the mobile ZIP separately. Use Node 22.13+ and npm ci (postinstall applies native compatibility patches). Configure EXPO_PUBLIC_BASE_URL explicitly. Native Android source, Gradle wrapper, custom modules and Expo plugins are included. Android Studio requires the Android SDK and compatible JDK (QA used JDK 17). Restore authorized release signing credentials separately for a production APK; do not replace them with a debug key. npm run typecheck and node --test scripts/network-recovery.test.mjs run the scoped checks.

## Latest mobile OTA and limitations

Production Android runtime 1.4.0 update: 01a11af7-6bd4-7e5a-859b-78d562086c15; group de7a478d-cd96-4e32-89e8-4418fd8b15b6. Published and Expo manifest verified. Compatible installed production apps receive it without reinstall; older runtimes are not covered. See LATEST-QA-STATUS.md for tested paths and unresolved physical-device acceptance. This handoff does not publish another OTA or deploy web changes.

## New workspace

The new workspace is a development copy, not yet a completed multi-company product. It must use dummy companies, a new local database, and a distinct emulator application ID. No production credentials, release signing keys or production Expo project association should be added. Start with tenant isolation and cross-company access tests before registration/branding UI.
