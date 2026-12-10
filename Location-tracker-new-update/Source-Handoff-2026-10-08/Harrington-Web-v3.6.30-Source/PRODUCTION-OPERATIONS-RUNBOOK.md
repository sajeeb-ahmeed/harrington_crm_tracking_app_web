# Harrington CRM production operations

## Daily status review

Open **Administration → System health → Production readiness**. Resolve every
red item before a field shift. Amber backup or storage items require an
operations review but do not hide the underlying evidence.

The readiness endpoint is protected by the audit-log permission and returns
only safe status metadata. Database passwords, session secrets and TURN API
tokens are never returned to the browser.

## Database backup and restore verification

1. Take a cPanel database backup before every deployment and at least daily.
2. Download and retain the backup outside the hosting account.
3. Restore it to an isolated database or staging account.
4. Run `npm run db:health` and `npm run db:verify` against that restored copy.
5. Set `BACKUP_LAST_VERIFIED_AT` to the successful UTC ISO timestamp and restart
   the application. Set `BACKUP_MAX_AGE_HOURS` to the company's recovery target.

`npm run backup:database` is an additional JSON export for operational review;
it is not a substitute for the provider's complete database backup. Uploaded
profile and chat media under `UPLOAD_ROOT` must be backed up separately.

## Deployment gate

Before switching traffic, run:

```text
npm ci
npm run namecheap:build
npm run qa:regression
npm run audit:prod
```

After restart, verify `/api/health`, sign in as an authorized administrator,
and confirm the Production readiness panel. A failed database, session-origin,
or TURN relay check means the release is not operationally ready.
