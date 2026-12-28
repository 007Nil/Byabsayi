# Deploying with nginx, systemd and Let's Encrypt

For one small Debian 12 server that already has a domain name pointing at it, nginx and certbot. Replace `game.example` with the domain throughout. The game listens on `127.0.0.1:3000`, and only nginx can reach it.

## 1. Node and the service

Debian's own Node 18 is too old.

```sh
curl -fsSL https://deb.nodesource.com/setup_26.x -o /tmp/node.sh && sudo bash /tmp/node.sh
sudo apt install -y nodejs git
id appuser || sudo useradd --system --no-create-home appuser
```

`/etc/systemd/system/app.service`:

```ini
[Unit]
Description=Byabsayi game server
After=network.target

[Service]
User=appuser
WorkingDirectory=/opt/app
ExecStart=/usr/bin/node server/dist/index.js
Environment=NODE_ENV=production
Environment=HOST=127.0.0.1
Environment=PORT=3000
Environment=TRUST_PROXY_HOPS=1
Environment=PUBLIC_ORIGIN=https://game.example
Restart=always
RestartSec=2
TimeoutStopSec=15
MemoryMax=700M
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

`PUBLIC_ORIGIN` is only the scheme and domain, without `/byabsayi`. `appuser` can read the game's files but not change them.

## 2. The game

```sh
sudo mkdir -p /opt/app && sudo chown $USER: /opt/app
git clone https://github.com/007Nil/Byabsayi.git /opt/app
cd /opt/app
npm ci && npm run build && npm ci --omit=dev
sudo systemctl daemon-reload
sudo systemctl enable --now app
curl http://127.0.0.1:3000/health    # {"status":"ok"}
```

## 3. nginx

`/etc/nginx/sites-available/app`, linked from `sites-enabled`:

```nginx
limit_req_zone $binary_remote_addr zone=sockets:10m rate=1r/s;
limit_conn_zone $binary_remote_addr zone=clients:10m;

server {
    listen 80;
    server_name game.example;

    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;

    # The game opens at /byabsayi/. Its files and game connection stay at /assets/ and /socket.io/.
    location = / {
        return 302 /byabsayi/$is_args$args;
    }
    location = /byabsayi {
        return 301 /byabsayi/$is_args$args;
    }
    location = /byabsayi/ {
        proxy_pass http://127.0.0.1:3000/;
    }

    location / {
        proxy_pass http://127.0.0.1:3000;
    }

    location /socket.io/ {
        limit_req zone=sockets burst=20 nodelay;
        limit_conn clients 50;
        limit_req_status 429;
        limit_conn_status 429;
        proxy_pass http://127.0.0.1:3000;
        # Setting any header here drops the ones set above, so they are repeated.
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 120s;
        proxy_send_timeout 120s;
    }
}
```

```sh
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d game.example --redirect
```

- **Reload after every change.** Until then nginx keeps using the old file.
- **Invitation links** start at `/?room=...`, so keep the redirect from `/`. Without it they stop working.
- **Another app on the same domain** must not use `/`, `/assets/`, `/icon.svg` or `/socket.io/`.
- **To open the game at the top of the domain instead,** leave out the three `location =` blocks.
- **There is no password.** Anyone with the address can open the game. `auth_basic` in `location /` and `location = /byabsayi/` adds one to the page. Leave it off `/socket.io/`, because not every browser sends the password there.

## 4. Check it

Open `https://game.example/byabsayi/` on a phone using mobile data and create a room, then:

```sh
sudo journalctl -u app | grep "First connection"
```

It should show the phone's public address, not `127.0.0.1`. The firewall should let in ports 80 and 443 but not 3000.

## Updating

This ends every game in progress, and the game is offline while it builds.

```sh
cd /opt/app
sudo systemctl stop app
git pull --ff-only && npm ci && npm run build && npm ci --omit=dev && sudo systemctl start app
```

If a step fails, the game stays stopped until it is fixed and started again.

## When something is wrong

| What you see | Likely cause |
| --- | --- |
| 502 Bad Gateway | The game is not running, or nginx points to another port. Compare `curl http://127.0.0.1:3000/health` with `proxy_pass`, and reload nginx |
| The page opens but no room can be created | The `/socket.io/` block is missing, or `PUBLIC_ORIGIN` is not the address in the browser |
| `Unit file app.service does not exist` | The service file has not been created; see step 1 |

```sh
sudo systemctl status app --no-pager
sudo journalctl -u app -n 50 --no-pager
sudo tail -n 50 /var/log/nginx/error.log
```
