# Contract to Cozy — Native iOS & Android App Implementation Plan

> **Platform Choice:** **React Native (Expo + Expo Router + NativeWind v4)** in `apps/mobile/`, connecting directly to the existing Express REST API (`apps/backend`) and BullMQ notification workers (`apps/workers`). Zero changes required to existing web Dockerfiles or production deployments.

---

## 1. Current Backend Readiness (Codebase Audit)

A direct check of the repository shows **Contract to Cozy is already ~85% mobile-ready**:

| Capability | Current State in Repo | Mobile Work Needed |
|---|---|---|
| **REST API & Auth** | Express API (`apps/backend`) uses JWT Bearer tokens (`Authorization: Bearer <token>`) + refresh tokens across 52 route modules. | Store access/refresh tokens in `expo-secure-store` (iOS Keychain / Android Keystore) + optional Face ID / Touch ID (`expo-local-authentication`). |
| **In-App Account Deletion** *(Apple & Google Store Mandatory)* | **Already built:** `DELETE /api/users/account` (`apps/backend/src/routes/user.routes.ts#L109`) with full `accountDeletionCascade.service`. | Expose directly in Mobile Settings with confirmation dialog. |
| **Ask Cozy Conversational API** | Full structured block protocol (`SUMMARY`, `GROUPED_LIST`, `TIMELINE`, `CAPTURE_REQUEST`, `CONFIRMATION`, `BOUNDARY`, `EVIDENCE`) + upload/scan endpoints. | Build native renderers for the core ~10 block types + generic card fallback for long-tail tools. |
| **Push Notifications** | `PushSubscription` (`schema.prisma#L8082`) stores browser Web Push endpoints only. | Add `MobilePushToken` model in Prisma (`expoPushToken`, `platform`, `deviceId`, `isActive`) + `/api/push/mobile-tokens` endpoints + Expo Push delivery in `apps/workers`. |
| **Monorepo Structure** | Independent `package.json` per app (`apps/backend`, `apps/frontend`, `apps/workers`)—no root workspaces. | Add `apps/mobile/` as an independent Expo project so existing Dockerfiles, `Makefile`, and k3s builds remain 100% untouched. |

---

## 2. Mobile Tech Stack (`apps/mobile/`)

| Layer | Technology | Why |
|---|---|---|
| **Framework & Routing** | **Expo (SDK 53+)** + **Expo Router** | File-based routing identical to Next.js App Router (`(auth)/`, `(tabs)/`); seamless deep links from push notifications. |
| **Styling & Design System** | **NativeWind v4** (Tailwind CSS) | Directly reuses Ask Cozy's **Stripe Craft + Homeowner Warmth** palette (`#FAF9F6` warm alabaster, `#0F241D` deep forest, emerald accents, multi-layered card shadows). |
| **Server State & Networking** | **TanStack React Query v5** + typed `fetch` client | Mirrors `apps/frontend/src/lib/api/client.ts` with automatic JWT refresh interceptor and offline query persistence. |
| **Native Interactions** | `@gorhom/bottom-sheet`, `react-native-reanimated`, `@shopify/flash-list`, `expo-haptics` | 60–120fps scrolling for Ask Cozy chat & Bento grids; swipeable native bottom sheets for Item, Document, and Warranty details. |
| **Camera, Scan & Voice** | `expo-camera`, `expo-image-picker`, `expo-document-picker`, native speech-to-text | Instant appliance rating-plate scanning, receipt/PDF upload, and live voice dictation inside Ask Cozy. |
| **Push & Security** | `expo-notifications` (APNs + FCM), `expo-secure-store`, `expo-local-authentication` | Reliable background alerts (expiring warranties, overdue maintenance, weather/radar alerts) + biometric sign-in. |
| **CI/CD & Releases** | **EAS Build**, **EAS Submit**, **EAS Update** | Cloud iOS/Android builds, automated TestFlight/Play submissions, and instant OTA JS updates. |

---

## 3. Information Architecture (4-Tab Homeowner App)

```mermaid
flowchart LR
  Root["apps/mobile (Expo Router)"]
  Auth["(auth): Login / Register / Biometric"]
  Tabs["(tabs): 4-Tab Bar + Property Switcher"]
  T1["1. Ask Cozy\nFront Porch Hero · Chat · Voice · Camera Scan"]
  T2["2. Home Pulse\nUrgent Actions · Seasonal Checklist · Maintenance"]
  T3["3. Inventory\nRooms Bento · Appliances · Add/Scan Item"]
  T4["4. Binder\nDocuments · Warranties · Insurance · Settings"]
  WebSheet["In-App Authenticated WebView\n(Long-tail calculators: Tax Appeal, Refinance, Sell/Hold/Rent)"]

  Root --> Auth
  Root --> Tabs
  Tabs --> T1
  Tabs --> T2
  Tabs --> T3
  Tabs --> T4
  T1 -.-> WebSheet
```

### Native vs. Progressive WebView Strategy
- **100% Native in v1:** Auth + Face ID, Property Switcher, Ask Cozy (chat, voice, camera label/receipt scan, core ~10 block renderers, confirmation sheets), Home Pulse & Maintenance, Rooms & Inventory, Documents / Warranties / Insurance Binder, Push Notifications, and Account Settings (including Account Deletion).
- **Authenticated In-App Sheet (v1) → Progressive Native (v2):** Heavyweight desktop calculators (Sell/Hold/Rent multi-year tables, Refinance Scenario Planner, Property Tax Appeal) open cleanly via an authenticated in-app browser sheet until ported natively.

