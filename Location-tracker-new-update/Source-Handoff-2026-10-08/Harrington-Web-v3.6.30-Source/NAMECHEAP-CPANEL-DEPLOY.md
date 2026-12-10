# Namecheap cPanel deployment — Harrington CRM 3.6.24

The release ZIP contains the verified source, `.next` production output, and `dist/server.mjs`. It intentionally excludes `node_modules`, environment files, uploads, QA evidence, and secrets.

## cPanel Node.js application

1. Create or update the Node.js application with Node.js 22.x.
2. Set the application root to the extracted release directory.
3. Set the application URL to `https://marketing.harrington.international`.
4. Set the startup file to `app.js`.
5. Add the values from `.env.production.example` through cPanel Environment Variables. Use the real database, session secret, maps key, and Cloudflare TURN credentials.
6. Run `npm ci --omit=dev` in the application root. The included production build can start without compiling on the server.
7. Restart the Node.js application.

For a clean server-side rebuild, install all dependencies temporarily and run `npm run namecheap:build`, then restart. Never upload `.env`, `.env.local`, or another file containing secrets.

## Verification

- `https://marketing.harrington.international/api/health` must return `ok: true` and version `3.6.24`.
- Sign in, open People → Users, and open Add team member.
- Submitting an incomplete form must show inline field guidance without a browser-native popup.
- Create a real employee only after selecting Base location and entering Territory.
- Confirm `https://marketing.harrington.international/api/realtime-health` reports the expected Socket.IO and call-relay state.

