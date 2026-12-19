# Harrington CRM + Field App — VPS-এ ডিপ্লয়ের সম্পূর্ণ গাইড

এই গাইড একজন মানুষ বা ব্রাউজার-চালিত AI এজেন্ট — দুজনেই ধাপে ধাপে অনুসরণ করতে পারবে। প্রতিটা কমান্ড কপি-পেস্ট করার মতো করে দেওয়া।

---

## ০. যা যা লাগবে (শুরুর আগে)

| জিনিস | বিস্তারিত |
|------|----------|
| VPS | Ubuntu **22.04 বা 24.04**, কমপক্ষে **2 GB RAM, 2 vCPU, 25 GB ডিস্ক**, root (বা sudo) অ্যাক্সেস |
| VPS-এর টার্মিনাল | হোস্টিং প্যানেলের ব্রাউজার "Console / Web terminal" অথবা SSH |
| ডোমেইন | `marketing.harrington.international` (একই থাকছে) — DNS প্যানেলে ঢোকার অ্যাক্সেস |
| ইমেইল | HTTPS সার্টিফিকেটের (Let's Encrypt) নোটিশের জন্য একটা ইমেইল |
| পুরনো ডাটা | বর্তমান হোস্টিং-এর (cPanel/phpMyAdmin) MySQL ডাটাবেস এক্সপোর্ট করার অ্যাক্সেস |
| সোর্স কোড | নিচের ধাপ ১ |

> **নিরাপত্তা:** AI এজেন্টকে কাজ করতে দিলে VPS-এর root পাসওয়ার্ড, ডাটাবেস পাসওয়ার্ড বা GitHub টোকেন **চ্যাটে লিখে দেবেন না** — নিজে টার্মিনালে টাইপ করুন বা এজেন্টের নিরাপদ "secret" ফিচার ব্যবহার করুন। কাজ শেষে টোকেন মুছে দিন।

---

## ১. সোর্স কোড কোথায় পাবেন

**GitHub (পাবলিক রিপো):**
- রিপো: `https://github.com/sajeeb-ahmeed/harrington_crm_tracking_app_web`
- ব্রাঞ্চ: **`field-app-checkin-reliability-code`** (ডিফল্ট ব্রাঞ্চ, সর্বশেষ সব ফিক্স)
- রিপোর ভেতরে:
  - ওয়েব + সার্ভার: `Location-tracker-new-update/Source-Handoff-2026-10-08/Harrington-Web-v3.6.30-Source/`
  - মোবাইল অ্যাপ: `Location-tracker-new-update/Source-Handoff-2026-10-08/Harrington-Mobile-v1.4.0-build23-Source/` (ভেতরে ভার্সন 1.5.0 / build 24)
  - VPS কিট: ওয়েব ফোল্ডারের `deploy/vps/`

**সরাসরি zip (পিসিতে):** `D:\Harrington-location-track\Location-tracker-new-update\Source-Release-2026-12-10\`
- `Harrington-Web-v3.6.30-Source.zip` — VPS-এ এটাই লাগবে
- `Harrington-Mobile-v1.5.0-build24-Source.zip` — শুধু ভবিষ্যতে অ্যাপ আবার বিল্ড করতে

**তৈরি অ্যাপ (APK) — কর্মীদের জন্য:**
`https://marketing.harrington.international/downloads/harrington-field.apk`

---

## ২. DNS আগে VPS-এ পয়েন্ট করুন (সবার আগে!)

HTTPS সার্টিফিকেট পেতে ডোমেইন আগে থেকেই VPS-এর দিকে থাকতে হবে।

1. VPS-এর **পাবলিক IPv4** ঠিকানা নিন (হোস্টিং প্যানেলে দেখা যায়)।
2. ডোমেইনের DNS প্যানেলে `marketing` নামের **A রেকর্ড** বদলে VPS-এর IP দিন, TTL = 300।
3. **AAAA (IPv6) রেকর্ড** থাকলে মুছে দিন — যদি না নিশ্চিত হন VPS-এ IPv6 ঠিকমতো চালু আছে।
4. ৫–৩০ মিনিট অপেক্ষা করে যাচাই (যেকোনো পিসি থেকে):
   ```
   nslookup marketing.harrington.international 8.8.8.8
   ```
   উত্তরে VPS-এর IP এলে পরের ধাপে যান।

> কাটওভার সবচেয়ে ভালো রাতে, কর্মীরা চেক-আউট করার পর। DNS বদলের পর পুরনো সার্ভার কয়েক ঘণ্টা কিছু রিকোয়েস্ট পেতে পারে — তাই ধাপ ৫-এর ডাটা ট্রান্সফার DNS বদলের ঠিক আগে/পরে করুন।

---

## ৩. VPS-এ সোর্স আনুন (দুটো উপায়ের যেকোনো একটা)

VPS-এর টার্মিনাল খুলে root হিসেবে:

```bash
apt-get update && apt-get install -y git unzip
```

### উপায় A — GitHub থেকে (প্রস্তাবিত, পরের আপডেট সহজ)
রিপো এখন **পাবলিক**, তাই কোনো টোকেন বা পাসওয়ার্ড লাগবে না:
```bash
cd /root
git clone -b field-app-checkin-reliability-code https://github.com/sajeeb-ahmeed/harrington_crm_tracking_app_web.git harrington-repo
ln -sfn /root/harrington-repo/Location-tracker-new-update/Source-Handoff-2026-10-08/Harrington-Web-v3.6.30-Source /root/harrington-src
ls /root/harrington-src/deploy/vps
```

### উপায় B — zip আপলোড করে
হোস্টিং প্যানেলের File Manager / SFTP দিয়ে `Harrington-Web-v3.6.30-Source.zip` → VPS-এর `/root/`-এ আপলোড, তারপর:
```bash
cd /root && unzip -o Harrington-Web-v3.6.30-Source.zip
ln -sfn /root/Harrington-Web-v3.6.30-Source /root/harrington-src
ls /root/harrington-src/deploy/vps
```

`ls`-এ `setup-ubuntu.sh deploy.sh nginx systemd ...` দেখা গেলে ঠিক আছে।

---

## ৪. সার্ভার প্রস্তুত (একবারই)

```bash
cd /root/harrington-src/deploy/vps
sudo bash setup-ubuntu.sh marketing.harrington.international your-email@example.com
```

এটা নিজে নিজেই করে: Node.js 22, MySQL (শুধু লোকাল), Nginx, HTTPS সার্টিফিকেট + অটো-রিনিউ, ফায়ারওয়াল (শুধু 22/80/443), সঠিক ঘড়ি, ডাটাবেস + ইউজার + শক্তিশালী পাসওয়ার্ড, সেশন সিক্রেট, সার্ভিস, প্রতিদিনের ব্যাকআপ, প্রতি মিনিটের হেলথ-চেক।

শেষে `Done.` দেখাবে। certbot এরর দিলে → ধাপ ২-এর DNS এখনো ছড়ায়নি; কিছুক্ষণ পরে আবার একই কমান্ড চালান (বারবার চালানো নিরাপদ)।

### সেটিংস দেখে নিন
```bash
nano /opt/harrington/shared/.env.local
```
এগুলো যেন থাকে (টেমপ্লেটে আগে থেকেই আছে):
```
ALLOWED_ORIGINS=https://marketing.harrington.international
TRUST_PROXY_HOPS=2
MINIMUM_FIELD_APP_BUILD=25
MOBILE_UPDATE_ENFORCEMENT=REQUIRE_UPDATE
MOBILE_ANDROID_APK_URL=
```
লাগলে বসান: `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=` (ম্যাপ), কলের TURN সেটিংস। **`DB_PASSWORD` আর `SESSION_SECRET` বদলাবেন না** — setup নিজে বানিয়েছে।
সেভ: `Ctrl+O`, Enter, `Ctrl+X`।

---

## ৫. পুরনো ডাটা আনা (বর্তমান হোস্টিং থেকে)

### ৫.১ পুরনো সার্ভার থেকে এক্সপোর্ট
cPanel → **phpMyAdmin** → বাঁদিকে ডাটাবেস সিলেক্ট → **Export** → Method: *Custom* → Format: SQL → Output: *Save as file*, Compression: *gzipped* → Go।
(SSH থাকলে: `mysqldump --single-transaction -u USER -p DBNAME | gzip > harrington.sql.gz`)

### ৫.২ VPS-এ ইমপোর্ট
ফাইলটা VPS-এর `/root/`-এ আপলোড করে:
```bash
DBPASS=$(grep '^DB_PASSWORD=' /opt/harrington/shared/.env.local | cut -d= -f2-)
gunzip -c /root/harrington.sql.gz | MYSQL_PWD="$DBPASS" mysql -u harrington harrington_crm
MYSQL_PWD="$DBPASS" mysql -u harrington harrington_crm -e "SHOW TABLES;" | head
```
টেবিলের তালিকা (crm_users ইত্যাদি) দেখা গেলে সফল।

### ৫.৩ পুরনো ডাটা আনবেন না (একদম নতুন শুরু) — তাহলে প্রথম অ্যাডমিন বানান
`.env.local`-এ সাময়িকভাবে:
```
PROVISION_SUPERADMIN=true
SUPERADMIN_EMAIL=admin@your-company.com
SUPERADMIN_PASSWORD=<১২+ অক্ষর, বড়-ছোট হাতের অক্ষর ও সংখ্যা>
```
ধাপ ৬-এর পর লগইন কাজ করলে `PROVISION_SUPERADMIN=false` করে `systemctl restart harrington-crm`।

---

## ৬. ডিপ্লয়

```bash
sudo bash /root/harrington-src/deploy/vps/deploy.sh /root/harrington-src
```
এটা: বিল্ড → ডাটাবেস ব্যাকআপ → চালু → **৬০ সেকেন্ডে সুস্থ না হলে নিজে আগের ভার্সনে ফেরত যায়।** প্রথমবার ৫–১০ মিনিট লাগতে পারে (প্যাকেজ নামানো + বিল্ড + ডাটাবেস ইনডেক্স তৈরি)।

শেষে `{"ok":true,...}` দেখালে সফল।

---

## ৭. যাচাই

### ৭.১ স্বয়ংক্রিয় চেক (VPS থেকেই)
```bash
cd /opt/harrington/current && node deploy/vps/preflight.mjs marketing.harrington.international
```
শেষ লাইনে **`READY`** আসতে হবে। কোনো `FAIL` থাকলে নিচের "সমস্যা হলে" দেখুন।

### ৭.২ হাতে-কলমে
1. ব্রাউজারে `https://marketing.harrington.international` → অ্যাডমিন লগইন → **Location** পেজ খুলুন।
2. একটা ফোনে পুরনো অ্যাপ মুছে নতুন APK ইনস্টল ([লিংক](https://marketing.harrington.international/downloads/harrington-field.apk)) → লগইন → Agree → লোকেশন অনুমতি।
3. **মোবাইল ডাটায়** Check in → একটু হাঁটুন → অ্যাডমিনের ম্যাপে নড়াচড়া দেখুন (১০–২০ সেকেন্ডের মধ্যে)।
4. **Wi-Fi**-তে Check out → আবার Check in → **হটস্পটে** Check out।
5. পুরনো অ্যাপ (যদি কারো ফোনে থাকে) খুললে "নতুন অ্যাপ ইনস্টল করুন" বার্তা দেখাবে — এটাই ঠিক।

---

## ৮. কর্মীদের জানাতে
> পুরনো Harrington Field অ্যাপ আনইনস্টল করুন। এই লিংক থেকে নতুন অ্যাপ নামিয়ে ইনস্টল করুন: https://marketing.harrington.international/downloads/harrington-field.apk
> ইনস্টলের সময় ফোন "Install unknown apps" অনুমতি চাইলে Allow দিন। তারপর নিজের ইমেইল/পাসওয়ার্ডে লগইন করে Agree চাপুন ও লোকেশন অনুমতি দিন।

---

## ৯. পরে আপডেট দেওয়া

**সার্ভার/ওয়েব আপডেট (GitHub থেকে):**
```bash
cd /root/harrington-repo && git pull
sudo bash /root/harrington-src/deploy/vps/deploy.sh /root/harrington-src
```

**অ্যাপের ছোট আপডেট (সব ফোনে নিজে থেকে যাবে):** মোবাইল সোর্স ফোল্ডারে (ডেভেলপারের পিসিতে):
```
npx eas-cli@22.2.0 update --channel production --message "কী বদলালো"
```
**অ্যাপের বড় আপডেট (নতুন APK):** `version` আর `versionCode` বাড়িয়ে মোবাইল সোর্স ফোল্ডারে এক কমান্ড:
```
npm run release:android
```
এটা নিজে বিল্ড করে, APK এই সার্ভারে রাখে আর নতুন ভার্সন ঘোষণা করে। 1.5.3 বা নতুন অ্যাপ নিজে থেকে নামিয়ে চেক-আউটের পর ইনস্টল করে। `MOBILE_ANDROID_APK_URL` খালি রাখতে হবে।

**নেটওয়ার্ক:** সাইট চলে Cloudflare Tunnel দিয়ে (`deploy/vps/tunnel`)। `marketing` রেকর্ড আবার সরাসরি সার্ভারের IP-তে নেবেন না, তাহলে অনেক Robi/Airtel ফোন ঢুকতে পারবে না।

---

## ১০. প্রতিদিনের দরকারি কমান্ড
```bash
systemctl status harrington-crm --no-pager      # চলছে কি না
journalctl -u harrington-crm -n 100 --no-pager  # সর্বশেষ লগ
curl -s http://127.0.0.1:3000/api/health         # সুস্থ কি না
ls -lh /opt/harrington/shared/backups            # ব্যাকআপ (প্রতিদিন রাত ২:৩০, ১৪ দিন)
tail -n 50 /var/log/nginx/harrington.error.log   # ওয়েব সার্ভারের এরর
```
আগের ভার্সনে ফেরত: `ls /opt/harrington/releases` → `ln -sfn /opt/harrington/releases/<পুরনো> /opt/harrington/current && systemctl restart harrington-crm`

---

## ১১. সমস্যা হলে

| লক্ষণ | কারণ / সমাধান |
|------|---------------|
| setup-এ certbot ব্যর্থ | DNS এখনো VPS-এ আসেনি (ধাপ ২)। `nslookup` দিয়ে যাচাই করে আবার setup চালান |
| `deploy.sh` "not healthy" দিয়ে rollback | `journalctl -u harrington-crm -n 80` দেখুন। সাধারণ কারণ: `.env.local`-এ ভুল মান, ডাটাবেস ইমপোর্ট অসম্পূর্ণ |
| preflight-এ WebSocket FAIL | Nginx কনফিগ বদলানো হয়েছে কি না দেখুন: `nginx -t && systemctl reload nginx` |
| preflight-এ IPv6 FAIL | DNS থেকে AAAA রেকর্ড মুছে দিন |
| কর্মীরা "Sign-in paused" দেখছে | ৫ বার ভুল পাসওয়ার্ড — অ্যাডমিন প্যানেল থেকে পাসওয়ার্ড রিসেট করলেই খুলে যায় |
| সবাই একসাথে "Too many requests" | `.env.local`-এ `TRUST_PROXY_HOPS=2` আছে কি না দেখুন (Cloudflare "Proxied" থাকলে 2) |
| লগে "Lock wait timeout" | অ্যাপ নিজে রিট্রাই করে; বারবার দেখা গেলে লগসহ ডেভেলপারকে জানান |

**গুরুত্বপূর্ণ নিয়ম:** অ্যাপ **একটাই প্রসেসে** চলবে (systemd সার্ভিস যেভাবে আছে)। PM2 cluster বা একাধিক কপি চালাবেন না — অ্যাডমিন লাইভ ম্যাপ নড়াচড়া মিস করবে।

---

## ১২. AI এজেন্টকে দেওয়ার জন্য সংক্ষিপ্ত নির্দেশ (কপি-পেস্ট)

> You are deploying Harrington CRM to an Ubuntu VPS for the domain marketing.harrington.international. Follow the file `VPS-DEPLOY-GUIDE-BN.md` exactly, section by section, in the VPS's own browser terminal:
> 1) Confirm `nslookup marketing.harrington.international 8.8.8.8` returns this VPS's IP before anything else; if not, stop and ask me.
> 2) Install git/unzip; clone the public repo exactly as in section 3, option A (no token needed).
> 3) Run `deploy/vps/setup-ubuntu.sh marketing.harrington.international <email>`; do not change DB_PASSWORD or SESSION_SECRET in `/opt/harrington/shared/.env.local`.
> 4) Import the old database dump I provide (section 5.2).
> 5) Run `deploy/vps/deploy.sh /root/harrington-src`, then `node deploy/vps/preflight.mjs marketing.harrington.international` from `/opt/harrington/current`. Report the full preflight output.
> Do not run PM2 or multiple app copies, do not open ports other than 22/80/443, and stop and ask me before deleting anything or changing DNS.
