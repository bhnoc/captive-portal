# Private captive portal HTTPS with Caddy and Cloudflare

This runbook uses Caddy on Debian or Ubuntu, with the Black Hat NOC portal on the same host at port `8000`. Let's Encrypt issues the publicly trusted certificate. Caddy creates a temporary DNS challenge record in Cloudflare and handles renewal. The portal host can stay private. [Let's Encrypt DNS-01](https://letsencrypt.org/docs/challenge-types/#dns-01-challenge)

Replace `portal.example.org` throughout with your real portal hostname and `10.20.30.40` with Caddy's private IP.

For a manual DNS challenge with Certbot, complete [step 1](#1-set-up-dns-and-network-access), then use the [manual issuance and installation steps](#manual-issuance-with-certbot). Certbot handles issuance and Caddy serves the certificate files.

## 1. Set up DNS and network access

1. Choose a hostname in a public DNS zone you manage in Cloudflare.
2. In the DNS service used on the event network, create an `A` record for `portal.example.org` pointing to `10.20.30.40`. Add an `AAAA` record only if clients can reach Caddy over IPv6. Internal DNS serves these address records to event clients. Cloudflare's public DNS serves the temporary `_acme-challenge.portal.example.org` TXT record that Caddy creates.
3. Allow selected event clients to reach Caddy on TCP `443` before they acknowledge the notice. If Caddy also receives legacy HTTP probes from the gateway, allow that traffic on TCP `80`. Restrict direct client access to the Node listener on TCP `8000`.
4. For automatic issuance, give Caddy outbound HTTPS access to `api.cloudflare.com` and `acme-v02.api.letsencrypt.org`, plus DNS resolution that can see the public Cloudflare zone. DNS-01 validates via public DNS without inbound access from the internet. [Caddy ACME challenges](https://caddyserver.com/docs/automatic-https#acme-challenges)

## 2. Create and store the Cloudflare token

In Cloudflare, open **My Profile → API Tokens → Create Token**. Create a custom, single-zone token with these permissions. [Create a Cloudflare API token](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/) · [Caddy Cloudflare module permissions](https://github.com/caddy-dns/cloudflare#configuration)

| Permission | Access |
| --- | --- |
| Zone → Zone | Read |
| Zone → DNS | Edit |
| Zone resources | Include only the public zone that contains the portal hostname |

If Caddy is new to this host, install the official package first to create the `caddy` systemd service and `/etc/caddy`. [Caddy installation on Debian and Ubuntu](https://caddyserver.com/docs/install#debian-ubuntu-raspbian)

Create a root-only credential file and edit it:

```bash
sudo sh -c 'umask 077; touch /etc/caddy/cloudflare.env; chown root:root /etc/caddy/cloudflare.env; chmod 0600 /etc/caddy/cloudflare.env'
sudoedit /etc/caddy/cloudflare.env
```

```dotenv
CF_API_TOKEN=replace_with_your_cloudflare_token
```

## 3. Install Caddy with the Cloudflare module

Find the server architecture with `uname -m`. On the official download page, select **Linux amd64** for `x86_64` or **Linux arm64** for `aarch64`. Add `github.com/caddy-dns/cloudflare` and download the executable to the server. Save it as `caddy-cloudflare` in your current directory. [Caddy custom download](https://caddyserver.com/download)

```bash
sudo install -m 0755 ./caddy-cloudflare /usr/local/bin/caddy-cloudflare
/usr/local/bin/caddy-cloudflare list-modules | grep -Fx dns.providers.cloudflare
```

Expect `dns.providers.cloudflare` in the output.

## 4. Configure the portal and Caddy

In the portal checkout's `.env`, set these values. If you haven't installed the portal yet, follow the [portal Quick Start](../README.md#quick-start) to create the file and install dependencies.

```dotenv
PORT=8000
PORTAL_ORIGIN=https://portal.example.org
TRUSTED_PROXIES=127.0.0.1
```

Run `npm start` on a fresh install or `npm restart` if the portal is already running under PM2.

In `/etc/caddy/Caddyfile`, add this site or add its `tls` block to the existing portal site. Keep any HTTP probe blocks used by your gateway. [Caddy TLS configuration](https://caddyserver.com/docs/caddyfile/directives/tls)

```caddyfile
portal.example.org {
    tls {
        ca https://acme-v02.api.letsencrypt.org/directory
        dns cloudflare {env.CF_API_TOKEN}
    }
    reverse_proxy 127.0.0.1:8000
}
```

If split DNS hides public challenge records from Caddy, add `resolvers 1.1.1.1` in the `tls` block, or use another reachable resolver that can see the public zone. [Cloudflare module troubleshooting](https://github.com/caddy-dns/cloudflare#troubleshooting)

## 5. Validate and restart the service

Run `sudo systemctl edit caddy` and add this drop-in. It keeps the packaged service and sets the custom executable for both start and reload. The start command omits `--environ` so the token stays out of startup logs. [Caddy service overrides](https://caddyserver.com/docs/running#overrides) · [Caddy startup flags](https://caddyserver.com/docs/command-line#caddy-run)

```ini
[Service]
EnvironmentFile=/etc/caddy/cloudflare.env
ExecStart=
ExecStart=/usr/local/bin/caddy-cloudflare run --config /etc/caddy/Caddyfile
ExecReload=
ExecReload=/usr/local/bin/caddy-cloudflare reload --config /etc/caddy/Caddyfile --force
```

```bash
sudo /usr/local/bin/caddy-cloudflare validate \
  --config /etc/caddy/Caddyfile \
  --envfile /etc/caddy/cloudflare.env
sudo systemctl restart caddy
sudo journalctl -u caddy -n 50 --no-pager
```

If validation fails, correct the configuration before restarting. In the journal, look for successful issuance for the portal hostname. Caddy will use the same DNS credentials for renewal. [Caddy configuration validation](https://caddyserver.com/docs/command-line#caddy-validate) · [Caddy automatic HTTPS](https://caddyserver.com/docs/automatic-https)

## 6. Verify from the event network

Use a test device on the event network. The first command should show Caddy's private address. Both HTTPS requests should succeed with normal certificate verification.

```bash
nslookup portal.example.org
curl -fsS -o /dev/null -w 'Portal HTTP %{http_code}\n' https://portal.example.org/portal
curl -fsS https://portal.example.org/.well-known/captive-portal
```

Expect `Portal HTTP 200`. A fresh test client should receive `"captive": true` and an HTTPS `user-portal-url` for the same hostname. If you use DHCP Option 114, advertise `https://portal.example.org/.well-known/captive-portal` for the clients intended to see the notice. Then follow the [notice flow verification](deployment.md#verify-the-notice-flow).

## Troubleshoot certificate issuance

| Symptom | Check |
| --- | --- |
| `module not registered` for Cloudflare | Verify `dns.providers.cloudflare` appears in the module list for the executable in the systemd drop-in. |
| Cloudflare rejects the request | Confirm the token is in the Caddy service's environment file and has both required permissions for the correct zone. Restart the service after changing the file. |
| TXT propagation times out | Check the Cloudflare zone for the temporary challenge record while issuance is running. Confirm Caddy's resolver sees the public zone. |
| HTTPS works on the server but fails on the event network | Check the client DNS result, routing to the private IP, and the certificate the client receives for the portal hostname. |

## Manual issuance with Certbot

This path assumes Certbot is installed and your staging dry run passed. For the manual path, the host running Certbot needs outbound access to Let's Encrypt and public DNS. The operator adds the TXT record in Cloudflare's dashboard. Debian and Ubuntu's packaged Caddy runs with group `caddy` and can serve the certificate with its standard build. [Certbot manual mode](https://eff-certbot.readthedocs.io/en/stable/using.html#manual) · [Caddy service unit](https://github.com/caddyserver/dist/blob/master/init/caddy.service)

### 1. Request the production certificate

Run this on the Caddy host with your actual portal hostname. [Let's Encrypt production ACME endpoint](https://letsencrypt.org/docs/acme-protocol-updates/#api-endpoints)

```bash
PORTAL_HOST=portal.example.org

sudo certbot certonly --manual --preferred-challenges dns \
  --server https://acme-v02.api.letsencrypt.org/directory \
  --cert-name "$PORTAL_HOST" -d "$PORTAL_HOST"
```

When Certbot pauses, create the TXT name and the **new value printed by this production run** in **Cloudflare → DNS → Records**. For `portal.example.org` in the `example.org` zone, the record name is `_acme-challenge.portal`. If you use delegated challenge DNS, publish the TXT value at the delegated target. [Let's Encrypt DNS-01](https://letsencrypt.org/docs/challenge-types/#dns-01-challenge) · [Create a Cloudflare DNS record](https://developers.cloudflare.com/dns/manage-dns-records/how-to/create-dns-records/#create-dns-records)

In another terminal, verify the new value on public DNS before pressing Enter in Certbot:

```bash
PORTAL_HOST=portal.example.org
ZONE=example.org
CHALLENGE="_acme-challenge.$PORTAL_HOST"
AUTH_NS=$(dig @1.1.1.1 "$ZONE" NS +short | head -n 1)
dig @"$AUTH_NS" "$CHALLENGE" TXT +noall +answer
dig @1.1.1.1 "$CHALLENGE" TXT +noall +answer
```

After Certbot reports success, remove the TXT value you added for this challenge. Run `sudo certbot certificates` to confirm the certificate name, expiry, and paths.

### 2. Install the certificate and key for Caddy

Use the Certbot paths reported for the portal certificate. The commands below assume the name matches `PORTAL_HOST`. The copies let the Caddy service read the files without changing permissions on Certbot's storage. [Certbot certificate files](https://eff-certbot.readthedocs.io/en/stable/using.html#where-are-my-certificates)

```bash
PORTAL_HOST=portal.example.org
CERTBOT_CERT_DIR="/etc/letsencrypt/live/$PORTAL_HOST"
CADDY_CERT_DIR="/etc/caddy/certs/$PORTAL_HOST"

sudo install -d -o root -g caddy -m 0750 "$CADDY_CERT_DIR"
sudo install -o root -g caddy -m 0640 "$CERTBOT_CERT_DIR/fullchain.pem" "$CADDY_CERT_DIR/fullchain.pem"
sudo install -o root -g caddy -m 0640 "$CERTBOT_CERT_DIR/privkey.pem" "$CADDY_CERT_DIR/privkey.pem"
sudo -u caddy test -r "$CADDY_CERT_DIR/fullchain.pem"
sudo -u caddy test -r "$CADDY_CERT_DIR/privkey.pem"
```

### 3. Configure Caddy and verify on the event network

In `/etc/caddy/Caddyfile`, use this TLS line in the portal site. Replace the site's existing automatic DNS TLS block if you added one. Keep any other sites and HTTP probe routes. [Caddy TLS certificate files](https://caddyserver.com/docs/caddyfile/directives/tls)

```caddyfile
portal.example.org {
	tls /etc/caddy/certs/portal.example.org/fullchain.pem /etc/caddy/certs/portal.example.org/privkey.pem
	reverse_proxy 127.0.0.1:8000
}
```

Reload Caddy with `sudo systemctl reload caddy`. Verify that the portal's `PORTAL_ORIGIN` matches the public certificate hostname and that Caddy can reach the Node listener. Then run the [event-network HTTPS checks](#6-verify-from-the-event-network) with normal certificate verification.

### 4. Renew before expiry

Check the expiry reported by `sudo certbot certificates` and schedule a renewal before that date. Repeat the production Certbot command with a fresh TXT value, copy the renewed files, and reload Caddy again. The packaged service uses a forced configuration reload, which re-reads certificates even when the Caddyfile is identical. Manual DNS issuance requires this repeatable operator step unless you configure an authentication hook. [Certbot manual certificates](https://eff-certbot.readthedocs.io/en/stable/using.html#manual) · [Caddy reload](https://caddyserver.com/docs/command-line#caddy-reload)
