# Edge Caddy (shared reverse proxy for the VPS)

One Caddy owns ports 80/443 for every site on the VPS. It lives in `/opt/edge`
and is never recreated by a project deploy.

```
/opt/edge/
  compose.yml              # this directory
  .env                     # DOMAIN, ACME_EMAIL, MAINTENANCE_*, STAGING_BYPASS_SECRET, OBS_PATH_SECRET (mode 600)
  Caddyfile                # global options + import sites/*.caddy
  bin/apply-caddy-file.sh  # validate + hot-reload, restores the previous file on error
  sites/                   # one file per site, owned by its project
    hoopslive.caddy        #   repo hoopslive    deploy/caddy/hoopslive.caddy
    store.caddy            #   repo Crimsons     deploy/caddy/store.caddy
    relay.caddy            #   this directory    (no repo yet)
    portfolio.caddy        #   this directory    (no repo yet)
  routes/                  # routes imported inside the hoopslive.ch site block
    vext.caddy             #   repo Vext-platform deploy/caddy/vext.caddy
    crimsons-obs.caddy     #   repo Crimsons      deploy/caddy/crimsons-obs.caddy
```

Every upstream must join the external `edge` network. Upstream names on that
network are unique per project (`hoopslive-backend`, `vext-backend`,
`crimson-store`, ...).

## Day-to-day

```bash
# From a project checkout on the VPS
/opt/edge/bin/apply-caddy-file.sh sites deploy/caddy/hoopslive.caddy hoopslive.caddy

# Toggle HoopsLive maintenance (env is read at container start)
sed -i 's/^MAINTENANCE_MODE=.*/MAINTENANCE_MODE=true/' /opt/edge/.env
docker compose -f /opt/edge/compose.yml up -d --force-recreate
```

## Visit log

Every site block starts with `import access_log` (snippet in `Caddyfile`), so
requests to all sites end up in one JSON file per day:

```
/data/logs/access.log                      # today, in the caddy_data volume
/data/logs/access-<date>-time.log.gz       # previous days, removed after 7 days
```

- Rotation at 00:00 UTC or 50 MiB, at most 20 archives, so it can never fill the disk.
- Kept: time, IP address, method, host, URL, status, size, duration, user agent.
- Never written: headers (cookies, `Authorization`, `Referer`, `Location`) and
  secrets in URLs (tokens, codes, preview and OBS secrets, invite links, any
  parameter value of 24 or more plain characters), shown as `REDACTED`. The same
  filter applies to `docker logs edge-caddy`. A new route with a secret in its path needs a line in `Caddyfile`.
- The file contains IP addresses: do not copy it off the VPS or to R2.

```bash
# Who called a given route
docker exec edge-caddy sh -c 'cat /data/logs/access.log; zcat /data/logs/*.gz 2>/dev/null' \
  | grep '/vext/api/items/store' \
  | jq -r '[(.ts|todate), .request.client_ip, .status, .request.uri, .user_agent] | @tsv'
```

`Caddyfile` is bind-mounted as a single file: update it in place (`cat new >
/opt/edge/Caddyfile`), because `cp`-by-rename or `mv` leaves the container on the
old copy. Update it before any site file that imports the snippet.

## One-time cutover from hoopslive-caddy

Expected downtime: about 10 seconds (ports 80/443 change owner).

```bash
# 1. Prepare (no impact)
install -d -m 755 /opt/edge/sites /opt/edge/routes /opt/edge/bin /opt/edge/rollback
cp -p /opt/hoopslive/Caddyfile /opt/edge/rollback/Caddyfile.hoopslive
cp infra/edge/{compose.yml,Caddyfile} /opt/edge/
cp infra/edge/sites/*.caddy /opt/edge/sites/
install -m 755 infra/edge/bin/apply-caddy-file.sh /opt/edge/bin/
cp <hoopslive>/deploy/caddy/hoopslive.caddy  /opt/edge/sites/
cp <crimsons>/deploy/caddy/store.caddy       /opt/edge/sites/
cp <crimsons>/deploy/caddy/crimsons-obs.caddy /opt/edge/routes/
cp <vext>/deploy/caddy/vext.caddy            /opt/edge/routes/
# .env: copy only the Caddy variables from /opt/hoopslive/.env
install -m 600 /dev/null /opt/edge/.env && grep -E '^(DOMAIN|ACME_EMAIL|MAINTENANCE_MODE|MAINTENANCE_UNTIL_UNIX|MAINTENANCE_BYPASS_SECRET|STAGING_BYPASS_SECRET|OBS_PATH_SECRET)=' /opt/hoopslive/.env > /opt/edge/.env

# 2. Shared network, attach running upstreams without restarting them
docker network create edge
for c in hoopslive-frontend hoopslive-frontend-dev vext-backend vext-ws crimson-store relay-app portfolio-app; do
  docker network connect edge "$c"
done
docker network connect --alias hoopslive-backend edge "$(docker compose -p hoopslive-slim ps -q backend)"
docker network connect --alias hoopslive-backend-dev edge hoopslive-backend-dev

# 3. Validate the full config with a throwaway container (no ports)
docker run --rm --env-file /opt/edge/.env \
  -v /opt/edge/Caddyfile:/etc/caddy/Caddyfile:ro \
  -v /opt/edge/sites:/etc/caddy/sites:ro -v /opt/edge/routes:/etc/caddy/routes:ro \
  caddy:2.11.4-alpine caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile

# 4. Switch (downtime starts)
docker stop hoopslive-caddy            # stopped, NOT removed: it is the rollback
docker compose -f /opt/edge/compose.yml up -d
```

Checks right after:

```bash
for h in hoopslive.ch www.hoopslive.ch store.hoopslive.ch relay.hoopslive.ch portfolio.hoopslive.ch; do
  curl -s -o /dev/null -w "$h %{http_code}\n" "https://$h/"
done
curl -fsS https://hoopslive.ch/api/health
curl -fsS https://dev.hoopslive.ch/api/health
curl -s -o /dev/null -w "vext ws %{http_code}\n" --http1.1 -H "Connection: Upgrade" -H "Upgrade: websocket" \
  -H "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==" -H "Sec-WebSocket-Version: 13" https://hoopslive.ch/vext/ws
docker logs --tail 50 edge-caddy
```

Then merge the project PRs (hoopslive, Vext-platform, Crimsons) so their
compose files declare the `edge` network and their deploys call
`apply-caddy-file.sh` instead of recreating Caddy. Remove `hoopslive-caddy`
(`docker rm hoopslive-caddy`) only after 48 h without issue.

## Rollback (about 10 seconds)

```bash
docker compose -f /opt/edge/compose.yml down
docker start hoopslive-caddy
```

The old container, its networks and its volumes are untouched by the cutover,
so it restarts with its previous config.

If the hoopslive PR was already merged, `/opt/hoopslive/Caddyfile` no longer
exists and the old container cannot start. Restore it first:

```bash
cp -p /opt/edge/rollback/Caddyfile.hoopslive /opt/hoopslive/Caddyfile
docker compose -f /opt/edge/compose.yml down
docker start hoopslive-caddy
```

Then revert the hoopslive PR so its deploy manages Caddy again.
