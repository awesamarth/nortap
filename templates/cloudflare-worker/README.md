# nortap Cloudflare Worker

Put nortap in front of **any** site (WordPress, Rails, Django, static hosting, …) without touching its code.
Humans pass straight through to your origin; AI agents get an HTTP `402` and pay per page.

```sh
bun install
bunx wrangler secret put MPP_SECRET_KEY   # openssl rand -base64 32
# edit wrangler.jsonc: NORTAP_RECIPIENT, NORTAP_TESTNET, and your route
bunx wrangler deploy
npx nortap check https://your-site.example/
```

The Worker must run on your site's route (so it sees every request first), or set `ORIGIN_URL`
and point traffic at the Worker. Make sure your CDN does not serve cached pages to agents before
the Worker runs.
