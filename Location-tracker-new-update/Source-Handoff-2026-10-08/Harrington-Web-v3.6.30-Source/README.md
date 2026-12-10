# Harrington Sales & Marketing CRM 3.5.2

Harrington CRM is a role-based field-sales and employee-operations system. The web application uses Next.js 16, React 19, TypeScript, Express, Socket.IO, and MySQL/MariaDB. The installable Expo mobile client is in `harrington-field/`.

## Start here

- [Documentation index](docs/INDEX.md)
- [Installation and run guide](docs/INSTALLATION-AND-RUN.md)
- [Super Admin guide](docs/SUPER-ADMIN-GUIDE.md)
- [User guide](docs/USER-GUIDE.md)
- [Mobile field app guide](docs/MOBILE-FIELD-GUIDE.md)
- [Operations, passwords, and backups](docs/OPERATIONS-AND-BACKUP.md)
- [QA and release guide](docs/QA-AND-RELEASE.md)

## Quick local start

Requirements: Node.js 22.9+, npm 10+, and MySQL 8 or compatible MariaDB.

```powershell
cd D:\CRM_UPDATE\CRM-V4
Copy-Item .env.example .env.local
npm ci
npm run db:health
npm run db:schema
npm run dev
```

Edit `.env.local` before the database commands. Set the database connection, a random `SESSION_SECRET` of at least 32 characters, the allowed web origins, and the initial Super Admin values. Open `http://localhost:3000` after the server reports that it is ready.

The development mobile app uses a separate terminal:

```powershell
cd D:\CRM_UPDATE\CRM-V4\harrington-field
npm ci
npm start
```

A physical phone cannot use the computer's `localhost`; its mobile `.env` must contain the computer's LAN address, such as `http://192.168.0.70:3000`, and both devices must be on the same network.

## Main capabilities

- Employees, roles, permissions, departments, manager hierarchy, and scoped access
- Clients, visits, follow-ups, protected one-client/one-catalog allocation, and reports
- GPS-backed attendance and policy-controlled field tracking
- Direct/group messages, notifications, tasks, announcements, and leave operations
- Audit logs, session invalidation, local password reset, data verification, and JSON backup
- Responsive web interface and native Android/iOS field client

## Safety rules

- Never commit `.env`, `.env.local`, database exports, licenses, or real passwords.
- Schema upgrades are additive and non-destructive; normal restarts do not reset existing passwords.
- Back up the database before repair, migration, bulk import, or destructive administration.
- Do not run demo seed commands against production.
- Use a dedicated database ending in `_qa` or `_test` for integration tests.
- Android preview/production tracking uses the license-free Expo Location and TaskManager modules; physical-device background-permission testing is still mandatory.

## Project map

```text
app/                 Next.js UI and API route handlers
db/                  MySQL models, schema, defaults, and migrations
lib/                 Authentication, authorization, validation, and domain logic
scripts/             Database, QA, release, and operational tools
storage/uploads/     Persistent uploaded files
tests/               Behavioral, contract, security, and MySQL integration tests
harrington-field/    Expo native field application and EAS configuration
docs/                Canonical operator and user documentation
server.ts            Express + Next.js + Socket.IO server
```

For Hostinger production deployment, follow [HOSTINGER-PRODUCTION-DEPLOY.md](HOSTINGER-PRODUCTION-DEPLOY.md). This is a Node.js web application, not a static export.
