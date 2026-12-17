# Publishing Bookmart on Google Play

The app is ready to build as an Android App Bundle (AAB). Work through this list in order. Items marked
**you** need your accounts or decisions; everything else is already set up in the code.

## 1. Put the backend online (you)

The app talks to `bookmart-web` (the Next.js site, which also serves the API at `/api/v1`).

1. Deploy `bookmart-web` to Vercel (see `RUNNING.md` in the repo root) with a MongoDB Atlas database.
2. In Vercel → Project → Settings → Environment Variables, set at least:
   - `MONGODB_URI`, `JWT_SECRET` (and the email settings you already use for OTP codes)
   - `SUPPORT_EMAIL` – a real inbox; it appears in the privacy policy, terms and help pages
   - `STORE_ADMIN_EMAILS` – the accounts that may review sellers and listings
3. Leave `STORE_TEST_PAYMENTS`, `STORE_DEMO_TRACKING`, `STORE_SEED_DEMO` and `BOOSTS_ENABLED` **unset**.
   On Vercel (production) they are off by default, which means:
   - checkout offers **cash on delivery only** (no fake card/UPI screens);
   - no demo books and no orders that move forward by themselves;
   - paid listing boosts are hidden (Google requires Play Billing for paid digital features).
4. Open these pages on your live site and check they load — Play Console needs the first two:
   - `https://<your-site>/privacy` – privacy policy URL
   - `https://<your-site>/delete-account` – account deletion URL
   - `https://<your-site>/terms`

## 2. Point the app at the live backend (you)

Edit `bookmart-app/.env.production`:

```
EXPO_PUBLIC_API_URL=https://<your-site>/api/v1
```

A production build **stops with an error** if this is still the placeholder, a local address or not `https`
(see `app.config.js`), so a broken build can't reach testers.

## 3. Lock down the Google Maps key (you)

The Maps key in `app.json` ships inside the app. In Google Cloud Console → APIs & Services → Credentials,
restrict it to **Android apps** with package `com.bookmart.app` and the **SHA-1 of the Play app signing key**
(Play Console → Test and release → App integrity → App signing). Add the upload key's SHA-1 too if you test
builds outside Play.

## 4. Build and upload

```bash
cd bookmart-app
npx eas-cli login
npx eas-cli build --platform android --profile production
```

- Output is an `.aab`. The `versionCode` is managed by EAS and goes up by one on every production build.
- For a new release, also raise `"version"` in `app.json` (e.g. `1.0.1`); that is the version users see.
- The **first** upload must be done by hand in Play Console (Test and release → Internal testing → Create release).
  After that, `npx eas-cli submit --platform android --profile production` uploads to the internal track as a
  draft (it needs a Google service account key – see Expo's "Submit to Google Play" guide).
- Changes to JavaScript only can later be shipped with EAS Update; anything native (new library, permission,
  icon, `app.json`) needs a new build and a new Play release.

## 5. Play Console forms

**App content**

| Form | Answer |
| --- | --- |
| Privacy policy | `https://<your-site>/privacy` |
| App access | Some features need login → give a reviewer account (email + password) that is already a verified seller, plus a note: "Store tab → Profile shows the seller hub". |
| Ads | No ads |
| Content rating | Questionnaire: Reference/Shopping-type app; users can interact (messages via WhatsApp, reviews); shares location (when allowed); allows purchases of physical goods. |
| Target audience | 13+ (not designed for children). Do not tick under-13 groups. |
| Data safety | See below |
| Account deletion | In-app: Profile → menu → Delete account (also Store profile → Delete account). Web: `https://<your-site>/delete-account` |
| Government / financial / health apps | No |

**Data safety** (all data is encrypted in transit; users can request deletion; nothing is sold or used for ads)

| Data type | Collected | Why | Optional? |
| --- | --- | --- | --- |
| Name, email | Yes | Account management, app functionality | Required |
| Phone number | Yes | Store orders, contacting sellers | Optional for buyers in marketplace |
| Address | Yes | Delivering store orders, pickup points | Required for store orders |
| Approximate & precise location | Yes | Books near you, pickup points | Optional |
| Photos | Yes | Book listings, profile photo, seller documents | Optional |
| Purchase history | Yes | Store orders | Required for store orders |
| Other user content (reviews, reports, book requests) | Yes | App functionality | Optional |
| Financial info (seller payout bank account / UPI ID, PAN/GSTIN) | Yes, sellers only | Paying sellers, verification | Required for sellers |
| Device or other IDs (push token) | Yes | Notifications | Optional |
| Crash logs / diagnostics | Server error logs only | App functionality | – |

Shared with third parties: delivery details are shared with the seller and courier of a store order
(choose "shared" for Name, Phone, Address → purpose "App functionality").

## 6. Store listing (you)

- App name "Bookmart", short description (80 chars), full description (up to 4000 chars)
- App icon 512×512 PNG, feature graphic 1024×500
- At least 2 phone screenshots (recommended 4–8): home, product page, store, seller hub, checkout
- Category: Shopping (or Books & Reference); contact email = your `SUPPORT_EMAIL`

## 7. Testing before production

- **Internal testing** works right away (up to 100 testers by email) — use it first.
- New personal developer accounts must run a **closed test with at least 12 testers for 14 days in a row**
  before they can apply for production access. Start this as early as possible.

## What was prepared in the code

- Production build profile makes an AAB with auto-incremented version codes (`eas.json`).
- Permissions are limited to location, camera, notifications and internet; storage, media, microphone,
  overlay and background-location permissions are blocked (`app.json` → `blockedPermissions`). Photos are chosen
  with the system photo picker, which needs no storage permission.
- No "coming soon" screens, no mock Google/Facebook buttons in release builds, no fake payment forms.
- Privacy policy, terms, help, FAQs and about pages come from the server, so the app and website always match.
- Account deletion in the app and on the website, with the steps and what is kept explained.
