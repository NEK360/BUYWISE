# BUYWISE Browser Worker — MWS Cloud (pre-deployment)

**Prepared only.** No MWS VM was contacted, no cloud/network rules or resources were created, no Render setting or service was changed, and no marketplace search was run. This reuses the existing `Dockerfile.backend` and `BROWSER_WORKER_ONLY=true`; it is not a second Worker implementation.

## Target topology

```text
BUYWISE API — existing Render service
   | Streamable HTTP over TLS; Authorization: Bearer + X-MCP-Tenant
   v
MWS VM (system Caddy is already installed and managed outside Compose)
   Caddy :80/:443 — existing public TLS edge; do not replace or restart it here
      | reverse_proxy browser-worker.buy-wise.ru -> 127.0.0.1:10000
      v
   Browser Worker container :10000 (published only as 127.0.0.1:10000:10000)
      Nginx /healthz, /mcp, protected /browser/*
      MCP HTTP :8000 (loopback only)
      headed Chromium / CDP :9222 (loopback only)
      Xvfb :99; x11vnc :5900 and websockify :6080 (loopback only)
      persistent Chrome profile volume
```

This topology is a design proposal. The existing API-to-Worker connection is **not configured**. Worker Nginx forwards MCP requests to its local MCP server, preserving Bearer and tenant headers. Browser access tickets are Ed25519-signed by the API and verified **locally** by a loopback verifier on this Worker (`127.0.0.1:3002`) using only the public key. See `deployment/backend/README.md`, section "Split deployment".

**Later API cutover, not part of this branch:** configure the Render API with `MCP_URL=https://<worker-host>/mcp`, the matching `MCP_HTTP_AUTH_TOKEN` and `MCP_HTTP_TENANT_ID`, and `BROWSER_PUBLIC_URL=https://<worker-host>`; disable its local browser runtime. The current entrypoint still launches its own MCP process when the API is configured to a remote MCP URL, so this idle local process/lifecycle must be addressed in a separately reviewed cutover. No Render variables are changed here.

## Existing Worker audit

- `Dockerfile.backend` already installs Chromium, Xvfb, x11vnc, noVNC, websockify, Nginx and `dumb-init`; Python 3.12 MCP dependencies and patches are built into the same image. No new Dockerfile is needed.
- `BROWSER_ENABLED=true` starts the browser stack. `BROWSER_WORKER_ONLY=true` omits Node API but keeps MCP and browser. `BROWSER_TICKET_PUBLIC_KEY_B64` and `BROWSER_TICKET_AUDIENCE` are mandatory in this mode. `BROWSER_AUTH_URL` is no longer used.
- Supervisor keeps API/MCP and browser in separate Linux UIDs; browser gets a clean environment, private Xauthority and profile. It starts headed Chromium, waits for loopback CDP `/json/version`, then asks the existing connector to attach. Loss of Chromium, Xvfb, VNC bridge, MCP or Nginx causes Worker exit; Docker restarts the container rather than allowing a hidden in-process fallback.
- `dumb-init` is PID 1. Supervisor traps SIGTERM/SIGINT, signals children, waits up to 10 seconds, then kills leftovers. Compose gives the Worker a 30-second stop grace period.
- MCP client in `apps/api/src/mcp.ts` uses Streamable HTTP and sends `Authorization: Bearer` plus `X-MCP-Tenant`; API MCP call gate defaults to two concurrent calls. This is separate from the upstream source/browser admission and semaphore queues. This deployment does not change `source_slot()`, source routing/grouping, the 49-source registry, renderer limit or source concurrency defaults.
- All existing 49 marketplace sources remain enabled by the existing entrypoint default. A called source may still return CAPTCHA/WAF, 403, timeout, parser error or no offers; 49 calls do not mean 49 successful stores. No result or failure is replaced by synthetic data.
- **Residual security risk:** existing Chromium command includes `--no-sandbox`. Separate UID, clean environment, private X11 and `no-new-privileges` reduce exposure but do not restore Chromium's own sandbox. This migration preserves existing behavior; do not treat it as hardened against arbitrary hostile pages.

## VM prerequisites

Target VM: `vm-buywise-worker-02` in project `proekt-buywise`. The following values come from an earlier planning note and are **NOT verified** against the live VM; confirm each one before deploying: Ubuntu 26.04 LTS, zone `ru-central1-c`, 2 vCPU, 4 GiB RAM, 50 GiB NBS-PL2 disk, network `buywise-network`, subnet `buywise-subnet` (`10.10.0.0/24`), SSH user `buywise`. Public IPv4 address and DNS name are **not supplied and must be verified**; no address is guessed. Only `vm-buywise-worker-02` is a valid deployment target; any other VM name in old notes is wrong.

