# Running Bookmart (simple version)

Bookmart has two parts. **No Python, no Docker, no Postgres needed.**

| Folder          | What it is                                                                  |
| --------------- | --------------------------------------------------------------------------- |
| `bookmart-web/` | Next.js website **and** the backend API (`/api/v1`), data stored in MongoDB |
| `bookmart-app/` | Expo (React Native) mobile app, talks to the same `/api/v1`                 |

> `bookmart-backend/` (Django) and `docker-compose.yml` are the old backend. They are no longer used.

You need **Node.js 20+** installed. That's it.

---

## 1. Get a MongoDB connection string (free)

1. Go to https://www.mongodb.com/cloud/atlas and create a free **M0** cluster.
2. **Database Access** → add a database user (username + password).
3. **Network Access** → **Add IP Address** → **Allow access from anywhere** (`0.0.0.0/0`).
   Vercel has no fixed IP, so this is required for the deployed site.
4. **Connect** → **Drivers** → copy the string. It looks like:

   ```
   mongodb+srv://USER:PASSWORD@cluster0.xxxxx.mongodb.net/bookmart?retryWrites=true&w=majority
   ```

   Put the database name (`bookmart`) after `.net/`. If your password has symbols like `@` or `#`, URL-encode them.

The app creates its collections, indexes, the 8 genres and the boost plans automatically on first request.

---

## 2. Run the website + API on your PC

In `bookmart-web/`, create a file named `.env.local`:

```
MONGODB_URI=mongodb+srv://USER:PASSWORD@cluster0.xxxxx.mongodb.net/bookmart?retryWrites=true&w=majority
```

Then:

```bash
cd bookmart-web
```

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:3000. Check the API: http://localhost:3000/api/v1/core/health/ should show `{"status":"ok","database":"mongodb"}`.

---

## 3. Deploy to Vercel

1. Push the repo to GitHub, then on https://vercel.com → **Add New… → Project** → import it.
2. **Root Directory**: `bookmart-web` (important). Framework is detected as Next.js.
3. **Environment Variables**:

   | Name          | Required? | Value                                                                  |
   | ------------- | --------- | ---------------------------------------------------------------------- |
   | `MONGODB_URI` | **yes**   | your Atlas string from step 1                                          |
   | `JWT_SECRET`  | recommended | any long random text (if missing, one is derived from `MONGODB_URI`) |

4. Click **Deploy**. Your API is now at `https://<your-project>.vercel.app/api/v1`.

If you change an environment variable later, redeploy (Deployments → ⋯ → Redeploy).

### Optional extras (add as env vars when you want them)

- **Email verification codes** (sign-up code, forgot password): `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`.
  With Gmail: host `smtp.gmail.com`, port `587`, and an **App Password** (Google Account → Security → App passwords).
  - **Without SMTP**: accounts are activated instantly on sign-up (no code), and "forgot password" shows a message that email is not set up.
  - **With SMTP**: users get a 4-digit code by email.
- **Google / Facebook login**: `GOOGLE_CLIENT_IDS` (comma-separated client IDs), `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`.

See `bookmart-web/.env.example` for the full list.

### Bookmart Store (B2C) settings

| Name                  | Default | What it does |
| --------------------- | ------- | ------------ |
| `STORE_ADMIN_EMAILS`  | empty   | Comma-separated emails of the company **owners**. They get full control of the admin panel at `/admin`, including adding other admins. |
| `STORE_DEMO_TRACKING` | `true`  | Paid orders move along by themselves (packed after 2 min, shipped 10, out for delivery 30, delivered 60). Set `false` when you ship for real. |
| `STORE_SEED_DEMO`     | `true`  | Puts 16 demo books in the store the first time it runs. Set `false` to start with an empty store. |

---

## Marketplace and Bookmart Store

The app and the website have two sides. Switch between them with the **Marketplace / Bookmart Store** switch at the top of each home screen; the last side you used opens next time.

- **Marketplace (C2C)**: students buy and sell used books with each other (everything that was there before).
- **Bookmart Store (B2C)**: Bookmart sells new books. Shop → cart → checkout (address + payment) → order result → my orders → order details → tracking. "Request a book" asks Bookmart to stock a book you can't find; you get a notification when it's in stock.

