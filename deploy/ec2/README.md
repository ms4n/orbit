# Deploying Orbit on keystone-production-apps

Orbit runs as one container on the shared EC2 host, following the host's rules in
`/opt/apps/AGENTS.md`: it only touches `/opt/apps/orbit/` and `/opt/apps/edge/sites/orbit.caddy`.

| File here | On the server |
| --- | --- |
| `app.conf` | `/opt/apps/orbit/app.conf` |
| `app.env.example` | `/opt/apps/orbit/app.env` (fill in `OWNER_EMAIL` and `ALLOWED_EMAILS` there) |
| `secrets.map` | `/opt/apps/orbit/secrets.map` |
| `compose.yaml` | `/opt/apps/orbit/compose.yaml` |
| `orbit.caddy` | `/opt/apps/edge/sites/orbit.caddy` |

Release:

1. Build for the host's CPU and push to ECR:
   `docker buildx build --platform linux/amd64 -t 415407325762.dkr.ecr.ap-south-1.amazonaws.com/orbit:<git-sha> --push .`
2. `sudo /opt/apps/bin/deploy.sh orbit <git-sha>`: fetches secrets, pulls, starts, waits for
   `/healthz`, and rolls back to the previous image if it doesn't come up. The container runs
   the database migrations before the server starts (compose `command`), so a failed migration
   is rolled back the same way.
3. Check: `/opt/apps/bin/status.sh`.

The hostname: DNS `orbit.liwip.com` A `15.207.195.50`, then `/opt/apps/bin/edge-reload.sh`, which
validates the whole Caddy config before loading it.
