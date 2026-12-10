# Harrington Field 1.4.0 (Android build 23)

Final production Android candidate from the complete mobile QA pass.

## Release fixes

- Microphone permission is no longer requested during app startup or work-policy consent.
- Restored calls wait for an explicit Answer action before opening audio.
- Outgoing calls now revalidate Android microphone permission and a live audio track immediately before creating the server call; denial cannot ring the recipient.
- Network-state handling is aligned to Expo SDK 57 with `@react-native-community/netinfo` 12.0.1.
- Native call setup remains on the real incoming/outgoing call path.

## Retained production behavior

- Automatic production OTA updates
- HTTPS production API connectivity
- Checked-in foreground/background location collection and offline queues
- Profile photo and biography updates
- Chat attachments, voice messages, direct/group call signaling, and call recovery

## Release gates

- Expo Doctor
- TypeScript compilation
- Native dependency patch verification
- Production environment validation
- Production source audit
- Dependency security audit
- Signed APK metadata and signature inspection
- Upgrade install and clean-install Android emulator flows
