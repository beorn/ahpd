---
title: Push reaches devices through connectors
created: 2026-11-28
refs:
  - "[code://packages/push/src/provider.ts#L87-L116](../../packages/push/src/provider.ts#L87-L116) - the device records a connector transport would join"
  - "[code://docs/plugins/WEBHOOKS.md](../../docs/plugins/WEBHOOKS.md) - one connector for each sender, the shape a push connector copies"
  - https://github.com/ahpio/ahpd/issues/500 - Hostline's request, where direct credentials came up for self-built apps
---

An operator who holds an app's own FCM or APNs keys could keep each account as a connector.
The push plugin would register an `fcm` and an `apns` adapter, so one host serves the accounts of two or more apps.
Each account keeps its secrets in the vault, and has its state and alerts.
A device would name its app, a Firebase project or an APNs `bundleId`, and the host would pick the connector that serves it.
This is for self-built apps and for an app's author who runs ahpd; a store app keeps its relay.

Which kinds of event a device hears is the brief [push is chosen per kind, per device and per session](../briefs/push-is-chosen-per-kind-device-and-session.md).

The relay path comes first: [plugin/20261128-0529-a-native-app-hears-through-its-relay](../plans/plugin/20261128-0529-a-native-app-hears-through-its-relay/plan.md).
