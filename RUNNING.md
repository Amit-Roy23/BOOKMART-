# Running Bookmart locally

Bookmart has three parts. Start them in this order:

1. **Backend** (`bookmart-backend`): Django API on port 8000, backed by PostgreSQL.
2. **Web** (`bookmart-web`): Next.js site on port 3000.
3. **App** (`bookmart-app`): Expo / React Native app on your phone.

The web site and the app both talk to the backend, so the backend must be running first.

---

## 1. Backend

Pick **one** of the two options below.

### Option A: Docker (simplest)

You need Docker Desktop. From the repo root:

```bash
docker compose up -d postgres redis
```

> If Docker says port 5432 is already allocated, a PostgreSQL install on your PC is already
> using it. Either stop that service (Windows: Services → `postgresql-x64-…` → Stop), or skip
> the Docker database and use that PostgreSQL in Option B.

Then run the backend itself, either in Docker as well (`docker compose up -d backend`) or
locally as in Option B, steps 3 to 6.

### Option B: Run the backend directly (no Docker for Django)

1. Install **Python 3.12+** from python.org and **PostgreSQL 16+**.
2. Create the database (in `psql` as the `postgres` user):

   ```sql
   CREATE USER bookmart_user WITH PASSWORD 'bookmart_password' CREATEDB;
   CREATE DATABASE bookmart_db OWNER bookmart_user;
   ```

3. Create `bookmart-backend/.env` by copying `.env.example`, then change:

   ```env
   DEBUG=True
   DB_HOST=localhost
   ALLOWED_HOSTS=*
   # leave REDIS_URL / CELERY_BROKER_URL empty if you are not running Redis
   REDIS_URL=
   CELERY_BROKER_URL=
   # print OTP emails in the terminal instead of sending them
   EMAIL_BACKEND=django.core.mail.backends.console.EmailBackend
   ```

4. Install the dependencies.

   With `uv`:

   ```bash
   cd bookmart-backend
   uv sync
   ```

   **Windows: if `uv` is blocked by "Application Control policy"**, use a normal virtualenv
   made with the python.org Python instead:

   ```powershell
   cd bookmart-backend
   py -3.12 -m venv .venv
   .\.venv\Scripts\python.exe -m pip install -r requirements.txt
   ```

   (Then replace `uv run python` with `.\.venv\Scripts\python.exe` in the commands below.)

5. Create the tables and an admin account:

   ```bash
   uv run python manage.py migrate
   uv run python manage.py createsuperuser
   ```

6. Start the server. Use `0.0.0.0` so your phone can reach it over Wi-Fi:

   ```bash
   uv run python manage.py runserver 0.0.0.0:8000
   ```

### Check that the backend is up

- API docs (Swagger): http://127.0.0.1:8000/api/schema/swagger-ui/ — admin: http://127.0.0.1:8000/admin/
- `http://127.0.0.1:8000/api/v1/home/` should answer with JSON (a 401 is fine: it means the server is up).

### Running the backend tests

```bash
uv run ruff check .
uv run python manage.py test
```

---

## 2. Web (Next.js)

You need **Node.js 20+**.

```bash
cd bookmart-web
npm install
```

Create `bookmart-web/.env.local`:

```env
NEXT_PUBLIC_API_URL=http://127.0.0.1:8000/api/v1
```

Start the dev server:

```bash
npm run dev
```

Open http://localhost:3000.

For a production build, run `npm run build` and then `npm start`.
`NEXT_PUBLIC_API_URL` is baked in at build time, so rebuild after changing it.

---

## 3. Mobile app (Expo)

You need **Node.js 20+**, and a phone on the **same Wi-Fi as your computer**.

1. Find your computer's LAN IP address:
   - Windows: `ipconfig` (the IPv4 address of your Wi-Fi adapter)
   - macOS: `ipconfig getifaddr en0`

   It will look like `192.168.1.102`.

   `localhost` does **not** work from a phone, because there it means the phone itself.

2. Create `bookmart-app/.env` (copy `.env.example`) and set:

   ```env
   EXPO_PUBLIC_API_URL=http://192.168.1.102:8000/api/v1
   ```

   The value must end in `/api/v1`.

3. Make sure the backend was started with `runserver 0.0.0.0:8000` (not `127.0.0.1`).
   Allow Python through the Windows Firewall when Windows asks.

4. Install and start:

   ```bash
   cd bookmart-app
   npm install
   npx expo start --go -c
   ```

   `--go` makes the QR code open in **Expo Go**. The project also contains `expo-dev-client`,
   and without `--go` Expo expects a custom dev build.

5. On the phone, install **Expo Go** from the Play Store or App Store, then scan the QR code.
   - Android: scan it from inside Expo Go.
   - iPhone: scan it with the Camera app.

### Check the phone can reach the backend

Open `http://<your-LAN-IP>:8000/api/v1/home/` in the phone's browser. If it does not load:

- the computer and phone are on different networks;
- the Windows Firewall is blocking port 8000; or
- the backend is listening on `127.0.0.1` instead of `0.0.0.0`.

### Optional: native dev build

Only needed if you want to drop Expo Go:

```bash
npx expo run:android
```

This requires Android Studio. Use `npx expo run:ios` on a Mac with Xcode.

### Google / Facebook sign-in

The backend now **verifies** the Google ID token and the Facebook access token before signing
anyone in. To use real social login, set `GOOGLE_CLIENT_IDS`, `FACEBOOK_APP_ID` and
`FACEBOOK_APP_SECRET` in `bookmart-backend/.env`.

The app's built-in *test* social sign-in only works when the backend has `DEBUG=True` **and**
`SOCIAL_LOGIN_DEV_BYPASS=True`. Use that only on your own machine.

Email and password sign-up works without any of this. In development the OTP code is printed
in the backend terminal.

---

## Quick reference

| What          | Folder             | Start command                                     | URL                                 |
| ------------- | ------------------ | ------------------------------------------------- | ----------------------------------- |
| Database      | repo root          | `docker compose up -d postgres redis`             | localhost:5432                      |
| Backend       | `bookmart-backend` | `uv run python manage.py runserver 0.0.0.0:8000`  | http://127.0.0.1:8000               |
| Web           | `bookmart-web`     | `npm run dev`                                     | http://localhost:3000               |
| App           | `bookmart-app`     | `npx expo start --go -c`                          | scan the QR code with Expo Go       |
