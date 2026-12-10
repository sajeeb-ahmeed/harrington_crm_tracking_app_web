# Harrington CRM — VPS-এ লাইভ করার গাইড

এই ফোল্ডারে VPS-এ চালানোর সব কিছু আছে। Ubuntu 22.04 বা 24.04, কমপক্ষে 2 GB RAM / 2 vCPU (৫০–১০০ জন কর্মীর জন্য যথেষ্ট)।

| ফাইল | কাজ |
|------|-----|
| `setup-ubuntu.sh` | একবার চালাতে হয়: Node 22, MySQL, Nginx, HTTPS সার্টিফিকেট, ফায়ারওয়াল, ঘড়ি (NTP), সার্ভিস, ব্যাকআপ, হেলথ-চেক |
| `deploy.sh` | প্রতিটা আপডেট: বিল্ড → ডাটাবেস ব্যাকআপ → চালু → সুস্থ না হলে **আগের ভার্সনে নিজে থেকেই ফেরত** |
| `nginx/harrington.conf` | HTTPS, IPv4+IPv6, WebSocket (অ্যাডমিন লাইভ ম্যাপ), আসল IP ফরওয়ার্ড |
| `systemd/harrington-crm.service` | অ্যাপ সবসময় চালু, ক্র্যাশ করলে ৩ সেকেন্ডে রিস্টার্ট |
| `env.vps.example` | সেটিংস টেমপ্লেট (setup নিজেই পাসওয়ার্ড/সিক্রেট বানিয়ে বসায়) |
| `backup-mysql.sh` | প্রতিদিন রাত ২:৩০-এ ডাটাবেস ব্যাকআপ, ১৪ দিন রাখে |
| `healthcheck.sh` | প্রতি মিনিটে চেক; পরপর ২ বার ব্যর্থ হলে অ্যাপ রিস্টার্ট |
| `preflight.mjs` | লাইভের আগে/পরে যেকোনো পিসি থেকে চূড়ান্ত পরীক্ষা |

## ধাপ ১ — ডোমেইন
**পরামর্শ: বর্তমান ডোমেইন `marketing.harrington.international`-ই রাখুন, শুধু DNS-এর A রেকর্ড VPS-এর IP-তে বদলান।** তাহলে সবার ফোনের অ্যাপ নতুন করে ইনস্টল করতে হবে না — অ্যাপ এই ঠিকানাতেই কথা বলে।
নতুন ডোমেইন নিলে অ্যাপ নতুন `EXPO_PUBLIC_BASE_URL` দিয়ে আবার বিল্ড করে সবাইকে দিতে হবে।

- DNS-এ TTL আগে থেকে ৩০০ (৫ মিনিট) করে রাখুন, যেন বদল দ্রুত ছড়ায়।
- **IPv6 (AAAA রেকর্ড):** VPS-এ IPv6 ঠিকমতো চালু থাকলেই AAAA দিন। ভুল AAAA থাকলে যেসব মোবাইল নেটওয়ার্ক IPv6 আগে ব্যবহার করে, সেখানে লগইন/চেক-ইন হবে না। নিশ্চিত না হলে AAAA দেবেন না।
- Cloudflare ব্যবহার করলে "Proxied" (কমলা মেঘ) অবস্থায় `.env.local`-এ `TRUST_PROXY_HOPS=2` দিন; শুধু DNS হলে 1।

## ধাপ ২ — VPS প্রস্তুত (একবার)
লোকাল পিসি থেকে সোর্স ফোল্ডার VPS-এ পাঠান (node_modules ছাড়া):
```bash
rsync -av --exclude node_modules --exclude .next --exclude .env.local Harrington-Web-v3.6.30-Source/ root@VPS_IP:/root/harrington-src/
```
VPS-এ:
```bash
cd /root/harrington-src/deploy/vps
sudo bash setup-ubuntu.sh marketing.harrington.international your-email@example.com
```
এটা ডাটাবেস, ইউজার, শক্তিশালী পাসওয়ার্ড, সেশন সিক্রেট, HTTPS সার্টিফিকেট সব নিজে তৈরি করে।
তারপর `/opt/harrington/shared/.env.local` খুলে Google Maps key, কল (TURN) সেটিংস লাগলে বসান।