Rules: free delivery above ₹499 (otherwise ₹40), up to 10 copies per book, cash on delivery up to ₹5,000, unpaid orders are cancelled after 30 minutes, and orders can be cancelled until they ship (paid orders are refunded).

### Test payments

Payments run in **test mode** (no real money). Use these to see each result:

| Result  | UPI ID                | Card number           | Netbanking   |
| ------- | --------------------- | --------------------- | ------------ |
| Success | anything, e.g. `me@okaxis` | `4111 1111 1111 1111` | any bank     |
| Failed  | `failure@bookmart`    | `4000 0000 0000 0002` | —            |
| Pending (confirms in ~20 s) | `pending@bookmart` | `4000 0000 0000 0077` | "Other bank" |

Cards need any future expiry (MM/YY) and any 3-digit CVV.

### Admin panel (`/admin`)

The company control panel runs on the website: open `https://<your-site>/admin`.

1. Put your login email in `STORE_ADMIN_EMAILS` (on Vercel: Settings → Environment Variables), then redeploy.
2. Create a normal Bookmart account with that same email, log in, and open `/admin`.

What it controls:

- **Dashboard**: revenue, users, listings, orders, charts for the last 14 days, and what needs attention.
- **Users**: search everyone, see their listings, orders and reports; suspend (they cannot log in and their listings are hidden) or reactivate.
- **Listings and reports**: remove or restore marketplace listings (the seller is told why), resolve or dismiss reports.
- **Store**: orders (pack → ship → deliver with courier and tracking), Bookmart's own products, book requests, store sellers (suspend, trust level), seller listing reviews, and the store home banners.
- **Announcements** (owners only): a notification plus a phone push to every user or every seller.
- **Admin team**: owners can make any user an admin. Admins do the day-to-day work but cannot change the team, suspend other admins or send announcements.
- **Activity log**: every change made from the panel, with who made it.

### Store admin API

The panel uses these endpoints. You can also call them yourself with an admin's token (`Authorization: Bearer <token>`):

- `POST /api/v1/store/admin/products`: add a book, `{"title", "author", "price", "mrp", "stock"}` (optional `description`, `cover_url`, `format`, `pages`, `language`), or `{"book_id", ...}` for a book already in the catalogue.
- `PATCH /api/v1/store/admin/products/<id>`: change `price`, `mrp`, `stock`, `is_active`.
- `GET /api/v1/store/admin/orders`: all orders.
- `PATCH /api/v1/store/admin/orders/<id>/status`: `{"status": "PACKED" | "SHIPPED" | "OUT_FOR_DELIVERY" | "DELIVERED", "courier", "tracking_number", "note"}`.
- `PATCH /api/v1/store/admin/book-requests/<id>`: `{"status": "SOURCING" | "CLOSED", "admin_note"}`. Adding a matching book marks requests as available automatically.

---

## 4. Run the mobile app

In `bookmart-app/`, create a file named `.env.local` (it overrides the committed `.env.development` / `.env.production`):

```
# Using the deployed backend:
EXPO_PUBLIC_API_URL=https://<your-project>.vercel.app/api/v1

# OR using the backend running on your PC (phone on the same Wi-Fi):
# EXPO_PUBLIC_API_URL=http://<your-PC-LAN-IP>:3000/api/v1
```

Find your PC's LAN IP on Windows with `ipconfig` (the "IPv4 Address", e.g. `192.168.1.102`). `localhost` does not work from a phone.

Then:

```bash
cd bookmart-app
```

```bash
npm install
```

```bash
npx expo start --go -c
```

Scan the QR code with the **Expo Go** app. After changing `.env.local`, restart with `-c` so the new value is picked up.

---

## Notes

- **Photos** are stored inside MongoDB (max 5 MB each). Vercel limits one upload request to about 4.5 MB, so keep listing photos reasonably small; phones' compressed photos are fine.
- **Atlas free tier** holds 512 MB, which is plenty for testing.
- **"Cannot connect to the database. Check MONGODB_URI."** means the string is wrong, the password is wrong, or Network Access does not allow `0.0.0.0/0`.
- **Push notifications** don't work inside Expo Go on Android (an Expo limitation since SDK 53); in-app notifications still work. Real push needs a development or production build (`eas build`).
- **App can't reach the PC backend**: phone and PC must be on the same Wi-Fi, and Windows Firewall must allow Node.js on private networks.
