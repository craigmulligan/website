# Protected apps

See [Habit tracker](habits.md) for local demo and D1 setup instructions.

Cloudflare Access controls sign-in at `craigmulligan.com/p` and its child paths.
`functions/p/_middleware.js` verifies the Access token before it serves a protected
page. It checks the signature, issuer, application audience, expiration, and user
subject. The verified subject identifies the owner of each user's habit data.
Requests without a valid token receive HTTP 403, including requests through
`website-4gi.pages.dev` and new preview deployment URLs.

The team domain and application audience in the middleware are public identifiers.
Do not put passwords, API tokens, or other secrets in static pages.

## Deployment

1. Keep the Access application and its email Allow policy enabled.
2. In **Workers & Pages → craigmulligan-dot-com → Settings → Runtime → Fail open / closed**,
   select **Fail closed**, if this setting is available on your plan. Otherwise,
   Cloudflare can serve static files without the authentication check when the
   daily Functions request allowance is exhausted.
3. Deploy the repository through the existing Pages Git integration. Pages must
   install the dependencies in `package-lock.json` and deploy the root `functions`
   directory with the Zola output in `public`. A static-only upload does not
   include the authentication check.
4. Delete old deployments or protect their URLs separately. This change does not
   modify deployments that already exist.

`static/_routes.json` is copied into the build output. It invokes Functions for
`/p` and `/p/*` only. Keep private assets and future API routes under these paths.
Do not include private content in public feeds, search indexes, or other files.

## Checks

Install dependencies with `npm ci`, then run `npm test` and `make build`.
The Makefile uses the Zola version required by this site's configuration.

To check the Pages runtime locally, run `npx wrangler pages dev public`.
Protected pages return HTTP 403 locally because local requests have no Access token.

After deployment, use a private browser window to check:

- `https://craigmulligan.com/` remains public.
- `https://craigmulligan.com/p/` requires sign-in and then shows the app index.
- `https://website-4gi.pages.dev/p/` returns HTTP 403 without a token.
- New deployment URLs also return HTTP 403 at `/p/`.
- `/p`, `/p/index.html`, and child paths cannot bypass the check.
