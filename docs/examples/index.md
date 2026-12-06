---
title: "Examples"
description: "Runnable Android and iOS scenario examples, plus the Reel Tracker showcase app - login, lists, permissions, gestures, alerts, and error handling."
---

# Examples

Every example here is a complete scenario you can copy, adapt, and replay. Each link goes to the section that covers it.

## See a real run

- [Sample Shop walkthrough](sample-app-walkthrough.md) — Four device screenshots from an actual `glight` run, the assertions behind each step, and what each one proves.

## Android

- [Login flow](android.md#login-flow) — Email and password entry, loading states, and dashboard verification.
- [List navigation and scrolling](android.md#list-navigation-scrolling) — RecyclerView scrolling, item selection, and value capture.
- [Permission requests](android.md#permission-requests) — Camera permission dialog, grant, and feature availability.
- [Toast notifications](android.md#toast-notifications) — Triggering and asserting a success toast.
- [Error handling](android.md#error-handling) — Validation errors, error text, and disabled-button states.

## iOS

- [Login with biometric fallback](ios.md#login-with-biometric-fallback) — Face ID prompt, cancel, and password fallback.
- [UITabBar navigation](ios.md#uitabbar-navigation) — Tab switching, content loading, and state persistence.
- [SwipeBack dismissal](ios.md#swipeback-dismissal) — Edge-swipe navigation and return to the list.
- [Alert presentation](ios.md#alert-presentation) — Action sheet, confirmation alert, and destructive action.
- [Background sync](ios.md#background-sync) — Backgrounding, relaunch, and refreshed content.

## Showcase app

- [Reel Tracker](showcase.md) — A real Compose Multiplatform app with 13 platform-agnostic scenarios that run on Android and iOS.

## Reuse

- [Reuse a flow with a subscenario](subscenarios.md) — Move shared steps into a subscenario, call it with an input and an output, validate it and run it.