## ধাপ ৩ — পুরনো ডাটা আনা (বর্তমান সার্ভার থেকে)
পুরনো হোস্টিং-এর MySQL থেকে ডাম্প নিয়ে VPS-এ ঢোকান:
```bash
mysqldump --single-transaction -u OLD_USER -p OLD_DB > harrington.sql      # পুরনো সার্ভারে
mysql -u harrington -p harrington_crm < harrington.sql                      # VPS-এ (পাসওয়ার্ড .env.local-এ)
```
কাটওভারের দিন: কর্মীদের চেক-আউটের পর (রাতে) ডাম্প নিন → VPS-এ ঢোকান → DNS বদলান। অ্যাপ নিজেই আবার চেষ্টা করে, তাই কয়েক মিনিটের বিরতিতে ডাটা হারায় না (ফোনে জমা থাকে)।

## ধাপ ৪ — ডিপ্লয়
```bash
sudo bash /root/harrington-src/deploy/vps/deploy.sh /root/harrington-src
```
প্রথম চালুতে ডাটাবেস টেবিল ও নতুন ইনডেক্স নিজে তৈরি হয় (বড় ডাটায় কয়েক মিনিট লাগতে পারে)।
অ্যাডমিন অ্যাকাউন্ট প্রথমবার বানাতে (পুরনো ডাটা না আনলে): `.env.local`-এ `PROVISION_SUPERADMIN=true`, `SUPERADMIN_EMAIL` ও `SUPERADMIN_PASSWORD` (১২+ অক্ষর, বড়-ছোট হাতের অক্ষর ও সংখ্যা) দিয়ে একবার `systemctl restart harrington-crm`, তারপর আবার `false` করুন।

## ধাপ ৫ — চূড়ান্ত পরীক্ষা (যেকোনো পিসি থেকে)
```bash
cd Harrington-Web-v3.6.30-Source
node deploy/vps/preflight.mjs marketing.harrington.international
```
সব PASS হলে প্রস্তুত। এটা পরীক্ষা করে: DNS (IPv4/IPv6), HTTPS ও সার্টিফিকেটের মেয়াদ, HTTP→HTTPS, API, গতি, সার্ভারের ঘড়ি, রেট-লিমিট, অ্যাডমিন লাইভ ম্যাপের WebSocket।
তারপর হাতে: অ্যাডমিন লগইন → লাইভ ম্যাপ খুলুন → একটা ফোনে **মোবাইল ডাটা দিয়ে** চেক-ইন, হাঁটুন, ম্যাপে নড়াচড়া দেখুন → **Wi-Fi-তে** চেক-আউট → **হটস্পটে** আবার চেক-ইন/আউট।

## প্রতিদিনের কাজ / সমস্যা হলে
```bash
systemctl status harrington-crm          # চলছে কি না
journalctl -u harrington-crm -n 100      # সর্বশেষ লগ
curl -s http://127.0.0.1:3000/api/health  # সুস্থ কি না
ls -lh /opt/harrington/shared/backups     # ব্যাকআপ
tail -f /var/log/nginx/harrington.error.log
```
আগের ভার্সনে ফেরত: `ls /opt/harrington/releases` → `ln -sfn /opt/harrington/releases/<পুরনো> /opt/harrington/current && systemctl restart harrington-crm`

## গুরুত্বপূর্ণ নিয়ম (ভাঙলে সমস্যা হবে)
1. **অ্যাপ একটাই প্রসেসে চলবে।** PM2 cluster বা একাধিক কপি চালাবেন না — অ্যাডমিন লাইভ ম্যাপ নড়াচড়া মিস করবে।
2. `TRUST_PROXY_HOPS` ঠিক রাখুন (Nginx = 1)। ভুল হলে সবাই একই রেট-লিমিট ভাগ করবে — ঠিক সেই পুরনো "চেক-ইন হয় না" সমস্যা।
3. সার্ভারের ঘড়ি ঠিক রাখুন (setup chrony চালু করে) — চেক-ইন/আউটের সময় সার্ভারের ঘড়ি থেকেই নেওয়া হয়।
4. পোর্ট 3000 ও 3306 বাইরে খোলা যাবে না (setup ফায়ারওয়াল এভাবেই সেট করে)।
5. **Android 7.0 ফোন:** Let's Encrypt সার্টিফিকেট এই ফোনগুলো চেনে না। নতুন অ্যাপ বিল্ডে (এই রিলিজ থেকে) প্রয়োজনীয় রুট সার্টিফিকেট যোগ করা আছে, তাই নতুন অ্যাপে কাজ করবে; **পুরনো অ্যাপ Android 7.0-তে কাজ করবে না** — ঐ কর্মীদের নতুন APK দিন।
