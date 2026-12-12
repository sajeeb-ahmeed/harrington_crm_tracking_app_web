const baseUrl = (process.env.QA_BASE_URL || "https://crm.harrington.com.co").replace(/\/$/, "");

const response = await fetch(`${baseUrl}/api/local-login`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    Cookie: "harrington_session=qa-intentionally-stale-native-cookie",
    "X-Client-Platform": "native",
    "X-Harrington-App-Version": "1.5.1",
    "X-Harrington-Build-Number": "25",
  },
  body: JSON.stringify({
    email: "native-origin-qa@invalid.example",
    password: "qa-intentionally-invalid-password",
  }),
});

const body = await response.text();
if (response.status === 403 && /same-origin request is required/i.test(body)) {
  throw new Error("Native sign-in is still being rejected by browser same-origin protection.");
}
if (response.status !== 401) {
  throw new Error(`Expected credential validation HTTP 401, received ${response.status}: ${body.slice(0, 300)}`);
}

console.log(JSON.stringify({
  ok: true,
  baseUrl,
  status: response.status,
  result: "Native request passed same-origin middleware and reached credential validation.",
}));