A public DNS A record to the VM is required for Caddy automatic TLS. Confirm no stale AAAA record. Do not deploy until the VM, public IP/DNS, firewall, SSH access, secrets and API-side values are ready.

## Install Docker Engine and Compose

Docker's official Ubuntu instructions list Ubuntu Resolute 26.04 LTS as supported: [Docker Engine on Ubuntu](https://docs.docker.com/engine/install/ubuntu/) and [Compose plugin](https://docs.docker.com/compose/install/linux/). Use the signed Docker APT repository, not the convenience script. First inspect existing runtimes; do not remove Docker/Podman packages blindly:

```bash
cat /etc/os-release
uname -m
dpkg-query -W -f='${binary:Package} ${Version}\n' docker-ce docker-ce-cli docker.io docker-compose docker-compose-v2 containerd.io podman-docker 2>/dev/null || true
sudo apt update
sudo apt install -y ca-certificates curl git openssh-client
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
sudo tee /etc/apt/sources.list.d/docker.sources >/dev/null <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo docker version
sudo docker compose version
```

Do not add `buywise` to the `docker` group: Docker socket access is effectively root. Use `sudo docker ...`. Verify `uname -m`; the prepared path expects x86_64/amd64. If a third-party Docker runtime already exists, inspect its users and workloads before changing it.

## Get the exact private source revision

There is no verified workflow/package currently publishing this Worker image to GHCR. The prepared path therefore uses a repository-scoped read-only GitHub Deploy Key and a local build from the exact approved SHA. Keep the private key in `/home/buywise/.ssh` mode `0600`; add only its public key to the repo Deploy Keys. Do not put a private key in Git, an image, `.env`, shell history, CI artifacts or a command argument.

```bash
sudo install -d -o buywise -g buywise -m 0750 /opt/buywise
sudo -iu buywise
git clone --filter=blob:none git@github.com:NEK360/BUYWISE.git /opt/buywise/src
cd /opt/buywise/src
git fetch --depth 1 origin <40-character-approved-commit-sha>
git checkout --detach <40-character-approved-commit-sha>
git rev-parse HEAD
```

The output must exactly equal `BUYWISE_WORKER_SHA` in the VM-local `.env`. `deploy.sh` refuses a different SHA or dirty tree. It tags the image locally with the immutable commit SHA; Caddy is version-pinned to `2.11.9-alpine`. No `latest` tag is used. If a GHCR publishing route is added later, give the VM only `read:packages`; log in with `--password-stdin`, never a token in command history. GHCR is optional future work, not configured here.

## Environment and secrets

```bash
cd /opt/buywise/src
cp deploy/mws/.env.example deploy/mws/.env
chmod 600 deploy/mws/.env
```

