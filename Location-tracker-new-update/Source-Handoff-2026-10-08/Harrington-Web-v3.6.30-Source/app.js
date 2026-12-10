// Hostinger-compatible Node startup file. LiteSpeed loads the entry file with
// require(), so this ESM graph must stay synchronous. Runtime TypeScript is
// intentionally avoided because Hostinger does not preserve execute permission
// for the esbuild binary used by tsx in the deployed application directory.

process.env.NODE_ENV ||= "production";

void import("./dist/server.mjs").catch((error) => {
  console.error("Harrington CRM failed to start", error);
  process.exitCode = 1;
});
