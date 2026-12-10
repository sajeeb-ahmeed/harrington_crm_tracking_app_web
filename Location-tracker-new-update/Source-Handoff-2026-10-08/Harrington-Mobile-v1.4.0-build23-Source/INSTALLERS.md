# Harrington Field installable builds

## Current production release

- Application ID: `com.harrington.field`
- Version: `1.4.0`
- Android versionCode: `18`
- Minimum Android: API 24 (Android 7.0)
- Target Android: API 36
- Production CRM: `https://marketing.harrington.international`
- Expo Updates channel: `production`
- Distribution: private Harrington company-device deployment

The current signed APK is produced by the `production-apk` EAS profile:

- Build: `6691376e-d82a-476f-a9bd-73e4819b7728`
- Download: <https://expo.dev/artifacts/eas/H8FYBPqOm4FDe-EYIq9H9RN2gom7xUyrQLP1WJS5o10.apk>
- SHA-256: `c699f8fb240c5c05235001554a64d9956962e78ff0c3899d7c79718a39ce8ac0`
- Size: 24,354,607 bytes
- Production OTA: `01a0ec73-a4db-7edc-856e-77e0e2e5d2c2` on runtime `1.4.0`

Both files use the existing Harrington production signing identity. Certificate
SHA-256:

`04:C8:05:F5:02:E8:B8:49:65:B5:D0:F5:56:AB:27:96:02:42:F1:A8:A6:A1:4B:C0:3A:20:16:2F:3C:2F:B4:6E`

The APK verifies with Android Signature Scheme v2, is zip-aligned, and
contains bundled Hermes production JavaScript. It does not require Metro.

## Install or update

```powershell
adb install -r "Harrington-Field-v1.4.0-build18-production.apk"
```

If a development build was signed with a different certificate, uninstall that
test build first. Uninstalling removes that device's local app data, not CRM data.

## Permission and tracking behavior

On first use the employee accepts the disclosed work-use policy, then Android
requests precise location, background location, microphone and notification
access through supported system screens. Photos and video use Android's scoped
system picker and do not require broad storage access.

Android may also ask the employee to enable the Harrington work-call account.
That supported system integration lets incoming calls ring and display on the
lock screen; it does not read personal call history or place carrier calls.

During an active check-in, the app runs Android's visible location foreground
service and requests a location sample every five seconds. Temporary network loss
does not discard samples: they are encrypted at rest in the app's SQLite queue and
uploaded in order after connectivity returns. Android cannot send data while a
device has no network, and no app can obtain a new GPS fix while system Location
Services are disabled.

Revoking mandatory location access signs the affected field user out at the next
supported app wake/resume or permission check. The user receives a neutral notice;
Super Admin, Admin and HR receive the detailed operational alert and the audit
record. Ordinary users do not receive that incident.

## Build profiles

| Target | Profile | Output |
| --- | --- | --- |
| Development | `development` | Development-client APK requiring Metro |
| Internal preview | `preview` | Standalone preview APK |
| Production direct install | `production-apk` | Signed APK |
| Production managed distribution | `production` | Signed AAB |

Before a broad rollout, repeat permission-revoke, reboot, offline recovery,
check-out shutdown and battery tests on each representative physical device model.