Required values: `BUYWISE_WORKER_SHA` (exact 40-char checked-out source SHA), `BROWSER_WORKER_PUBLIC_HOST` (public DNS name), `BROWSER_TICKET_PUBLIC_KEY_B64` (public half of the API ticket key), `BROWSER_TICKET_AUDIENCE` (this Worker's `https://` origin), `MCP_HTTP_AUTH_TOKEN` and `MCP_HTTP_TENANT_ID` (must match the API when cutover is approved). Optional `MWS_HTTP_PORT` and `MWS_HTTPS_PORT` default to 80 and 443. Do not invent token/tenant values or copy Render secrets into Git. Use separately managed secrets and coordinate the exact matching API values during the later cutover. The example contains placeholders only.

Avoid plain `docker compose config` in a recorded terminal because expanded output contains secrets. Scripts use `config --quiet`.

## Deploy / verify / update / rollback

Only after VM, DNS, firewall, SSH key, `.env` and API endpoint are approved:

```bash
cd /opt/buywise/src
bash deploy/mws/deploy.sh
```

That command checks `HEAD == BUYWISE_WORKER_SHA`, a clean checkout, Compose syntax, builds only `browser-worker` from the existing `Dockerfile.backend`, starts the Worker, and waits up to 240 seconds for its healthcheck. It does not start Caddy, change Caddy, configure Render, MWS firewall or API routing.

```bash
sudo docker compose --env-file deploy/mws/.env -f deploy/mws/docker-compose.yml ps
sudo docker compose --env-file deploy/mws/.env -f deploy/mws/docker-compose.yml logs --tail 100 browser-worker
sudo docker compose --env-file deploy/mws/.env -f deploy/mws/docker-compose.yml restart browser-worker
sudo docker compose --env-file deploy/mws/.env -f deploy/mws/docker-compose.yml exec browser-worker python3 /opt/buywise-mws/healthcheck.py
```

For update: fetch/review a new source SHA, detach-checkout it, edit only `BUYWISE_WORKER_SHA` in local `.env`, then run the same deploy command. For rollback: detach-checkout the previous approved SHA, set `.env` back to it, and run the same command. Keep the previous local SHA-tagged image until the rollback window closes; do not run broad image prune.

## Persistent data, logs and limits

| Path | Persistence / purpose |
|---|---|
| `/home/buywise-browser/profile` | Named Docker volume `browser_profile`; Chrome cookies, login and manual CAPTCHA state. Sensitive. Restrict SSH/disk access. |
| `/var/lib/buywise-ticket/replay.sqlite` | Named Docker volume `browser_ticket_state`; persistent single-use ticket replay state. Survives container restarts and recreations. |
| `/run/buywise`, `/tmp`, X11 socket, Nginx temp | Ephemeral; recreated by existing entrypoint. |
| `/home/buywise-browser/*.log` | Files in container writable layer. Docker json-file rotation does **not** rotate these. Monitor their size; bounded rotation for these process logs is a follow-up before long-lived production operation. |
| `/var/lib/docker` | VM disk: images, layers, writable layer and volumes. |

Compose rotates Docker json-file logs (Worker 10 MiB × 5 files). No arbitrary container memory or CPU quota is applied. Observe host `free -h`, cgroup `memory.current`, `memory.peak`, `memory.events`, CPU and disk during initial controlled checks.

## RAM / CPU evidence and limits

Native-default paired benchmark at Worker SHA `e7de53c877f7909ac6b14bcb3f875a8bbb57f961` (base `dc3e6646b77a09c3668f1af18a22c7c48c05d9e1)): three separate 2 GiB / 1-vCPU container repeats per version, 49 source modules, two sequential searches and two concurrent MCP sessions per repeat. Native defaults were 16 (base) and 4 (optimized), no override. Optimized median cgroup peak ~1.20 GiB (range ~1.17–1.34 GiB), mean cgroup current during search ~764 MiB, mean CPU ~67.4% of one assigned CPU; no OOM or restarts. Base median peak ~1.71 GiB. Optimized sequential search latency was ~3.5× slower than base. Search completeness was false due to source failures/timeouts/challenges; this is not an all-stores success test. A 512 MiB diagnostic had `oom_kill=2`; 512 MiB is not viable.

**4 GiB VM forecast is preliminary, not a measured VM result.** The 4 GiB host has space beyond the Worker cgroup measurements for Ubuntu, Docker daemon, Caddy, page cache and other services. An optimized Worker is a plausible controlled starting point on this host, not a capacity guarantee under all sites or concurrency. Do not impose a cgroup memory/CPU limit until measured on the VM. Start with one Worker process, no mass search; verify idle readiness, CDP/MCP, manual CAPTCHA and resource headroom before considering load.

## Firewall policy (apply externally; this repo does not create rules)

| Direction | Port | Requirement |
|---|---:|---|
| Inbound TCP | 22 | SSH only from operator's known public IP/CIDR; never `0.0.0.0/0`. |
| Inbound TCP | 80 | Public Caddy HTTP redirect / ACME flow. |
| Inbound TCP | 443 | Public TLS MCP endpoint and protected noVNC/manual CAPTCHA page. |
| Inbound TCP | 9222, 5900, 6080, 8000, 10000, 2019 | Never publish/open: CDP, VNC, websockify, MCP backend, Worker Nginx and Caddy admin remain private. |
| Outbound TCP | 443 | HTTPS marketplace/API requests, Docker APT registry and HTTPS package/image downloads. |
| Outbound TCP | 22 | Only to GitHub SSH endpoints when using the Deploy Key above; otherwise omit. |
| Outbound UDP/TCP | 53 | Configured DNS resolver. |

If outbound TCP 22 is not permitted, use an owner-approved GitHub access method over HTTPS; do not broaden SSH egress to arbitrary destinations. Docker-published ports may interact with host firewall tools: use the MWS network firewall as the external boundary and review Docker's `DOCKER-USER` chain if host filtering is also used ([Docker packet filtering](https://docs.docker.com/engine/network/packet-filtering-firewalls/)). Worker publishes no host port; Caddy is the only public service.

## Remaining checks before real traffic

Ubuntu 26.04 is listed by Docker's current official Ubuntu install guide as supported. Caddy automatic TLS requires correct public DNS and inbound 80/443 ([Caddy Automatic HTTPS](https://caddyserver.com/docs/automatic-https)). No VM or public IP has been checked. The GitHub Actions smoke workflow builds and runs this exact existing Worker image, verifies Worker health (Chromium/CDP/Xvfb/VNC/websockify/MCP), direct loopback HTTP health on 127.0.0.1:10000, authenticated MCP tool listing, rejection of invalid credentials, wrong-tenant rejection, SIGTERM exit, restart recovery and absence of the MCP token from container logs. It does not execute search tools. Existing system Caddy on the VM maps public `browser-worker.buy-wise.ru` to `127.0.0.1:10000`; Caddy itself is not part of this Compose project. A successful CI smoke is not a replacement for the first controlled check on the 4 GiB VM.


## Environment tables (exact)

### Render API (`buywise-api`) — changes required only at the cutover, not by this PR

| Variable | Required for split | Value / source | Secret |
|---|---|---|---|
| `BROWSER_ENABLED` | must be `false` after cutover (Worker owns the browser) | `false` | no |
| `BROWSER_WORKER_ONLY` | not used by the API service | unset | no |
| `MCP_URL` | yes | `https://browser-worker.buy-wise.ru/mcp` | no |
| `MCP_HTTP_AUTH_TOKEN` | yes | same value as Worker | **yes** |
| `MCP_HTTP_TENANT_ID` | yes | same value as Worker | yes |
| `BROWSER_PUBLIC_URL` | yes | `https://browser-worker.buy-wise.ru` | no |
| `BROWSER_TICKET_PRIVATE_KEY_B64` | yes | Ed25519 PKCS#8 DER, base64, one line | **yes** |
| `BROWSER_HANDOFF_TOKEN_SECRET` | not required in split (HMAC path unused) | keep unset on the split API | yes |
| `WEB_ORIGINS`, `REDIS_URL`, `GUEST_QUOTA_HMAC_SECRET`, … | unchanged | existing values | per existing policy |

### MWS Browser Worker (`deploy/mws/.env`)

| Variable | Value | Secret |
|---|---|---|
| `BUYWISE_WORKER_SHA` | exact 40-char SHA checked out at `/opt/buywise/src` | no |
| `BROWSER_TICKET_PUBLIC_KEY_B64` | matching SPKI DER public key, base64, one line | no |
| `BROWSER_TICKET_AUDIENCE` | `https://browser-worker.buy-wise.ru` (must equal the API's `BROWSER_PUBLIC_URL` origin) | no |
| `MCP_HTTP_AUTH_TOKEN` | same as Render API | **yes** |
| `MCP_HTTP_TENANT_ID` | same as Render API | yes |

## Deployment order (future, after separate approval)

1. Merge only after review and green CI; no merge is performed by this branch.
2. Generate the Ed25519 pair locally; store the private value in the Render secret store only.
3. Prepare the MWS VM and `.env` with the **public** key and audience (Worker first, so it can verify before the API signs).
4. Deploy the Worker at the exact SHA; confirm `/healthz`, authenticated `/mcp` tool listing, and that `/browser/access` without a ticket returns 401.
5. Only then set Render `BROWSER_PUBLIC_URL`, `BROWSER_TICKET_PRIVATE_KEY_B64`, `MCP_URL`, and the MCP token/tenant. Keep the old Render values recorded for rollback.
6. Run one controlled search that requires a human check; complete it manually in the Worker window.

## Rollback plan

* **Worker:** `.env` back to the previous approved `BUYWISE_WORKER_SHA`, detach-checkout that SHA, run `deploy.sh` again. Keep the previous image until the window closes.
* **API:** restore the previous Render env values (remove `BROWSER_PUBLIC_URL` and `MCP_URL` to return to the local runtime, restore `BROWSER_ENABLED`). Unset `BROWSER_TICKET_PRIVATE_KEY_B64` to immediately stop issuing split tickets; the browser-access route then returns 503 `browser_handoff_not_configured` instead of issuing an unverifiable ticket.
* **Key compromise:** unset the Render private key, generate a new pair, deploy the new public key to the Worker, then set the new private key on Render. The old public key remains in the Worker until the new key is deployed; ticket replay state is persistent SQLite and is not cleared by a restart.
* Rollback never requires a public exposure of `/api/internal/*`.

## Remaining actions that need MWS or Render access (not performed here)

* Confirm VM `vm-buywise-worker-02`, public DNS for `browser-worker.buy-wise.ru`, firewall (80/443 public only), and SSH allowlist.
* Generate and store the ticket key pair; set the Render private key and the Worker public key.
* Run `deploy.sh` on the VM and the smoke checks on the real host (none were run here).
* Verify the MCP bearer/tenant gate on the Worker. The ASGI 401/403 boundary is in PR #36 and is **not** on this branch.
