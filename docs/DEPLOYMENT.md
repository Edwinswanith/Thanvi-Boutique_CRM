# Deploying to Vercel

The app runs on Vercel as a standard Next.js 15 project, with MongoDB Atlas as the database. Product photos are stored in MongoDB (GridFS), so no other storage service is needed.

## What's in the repo for Vercel

| File | Purpose |
|---|---|
| `vercel.json` | Next.js preset, `npm ci` install, functions in **Mumbai (`bom1`)**, 60 s limit for API routes, `noindex` on `/admin` and `/login`, basic security headers. |
| `.vercelignore` | Stops `vercel deploy` from the CLI uploading `.env.local`, the `.env.*` preview folders, tests and local build output. |
| `src/lib/shrinkPhoto.ts` | Vercel rejects request bodies over **4.5 MB**. The receiving and catalog photo pickers shrink any photo over 4 MB in the browser (to a long edge of at most 2560 px, JPEG) before uploading. |
| `src/lib/seo/site.ts` | If `NEXT_PUBLIC_SITE_URL` is not set, uses the Vercel production domain in production and the deployment's own URL in previews. |
| `npm run seed:prod` | Runs the seed and pending migrations using `.env.production.local`. |

## 1. Prepare MongoDB Atlas

1. Use a **separate database name** for production, e.g. `MONGODB_DB=thanvi_boutique`. Don't reuse `thanvi_crm_demo`.
2. **Network access:** Vercel functions don't have fixed IP addresses unless you buy Secure Compute. Add `0.0.0.0/0` to the Atlas IP access list, and use a database user with a long random password that can only access this database.
3. Put the cluster in **AWS Mumbai (ap-south-1)** so it's next to the `bom1` functions. If the cluster is in another region, change `regions` in `vercel.json` to the nearest Vercel region; every request makes several database round trips, so this matters.
4. Turn on backups.

## 2. Create the Vercel project

1. Push the repo to GitHub, GitLab or Bitbucket. In Vercel choose **Add New → Project** and import it. The framework (Next.js), install command and build command come from `vercel.json`. Leave the root directory as `/`.
2. Under **Settings → Environment Variables**, add:

| Key | Production | Preview | Notes |
|---|---|---|---|
| `MONGODB_URI` | ✅ | ✅ | Atlas `mongodb+srv://…` string |
| `MONGODB_DB` | `thanvi_boutique` | a separate DB, e.g. `thanvi_boutique_preview` | Never point previews at the production DB |
| `AUTH_SECRET` | ✅ | ✅ (different value) | At least 32 characters: `openssl rand -base64 32` |
| `NEXT_PUBLIC_SITE_URL` | `https://<live domain>` | leave unset | Read at **build** time, so redeploy after changing it |
| `ENABLE_TEST_CHECKOUT` | `false` | `true` if you want to test the simulated checkout | |
| `SHOP_TEST_SHIPPING_PAISE` / `SHOP_TEST_SHIPPING_GST_RATE` | optional | optional | Only used by the test checkout |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` / `RAZORPAY_WEBHOOK_SECRET` | when payments go live | test keys | |

The `SEED_*` keys are **not** needed on Vercel; they're used only by the seed command you run from your own computer (step 3).

3. Click **Deploy**.

## 3. Seed the production database (once, then after each release with new migrations)

The seed creates roles, locations, number series and the first Super Admin and Owner logins, and applies pending migrations. Run it from your own computer:

1. Create `.env.production.local` in the project folder (it is git-ignored and in `.vercelignore`):
   ```
   MONGODB_URI=<production Atlas URI>
   MONGODB_DB=thanvi_boutique
   AUTH_SECRET=<same value as on Vercel>
   SEED_SUPERADMIN_EMAIL=...
   SEED_SUPERADMIN_PASSWORD=...   # at least 10 characters
   SEED_OWNER_EMAIL=...
   SEED_OWNER_PASSWORD=...
   ```
   With the Vercel CLI you can start from `vercel env pull .env.production.local --environment=production`. Variables marked *Sensitive* in Vercel come back empty, so fill those in by hand.
2. Run the seed:
   ```bash
   npm run seed:prod
   # Windows, when the folder path contains "&":
   node node_modules/tsx/dist/cli.mjs --env-file=.env.production.local --tsconfig tsconfig.json scripts/seed.ts
   ```
3. Delete the SEED passwords from that file afterwards.

Don't run `seed:demo` or `seed:full` against production. `seed:full` refuses to run unless the DB name contains "demo" or "test".

## 4. Domain and after launch

1. **Settings → Domains:** add the shop domain, then set `NEXT_PUBLIC_SITE_URL` to it and redeploy.
2. **Razorpay:** set the webhook URL to `https://<domain>/api/webhooks/razorpay` with the same secret as `RAZORPAY_WEBHOOK_SECRET`.
3. Fill in the store details in `src/lib/seo/site.ts` and submit `https://<domain>/sitemap.xml` to Google Search Console and Bing Webmaster Tools.
4. Sign in at `/login` with the Owner account and complete the store setup wizard.

## Good to know

- **Preview deployments** get their own URL. Vercel adds `X-Robots-Tag: noindex` to them, and canonicals and the sitemap use the preview URL. Give previews their own `MONGODB_DB`.
- **Cookies:** sessions are `Secure` in production builds, so sign-in only works over HTTPS. Vercel always serves HTTPS.
- **Mutations** check that the `Origin` header matches the `Host`. Use each deployment through its own URL; a page served from one domain can't post to another.
- **Photo resizing** uses `sharp`, which Vercel installs for its Linux runtime automatically. Resized copies are cached in memory for each function instance only.
- **Cold starts** open a new Atlas connection, and `src/lib/db.ts` reuses it for later requests to the same instance. If Atlas reports too many connections, lower `maxPoolSize` in `connectDb()`.
- E2E tests (`npm run test:e2e`) run against a local production build, not Vercel.
