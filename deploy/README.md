# Deploying Swarn on one VM

People open `http://<vm-ip>/`. A small proxy (Caddy) answers on port 80 and
sends `/api` and `/ws` to the backend and everything else to the web app, so
the browser only ever talks to one address.

```
browser ──► proxy :80 ──┬─► web      127.0.0.1:3000   Docker (this repo)
                        └─► backend  127.0.0.1:8765   `swarn web`, on the VM itself
```

The web app and the proxy run in Docker. The backend runs directly on the VM
from its own checkout, bound to loopback, so nothing reaches it except through
the proxy.

**Before you start, know this:** the backend has no login. Anyone who can open
the page can send the team work and approve cards, and an approved card runs
code on the VM. Keep port 80 reachable from your office network only, or turn
on the password in `Caddyfile`.

Layout used below (two sibling checkouts):

```
/opt/swarn/
├── multi-agent-integrated/   # backend
└── MA-Frontend/              # this repo (deploy/ is in here)
```

## 1. Prepare the VM (Ubuntu / Debian)

```bash
# Docker Engine with the compose plugin
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER && newgrp docker
docker compose version

# git, and Python for the backend
sudo apt-get update && sudo apt-get install -y git python3 python3-venv

# about 3 GB free for images, plus the backend's own dependencies
df -h /
```

## 2. Get the code

```bash
sudo mkdir -p /opt/swarn && sudo chown $USER /opt/swarn && cd /opt/swarn
git clone https://github.com/<you>/multi-agent-integrated.git
git clone https://github.com/<you>/MA-Frontend.git
```

## 3. Start the backend

```bash
cd /opt/swarn/multi-agent-integrated
python3 -m venv .venv
.venv/bin/pip install --upgrade pip
.venv/bin/pip install -e .
nano .env        # the model endpoint and keys: copy them from your working machine
```

`.env` is not in git, so it has to be created on the VM. Try it once by hand:

```bash
.venv/bin/swarn web --no-open          # Ctrl+C to stop
curl -s http://127.0.0.1:8765/api/meta | head -c 200    # from a second shell
```

Then keep it running as a service:

```bash
sudo cp /opt/swarn/MA-Frontend/deploy/swarn-backend.service /etc/systemd/system/
sudo sed -i "s/YOUR_USER/$USER/" /etc/systemd/system/swarn-backend.service
sudo systemctl daemon-reload
sudo systemctl enable --now swarn-backend
systemctl status swarn-backend --no-pager
```

No `SWARN_CORS_ORIGINS` is needed: the browser reaches the backend through the
same address as the page.

## 4. Start the web app and the proxy

```bash
cd /opt/swarn/MA-Frontend/deploy
docker compose up -d --build        # the first build takes a few minutes
docker compose ps
```

## 5. Check it

```bash
curl -sI http://127.0.0.1/ | head -1                    # HTTP/1.1 200 OK  (web app)
curl -s  http://127.0.0.1/api/meta | head -c 200        # JSON              (backend, through the proxy)
```

Then open `http://<vm-ip>/` from your own machine. The dot in the top bar reads
"live" when the websocket is connected.

If the page does not load from another machine, open port 80 on the VM's
firewall (`sudo ufw allow 80/tcp`) and in your cloud or network security group.

## Updating

```bash
cd /opt/swarn/MA-Frontend && git pull
cd deploy && docker compose up -d --build

cd /opt/swarn/multi-agent-integrated && git pull && .venv/bin/pip install -e .
sudo systemctl restart swarn-backend
```

## Logs and restarts

```bash
docker compose logs -f web proxy           # from deploy/
journalctl -u swarn-backend -f             # the backend
docker compose restart proxy               # after editing Caddyfile
```

## Troubleshooting

| What you see | Likely cause |
|---|---|
| "The backend is not answering" screen | the backend is not running: `systemctl status swarn-backend`, then `curl http://127.0.0.1:8765/api/meta` on the VM |
| Page loads, dot stays "reconnecting…" | something between you and the VM blocks websockets; try from the VM's own network |
| `docker compose up` fails with "address already in use" | another service holds port 80: stop it, or set `SITE_ADDRESS=:8080` in `deploy/.env` |
| Blank page after an update | hard-reload the browser (Ctrl+Shift+R) |

## Other setups

- **HTTPS on a domain:** point the DNS name at the VM, set
  `SITE_ADDRESS=swarn.example.com` in `deploy/.env`, open ports 80 and 443, and
  `docker compose up -d`. Caddy gets the certificate itself.
- **Backend on another machine:** build the image with
  `--build-arg NEXT_PUBLIC_SWARN_API=http://that-host:8765`, start that backend
  with `--host 0.0.0.0`, and list the web app's address in its
  `SWARN_CORS_ORIGINS`. No proxy is needed then.
