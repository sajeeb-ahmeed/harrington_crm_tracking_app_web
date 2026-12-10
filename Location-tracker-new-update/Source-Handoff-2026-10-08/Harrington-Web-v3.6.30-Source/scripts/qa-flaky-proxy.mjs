// QA ONLY: a deliberately bad network between phones and the server.
//   node scripts/qa-flaky-proxy.mjs <listenPort> <targetPort> [badness 0..1]
// One request per connection (like a phone hopping between networks). Each
// request, at random: forward normally, delay 1-8 s, drop the connection
// AFTER the request reached the server (response lost), hang without
// answering, or trickle the response at ~2 KB/s (2G/EDGE).
import net from "node:net";

const LISTEN = Number(process.argv[2] || 3300);
const TARGET = Number(process.argv[3] || 3000);
const BAD = Number(process.argv[4] || 0.35);
const stats = { total: 0, normal: 0, delay: 0, dropAfterRequest: 0, hang: 0, trickle: 0 };
const KEEP_ALIVE = /\r\nconnection: *keep-alive/i;
const CLOSE = "\r\nconnection: close";

function pick() {
  if (Math.random() > BAD) return "normal";
  const kinds = ["delay", "delay", "dropAfterRequest", "hang", "trickle"];
  return kinds[Math.floor(Math.random() * kinds.length)];
}

net.createServer((client) => {
  const mode = pick();
  stats.total += 1; stats[mode] += 1;
  const upstream = net.connect(TARGET, "127.0.0.1");
  const fail = () => { client.destroy(); upstream.destroy(); };
  client.on("error", fail); upstream.on("error", fail);
  const start = () => {
    let first = true;
    client.on("data", (chunk) => {
      if (first) {
        first = false;
        upstream.write(Buffer.from(chunk.toString("latin1").replace(KEEP_ALIVE, CLOSE), "latin1"));
        return;
      }
      upstream.write(chunk);
    });
    client.on("end", () => upstream.end());
    if (mode === "dropAfterRequest") {
      // The server receives and processes the request; the phone never hears back.
      upstream.on("data", () => setTimeout(fail, 0));
      return;
    }
    if (mode === "hang") {
      upstream.on("data", () => undefined); // swallow the response
      setTimeout(fail, 60_000);
      return;
    }
    if (mode === "trickle") {
      upstream.on("data", (chunk) => {
        upstream.pause();
        let offset = 0;
        const timer = setInterval(() => {
          if (client.destroyed) { clearInterval(timer); return; }
          client.write(chunk.subarray(offset, offset + 200));
          offset += 200;
          if (offset >= chunk.length) { clearInterval(timer); upstream.resume(); }
        }, 100);
      });
      upstream.on("end", () => setTimeout(() => client.end(), 3_000));
      return;
    }
    upstream.on("data", (chunk) => client.write(chunk));
    upstream.on("end", () => client.end());
  };
  if (mode === "delay") setTimeout(start, 1_000 + Math.random() * 7_000);
  else start();
}).listen(LISTEN, "0.0.0.0", () => console.log(`flaky proxy :${LISTEN} -> :${TARGET}, badness ${BAD}`));

setInterval(() => console.log(`proxy stats ${JSON.stringify(stats)}`), 30_000);
