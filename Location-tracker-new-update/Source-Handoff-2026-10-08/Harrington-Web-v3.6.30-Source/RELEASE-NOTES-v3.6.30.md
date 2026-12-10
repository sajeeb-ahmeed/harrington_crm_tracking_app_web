# Harrington CRM 3.6.30

- Aligns the server-side mobile release policy with production Android OTA
  `01a0ec73-a4db-7edc-856e-77e0e2e5d2c2` on runtime `1.4.0`.
- Automatically migrates the previous production OTA identifiers when the
  application starts, without overwriting administrator-selected enforcement.
- Pairs with the mobile recovery update for incomplete carrier/proxy responses,
  transient HTTP gateway failures, native login sessions, duplicate notices,
  and damaged one-character geocoder prefixes.
