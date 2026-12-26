# BUYWISE browser sidecar (optional)

BUYWISE's API and the upstream marketplace MCP server currently run without
Chromium. Several upstream connectors need Chrome DevTools Protocol (CDP), so
those source calls cannot run until a browser is available. This directory
contains an **optional, separate Render Private Service** for that purpose.

## Why this is separate

The current API service is on Render's free 512 MB plan. Running Chromium inside
that container would compete with Node and Python for memory and risks another
OOM restart. The sidecar uses its own 1 CPU / 2 GB instance instead.

The Blueprint is deliberately stored at `deployment/browser/render.yaml` and
must be created with that exact path. It defines only `buywise-browser`; it does
not adopt or alter the existing `buywise-api` or static web service.

## Activation

1. Review the browser container and the monthly compute charge before creating
   the service. The selected `1c-2g` plan is currently listed by Render at
   **$25/month** (1 CPU, 2 GB). The 512 MB plan is $7/month but is not the
   recommended size for a persistent Chromium process.
2. Create a Render Blueprint from this repository, using the production branch
   and Blueprint path `deployment/browser/render.yaml`. Review the proposed
   sync before approving it.
3. Deploy the new Private Service in the same workspace and Frankfurt region
   as `buywise-api`. It must remain a **Private Service**, not a public Web
   Service.
4. After the browser service is live, set these environment variables on
   `buywise-api`:
   - `CHROME_CDP_HOST`: the internal hostname shown by Render for
     `buywise-browser` (without a scheme or port).
   - `CHROME_CDP_PORT`: `9222`.
   Then deploy/restart the API and check its source outcomes.

Render private networking is scoped to services in the same workspace and
region. The browser container binds CDP to its service interface for this
internal connection; port 9222 must never be exposed publicly.

## Security and source limitations

CDP has no independent authentication: anyone who can reach the endpoint can
control the browser and read its profile. Keep the Render workspace restricted
to this application, do not add untrusted services to it, and do not put
banking, email, work, or personal-account sessions in this browser profile.
The profile is ephemeral and is not preserved across container replacement.

This service does **not** solve CAPTCHA, bypass anti-bot controls, or log into
stores. It starts a normal headed Chromium process on an Xvfb display. A source
that returns a challenge or requires a shopper login can still return
`challenge_required` / unavailable until an authorized human interaction
workflow is separately designed. No public VNC/noVNC endpoint is provided.

Wildberries' HTTP 403 is a separate issue. A working browser sidecar may help
only if the upstream WB connector's documented browser fallback is enabled and
the site permits the request; this Blueprint alone does not guarantee WB access
or 51/51 source availability.

## Local smoke test

Build and run the image in an isolated environment:

```bash
docker build -f deployment/browser/Dockerfile -t buywise-browser .
docker run --rm -p 127.0.0.1:9222:9222 buywise-browser
curl --fail http://127.0.0.1:9222/json/version
```

The local port mapping above is only for a trusted developer machine. Do not
copy that mapping into a public production service.
