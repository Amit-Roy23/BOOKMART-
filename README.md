# Bookmart

A marketplace for buying and selling used books, with a website and a mobile app.

- **`bookmart-web/`**: Next.js website **plus the backend REST API** at `/api/v1` (MongoDB, JWT auth). Deploys to Vercel.
- **`bookmart-app/`**: Expo / React Native mobile app using the same API.

> **How to run and deploy: see [RUNNING.md](RUNNING.md).**
> In short: put `MONGODB_URI` in `bookmart-web/.env.local` (or in Vercel's environment variables), run `npm install && npm run dev` in `bookmart-web`, and point the app's `EXPO_PUBLIC_API_URL` at `…/api/v1`.

```
 ┌──────────────┐        ┌───────────────────────────────┐        ┌───────────┐
 │ Mobile app   │──────► │ bookmart-web (Next.js/Vercel) │──────► │ MongoDB   │
 │ (Expo)       │  HTTPS │  • website pages              │        │ (Atlas)   │
 └──────────────┘        │  • /api/v1  REST API          │        └───────────┘
                         └───────────────────────────────┘
```

## Features

- Email/password sign-up and login (optional email verification codes via SMTP), Google/Facebook login
- Onboarding: role, college, location, favourite genres
- Sell a book with 4+ photos; book lookup via OpenLibrary or manual entry
- Browse, search, filter by genre/tag/condition/price/college, nearby listings by distance
- Wishlist, price-drop and new-listing notifications (in-app + Expo push)
- Book requirements ("looking for") with matching listings
- Seller reviews and ratings, book reviews, reports
- Listing boosts (demo payment flow)
- Contact seller on WhatsApp with a purchase/sale ledger

## Code layout (backend)

| Path                                       | Purpose                                     |
| ------------------------------------------ | ------------------------------------------- |
| `bookmart-web/src/app/api/v1/[[...path]]/` | Single route handler for every API call     |
| `bookmart-web/src/server/router.ts`        | Routing, CORS, error handling               |
| `bookmart-web/src/server/routes/*.ts`      | auth, core (profile/colleges), books, marketplace, social |
| `bookmart-web/src/server/db.ts`            | MongoDB connection, indexes, seed data      |
| `bookmart-web/src/server/serialize.ts`     | JSON response shapes                        |

`bookmart-backend/` (Django) and `docker-compose.yml` are the previous backend and are no longer required.
