# Troubleshooting

Start with `npx nortap check <url> --json`, then reproduce with curl:

```sh
curl -si -A "Claude-User/1.0" http://localhost:3000/page | head -20   # expect 402 + WWW-Authenticate: Payment
curl -si -A "Mozilla/5.0 Chrome/154" http://localhost:3000/page | head -5  # expect your normal status
```

| Symptom | Cause / fix |
| --- | --- |
| Agent gets `200` | nortap isn't running for that path: check the Next `matcher`, middleware order (before static/routes), or the path is in `free`/`routes: false`. A CDN may be serving cached pages before nortap runs. |
| Agent gets `503` | Payment setup failed for agents only. The server log has a `[nortap] payment processing failed: …` line: usually a missing `MPP_SECRET_KEY` (≥ 32 bytes), an invalid or missing `NORTAP_RECIPIENT`, `base()` without a `facilitator`, or a missing `TEMPO_API_KEY`. |
| Human gets `402` | Their client sends an agent token or MPP headers. Add the token to `agents.exclude`, or use `agents.detect`. |
| `Module not found: '@modelcontextprotocol/sdk/types.js'` | Next.js: add `serverExternalPackages: ['mppx']`. Wrangler/esbuild/Vite: alias it to a stub (see any-site.md). |
| `` `X` and `Y` settle on the same rail `` | Two helpers settle on the same chain and token (e.g. `base()` + `tempoFacilitator()`). Keep one. |
| `tempo.charge() has no store … In production this throws` | Comes from mppx when a raw `tempo.charge()` is passed. Use nortap's `tempo()` helper or pass `store`. |
| Challenge `realm` is wrong | Set `realm` (or `MPP_REALM`) to the public hostname. |
| x402 clients rejected on settle | Check the facilitator supports the network; on mainnet use a real facilitator or `tempoFacilitator()`. |

Never "fix" a failing check by paying. `402` without payment is the expected result.
