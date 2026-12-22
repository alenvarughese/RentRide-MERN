# RentRide branch review

This branch changes both applications and the database schema. Review in an isolated staging environment first. No production data migration, payment, provider reconfiguration, secret rotation or deployment is part of this branch.

## Reproduce checks

Use Node 22 or 24 and npm. The browser suite expects the default development API origin in the built frontend. Build without a production VITE_API_BASE_URL for this check. Set CHROME_BIN to a local Chrome or Chromium executable. Leave ports 5000 and 5199 free. The first test run downloads MongoDB for the isolated replica set.

~~~sh
cd rentride
npm ci
npm run build
cd ../rentride-backend
npm ci
npm test
npm run test:browser
~~~

The API tests use temporary data, simulated Stripe sessions and locally signed webhook fixtures. They cover concurrent holds, invalid intervals, prices, cancellation tiers, user and admin boundaries, OTP replay, maintenance, coupons, late payment, extension, handover, inspection, deposit refunds and PDF generation. The browser suite uses generated test sessions and the production build. It checks route rendering, key controls, mobile overflow, administrator tabs and pricing inputs. It does not process a live payment or prove email delivery.

## Configuration before staging

| Setting | Purpose |
|---|---|
| MONGO_URI | Isolated MongoDB replica set or compatible sharded cluster with transaction support. Standalone MongoDB cannot process reservations. |
| CLIENT_URL | Exact frontend origin without a trailing slash. Used for CORS and checkout redirects. |
| VITE_API_BASE_URL | Backend origin at frontend build time. |
| JWT_SECRET and JWT_EXPIRE | New private signing key and optional customer token lifetime. Admin sessions last two hours. Existing sessions must sign in again. |
| NODE_ENV | Set to production on hosted services. |
| ADMIN_TOTP_SECRETS | Private JSON object mapping each admin MongoDB ID to a separate Base32 authenticator secret. Enroll each admin securely out of band before production login. Use standard six-digit, 30-second TOTP. Missing production enrollment prevents admin login. |
| STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET | Use matching test-mode credentials for staging. Register POST /api/payments/webhook with the backend. |
| SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, FROM_EMAIL | Configure a verified sender. Test registration, verification, reset, status notices and support replies. Email verification is required to reserve. |
| TRUST_PROXY_HOPS | Match the actual trusted reverse proxy path. Defaults to zero. Verify rate limiting in staging. |
| TURNAROUND_MINUTES | Preparation time between reservations. Defaults to 30. |

Subscribe to checkout.session.completed, checkout.session.expired, refund.created, refund.updated and refund.failed. Stripe Checkout accepts cards. Use an always-running backend for the 30-second expiry, notification, reminder and refund loop. Start with a single worker instance. Monitor queue age, retries, unsuccessful refunds and email delivery. The readiness endpoint /api/ready checks MongoDB topology. /api/health is a liveness check.

## Review commercial defaults

- Times use IST. Rentals run from four hours to 90 days. Round partial hours up and cap the remainder of each 24-hour block at the day rate. A weekend pickup percentage defaults to zero. Each paid active-trip extension uses a separate quote with a minimum of four hours and no second deposit.
- Checkout holds last at most 15 minutes or until pickup. Successful payment confirms an eligible hold. Late payments enter refund review with a refund queued. The customer can cancel an unused hold in the dashboard.
- Existing 18% tax and ₹5,000 deposit assumptions remain. Discounts and points cannot consume the deposit. Approve tax treatment and commercial terms before launch.
- Customer rental refund tiers are 100%, 75%, 50% and 25% at 24, 12, 6 and fewer hours before pickup. Return the deposit on cancellation. Admin cancellation refunds the full payment. No-show returns only the deposit. Check these rules and the drafted policy pages with the business owner.
- Late fees are estimates for staff review. Staff enter the actual deduction with a reason. Larger damage claims require separate resolution. Document fuel and excess-distance prices before charging. Inspect and settle returns manually.
- Wishlist data stays in the browser. The map opens a location search. Support keeps recent tickets and sends replies by email. History, reminders and status notices are available in the dashboard.

## Migration and outstanding work

1. Back up the database and test restoration in isolation. Resolve duplicate payment references before building unique indexes. Reconcile pending payments, legacy bookings without valid times, overdue rentals and vehicles previously marked rented for future reservations. Verify all fleet rates are positive. Check timezone conventions and linked customer and vehicle records. No automatic bulk rewrite is included.
2. The branch removes tracked licence images. They remain in earlier public history and on other branches. Limit exposure, investigate prior access and rotate any previously tracked secrets. Coordinate history cleanup separately. Existing licence files are not migrated. Request a fresh upload or arrange a controlled private migration. Restrict document retention and backup access. New licences and handover images use authenticated MongoDB storage. Public vehicle uploads still need durable hosting.
3. Verify Stripe test-mode redirect, closed-tab payment, timeout, retry, refund failures and reconciliation with the provider dashboard. The refund queue flags aged submissions for manual review. Investigate failures before issuing any replacement. Test a real SMTP provider and authenticator enrollment. Validate policy text, business contact information, rental contracts, insurance and retention rules before taking customers.
4. Before scaling, run staging load tests, configure external monitoring and backups, and move long-running jobs to a durable worker with delivery leases. Admin listings currently fetch multiple API pages into memory. Complete server-side reporting for very large fleets. Browser push, interactive map search, signed rental agreements and automated dispute resolution are outside this revision.
5. Deploy frontend and backend together only after review. For rollback, pause checkout, preserve payment and refund records, reconcile in-flight Stripe events and restore compatible app versions together. Never blindly restore an old database over new customer transactions.
