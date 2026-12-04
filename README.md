# BLUE WAY — launch-ready ecommerce starter

This project is a real full-stack store starter, not just a mockup. It includes:
- Customer registration and sign-in (passwords hashed with bcrypt)
- PostgreSQL database for customers, products and orders
- Product browsing, search and category filters
- Shopping cart
- Paystack-hosted checkout in NGN
- Server-side payment verification and signed Paystack webhook
- Customer order dashboard
- Admin product and order management

## Important before launch
This is a deployable starter, not a hosted live store yet. You must connect your own database, hosting account and Paystack merchant account. Do not share secret keys in chat or put secret keys in the browser code. Have an eligible adult/guardian manage the merchant/payment account if you are not legally eligible to open one yourself. Start in Paystack test mode and test thoroughly before switching to live mode.

## 1. Create the database
Create a PostgreSQL database with a provider such as Neon or Supabase. Copy its connection string.

## 2. Create Paystack credentials
Create/sign in to a Paystack merchant account. In the Paystack dashboard, use **test keys** first. You need:
- `PAYSTACK_SECRET_KEY` (starts with `sk_test_` for testing)
- `PAYSTACK_PUBLIC_KEY` (starts with `pk_test_`; the server checkout flow in this starter uses the secret key and Paystack-hosted checkout)

Never publish or send the secret key to customers.

## 3. Run locally
Install Node.js 20 or newer, then:
```bash
npm install
cp .env.example .env
```
Edit `.env` with your database connection string, a long random JWT secret, test Paystack secret key, app URL and admin email. Then:
```bash
npm start
```
Open `http://localhost:3000`.

The first account created with the email matching `ADMIN_EMAIL` is the store admin. Register that account after the app is running.

## 4. Publish online
A straightforward route is Render:
1. Put this project in a private GitHub repository.
2. Create a PostgreSQL database (Neon/Supabase or Render PostgreSQL).
3. Create a **Web Service** on Render connected to the repository.
4. Build command: `npm install`
5. Start command: `npm start`
6. Add environment variables from `.env.example` in Render's Environment settings:
   - `NODE_ENV=production`
   - `DATABASE_URL` = your PostgreSQL connection string
   - `JWT_SECRET` = a unique random secret of 32+ characters
   - `PAYSTACK_SECRET_KEY` = Paystack test secret key initially
   - `PAYSTACK_PUBLIC_KEY` = Paystack test public key
   - `APP_URL` = your exact HTTPS Render URL, e.g. `https://your-store.onrender.com`
   - `ADMIN_EMAIL` = the email address you will use for the admin account
7. Deploy. Open the HTTPS website and register the admin email.

## 5. Configure Paystack webhook
In Paystack Dashboard → Settings / API Keys & Webhooks, set the webhook URL to:
`https://YOUR-LIVE-DOMAIN/api/paystack/webhook`
Use your actual deployed domain. The webhook uses Paystack's signature verification.

## 6. Test before going live
- Register a normal customer account.
- Add a product to cart and complete a Paystack test payment using Paystack's current test card instructions.
- Confirm the order becomes `paid` in the dashboard.
- Sign in with the admin email and add products / update order statuses.
- Test mobile layout, delivery details, failed payments, refunds and order fulfilment.
- Only after successful testing should the merchant account be activated and live Paystack keys configured.

## Admin
The account whose email exactly matches `ADMIN_EMAIL` is the admin. It can add products and update order statuses. Keep that email account secure.

## Current scope / production checklist
This starter does not yet include delivery-company integration, automatic email/SMS/push notifications, product image uploads, refunds, tax/shipping calculations, stock reservation expiry, privacy/terms pages, customer support workflows or automated backups. Add and test those before scaling. Payment status is confirmed server-side; never treat a browser redirect alone as proof of payment.

## Support / troubleshooting
- `Payments are not configured yet`: add `PAYSTACK_SECRET_KEY` to the hosting environment and redeploy.
- Database connection error: check `DATABASE_URL` and database network access.
- Admin tools missing: sign in with the exact `ADMIN_EMAIL` configured on the host.
- After changing environment variables, redeploy/restart the service.