---

## 4. Phased Implementation Roadmap

### Phase 0 — Backend Mobile Readiness & Design Tokens
1. **Prisma Schema Update (`apps/backend/prisma/schema.prisma`)**:
   - Add `MobilePushToken` model (`id`, `userId`, `token`, `platform` (`IOS` | `ANDROID`), `deviceName`, `appVersion`, `isActive`, `lastSeenAt`, `createdAt`, `updatedAt`).
   - *(Note: User will create and run the Prisma migration per repo workflow.)*
2. **Mobile Push Endpoints (`apps/backend/src/routes/push.routes.ts`)**:
   - `POST /api/push/mobile-tokens` — register/upsert Expo push token for authenticated user.
   - `DELETE /api/push/mobile-tokens` — revoke token on sign-out.
3. **Worker Delivery (`apps/workers`)**:
   - Extend the notification worker to send Expo Push notifications (`https://exp.host/--/api/v2/push/send`) alongside existing Web Push, including deep-link `data: { route: '/(tabs)/ask?...' }` payloads.
4. **Auth Audit**:
   - Verify `POST /api/auth/login`, `POST /api/auth/refresh`, and `POST /api/auth/logout` return clean JSON tokens without requiring browser cookies.

### Phase 1 — `apps/mobile` Scaffold, Auth & 4-Tab Shell
1. Initialize `apps/mobile/` with Expo TypeScript template + Expo Router + NativeWind v4 + TanStack React Query v5.
2. Build `src/lib/api/client.ts` (typed REST client with `expo-secure-store` JWT storage and automatic 401 refresh).
3. Implement `(auth)/login` and `(auth)/register` screens + optional Face ID/Touch ID quick unlock.
4. Build the 4-tab layout (`Ask Cozy`, `Home Pulse`, `Inventory`, `Binder`) with a top **Property Switcher** sheet matching the warm alabaster / deep-forest theme.

### Phase 2 — Ask Cozy Native Experience
1. **Front Porch Hero & Landing:** Deep-forest ambient hero card, Home Pulse 2-card strip, and elevated keyboard-avoiding composer (`+` upload menu, Camera scan button, Voice button).
2. **Core Native Block Renderers (~10 blocks):**
   - `SUMMARY` (headline, support line, structured numbered `bullets`, chips, actions)
   - `GROUPED_LIST` (2-col Bento cards for Rooms, Inventory, Documents, Warranties, Insurance, and clickable Bento Picker cards)
   - `TIMELINE` (Home Timeline with dates & `Log an event`)
   - `CAPTURE_REQUEST` & `CONFIRMATION` (native single-column forms & risk-tiered confirmation cards)
   - `BOUNDARY` (quiet muted stone disclosure cards & red emergency safety callouts)
   - `EVIDENCE` (collapsible source citation footer)
3. **Native Swipeable Detail Bottom Sheets:** Tap any Inventory item, Warranty, or Document card to open a smooth native bottom sheet (`@gorhom/bottom-sheet`) instead of pushing inline content down the thread.
4. **Native Camera & Document Upload:** Direct camera capture for appliance rating plates/labels and native iOS Files / Android Document picker wired to the existing evidence/document upload endpoints.

### Phase 3 — Native Homeowner Tabs & Push Deep Links
1. **Home Pulse Tab:** Overdue/upcoming maintenance cards, seasonal winter/spring/summer/fall checklist, 1-tap complete/snooze with haptic feedback.
2. **Inventory Tab:** Room cards + Appliance Bento grid + quick `+ Add / Scan Item` flow.
3. **Binder Tab:** Documents, Warranties (with expiring-soon highlights), Insurance Policies, and Profile/Settings (Biometric toggle, Notification preferences, Account Deletion via `DELETE /api/users/account`).
4. **Push Deep Linking:** Tapping a push notification (e.g. *"Owens Corning warranty expires in 30 days"*) opens the app directly into the relevant tab or Ask Cozy turn.

### Phase 4 — Beta Testing & App Store / Play Store Launch
1. Configure `eas.json` (`development`, `preview`, `production` profiles), iOS bundle ID (`com.contracttocozy.app`), Android package name, adaptive icons, and splash screen.
2. Add required iOS `Info.plist` permission copy (`NSCameraUsageDescription`, `NSPhotoLibraryUsageDescription`, `NSMicrophoneUsageDescription`, `NSFaceIDUsageDescription`).
3. Ship to **TestFlight** (iOS) and **Google Play Internal Testing** (Android) for end-to-end physical-device testing.
4. Prepare App Store Connect / Play Console privacy labels, screenshots, and demo reviewer credentials, then submit for production review.

---

## 5. Open Decisions Before Starting Phase 0

1. **Bundle / Package Identifier:** Should we use `com.contracttocozy.app` for both iOS and Android?
2. **Provider Role on Mobile v1:** Should v1 focus exclusively on **Homeowners** (with Providers continuing on web for now), or include Provider booking management in v1 as well?
3. **Apple & Google Accounts:** Do you already have an **Apple Developer** account and **Google Play Console** account set up (or planning to create them before Phase 4)?
