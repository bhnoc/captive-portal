# Black Hat NOC notice deployment

The portal displays a security notice and asks the attendee to visit the NOC. The network’s captive portal handling directs the intended client to this page. The portal records the acknowledgment by IP, then the browser opens the selected search engine. In-person follow-up happens separately.

## HTTPS and proxies

Run Express behind an HTTPS reverse proxy for your portal hostname. Set `PORTAL_ORIGIN` to that HTTPS origin and advertise its `/.well-known/captive-portal` path through DHCP Option 114. The API and legacy probe redirects use this origin. The Express listener serves HTTP behind the proxy. [RFC 8908](https://www.rfc-editor.org/rfc/rfc8908.html#section-4)

For a private portal using Caddy, the [Cloudflare DNS-01 runbook](caddy-cloudflare-dns01.md) covers both automatic issuance with Caddy and [manual issuance with Certbot](caddy-cloudflare-dns01.md#manual-issuance-with-certbot).

Set `TRUSTED_PROXIES` to the actual IP addresses or CIDRs of the proxies that supply `X-Forwarded-For`. Have the edge proxy establish the forwarded chain from the connection. Express uses the socket address by default. [Express proxy guidance](https://expressjs.com/en/guide/behind-proxies/)

These `.env` settings select Google and use a proxy on the same host as Express.

```dotenv
PORTAL_ORIGIN=https://portal.example.org
TRUSTED_PROXIES=127.0.0.1
PORTAL_REDIRECT=google
```

## Connectivity probes

Direct only the clients selected for NOC follow-up to this portal. Use the HTTPS Captive Portal API with DHCP Option 114 where supported. For legacy detection, forward the plain HTTP probes you observe for those clients to Express. Blocking DNS alone cannot deliver the notice. Match the HTTP hostname and path, especially on shared vendor hosts. Let vendor HTTPS probes use their normal destination when network policy permits, and terminate portal HTTPS on your own hostname.

Keep the portal hostname reachable before acknowledgment. A path-filtering reverse proxy should forward `/portal`, `/.well-known/captive-portal`, `POST /accept`, `/portal-assets/`, and `/imgs/`. Forward `/fpjs/v4.min.js` if you use the optional browser identifier. Preserve the probe’s original HTTP `Host` header for the Ubuntu root path.

| Client | HTTP probe host and path | Portal response after acknowledgment | Source |
| --- | --- | --- | --- |
| Apple devices | `captive.apple.com/hotspot-detect.html` | `200` with Apple’s success HTML | [Apple network endpoints](https://support.apple.com/en-us/101555) |
| Android and ChromeOS | `connectivitycheck.gstatic.com/generate_204` | `204` | [Android platform source](https://android.googlesource.com/platform/frameworks/base/%2B/0c42369361f08c316d864de085b573edeb95d8b5/services/core/java/com/android/server/connectivity/NetworkMonitor.java), [ChromeOS probe documentation](https://support.google.com/chrome/a/answer/6334001#zippy=%2Ccaptive-portal-detector) |
| ChromeOS HTTP fallbacks | `play.googleapis.com/generate_204`, `www.gstatic.com/generate_204`, `safebrowsing.google.com/generate_204`, `www.googleapis.com/generate_204` | `204` | [ChromeOS probe documentation](https://support.google.com/chrome/a/answer/6334001#zippy=%2Ccaptive-portal-detector) |
| Older ChromeOS clients | `clients3.google.com/generate_204` | `204` | [ChromiumOS network portal design](https://chromium.googlesource.com/playground/chromium-org-site/%2B/55bf8b3e62e8109baf1e778bd9c8d811b6109070/chromium-os/chromiumos-design-docs/network-portal-detection/index.md) |
| Windows 10 version 1607 and later, including Windows 11 | `www.msftconnecttest.com/connecttest.txt`, `ipv6.msftconnecttest.com/connecttest.txt` | `200` with `Microsoft Connect Test` | [Microsoft NCSI defaults](https://learn.microsoft.com/en-us/troubleshoot/windows-server/networking/troubleshoot-ncsi-guidance) |
| Older Windows NCSI clients | `www.msftncsi.com/ncsi.txt`, `ipv6.msftncsi.com/ncsi.txt` | `200` with `Microsoft NCSI` | [Microsoft NCSI defaults](https://learn.microsoft.com/en-us/troubleshoot/windows-server/networking/troubleshoot-ncsi-guidance) |
| Ubuntu NetworkManager | `connectivity-check.ubuntu.com/` | `204` with `X-NetworkManager-Status: online` | [Ubuntu connectivity check](https://documentation.ubuntu.com/core/networkmanager/snap-configuration/connectivity-check/) |
| Debian NetworkManager with its connectivity package | `network-test.debian.org/nm` | `204` with `X-NetworkManager-Status: online` | [Debian package configuration](https://sources.debian.org/src/network-manager/1.52.1-1/debian/20-connectivity-debian.conf) |
| Fedora NetworkManager with its connectivity package | `fedoraproject.org/static/hotspot.txt` | `204` with `X-NetworkManager-Status: online` | [Fedora package](https://packages.fedoraproject.org/pkgs/NetworkManager/NetworkManager-config-connectivity-fedora/), [Fedora probe](https://fedoraproject.org/static/hotspot.txt) |
| Arch Linux NetworkManager | `ping.archlinux.org/nm-check.txt` | `204` with `X-NetworkManager-Status: online` | [Arch NetworkManager documentation](https://wiki.archlinux.org/title/NetworkManager#Checking_connectivity) |

If you observe a client requesting `http://archlinux.org/check_network_status.txt`, you can forward that exact HTTP host and path as a compatibility rule. The portal already handles `/check_network_status.txt`. The current Arch default is `ping.archlinux.org/nm-check.txt`. [Arch NetworkManager documentation](https://wiki.archlinux.org/title/NetworkManager#Checking_connectivity)

For a manual browser check, open `http://neverssl.com/` from a client selected for NOC follow-up. If you add a rule for this URL, configure the gateway to redirect the HTTP request directly to your HTTPS portal’s `/portal` page. [NeverSSL](https://neverssl.com/)

Windows also queries `dns.msftncsi.com` as a DNS probe. Preserve its normal DNS resolution. Android and ChromeOS can also use HTTPS probes, including `https://www.google.com/generate_204`. NetworkManager distributions and Android vendors can override probe URLs, so check the deployed client’s configuration if it uses a different host. [Microsoft NCSI guidance](https://learn.microsoft.com/en-us/troubleshoot/windows-server/networking/troubleshoot-ncsi-guidance) · [ChromeOS probe documentation](https://support.google.com/chrome/a/answer/6334001) · [NetworkManager reference](https://networkmanager.dev/docs/api/latest/NetworkManager.conf.html)

From the portal host, use these requests to simulate forwarded probes. Before acknowledgment, expect `302` to the configured portal URL. Acknowledge the notice on the same test client and repeat to check the responses in the table. Repeat the check on the event network with the platforms you support to confirm the forwarding and device behavior.

```bash
curl -i -H 'Host: www.msftconnecttest.com' http://127.0.0.1:8000/connecttest.txt
curl -i -H 'Host: connectivity-check.ubuntu.com' http://127.0.0.1:8000/
```

## Notice message

Copy `.env.example` to `.env` in the project directory. Set `PORTAL_MESSAGE` to replace the default notice body. The portal displays the custom message as plain text and preserves line breaks. Use this setting to include the NOC location for a specific event when it is known.

```dotenv
PORTAL_MESSAGE="The Black Hat NOC needs to review network activity associated with this device.
Please visit the NOC as soon as possible so we can review the activity with you. Ask event staff for directions if you need directions."
```

Restart the running portal with `npm restart` after editing `.env`. Leave the value empty to use the default notice. A `PORTAL_MESSAGE` already set in the process environment takes precedence.

## Header logo

Put your logo file in `imgs/` and set `PORTAL_LOGO` to its filename in `.env`. The portal serves the image locally. Use `PORTAL_LOGO_ALT` to give a logo that identifies your venue an accessible name.

```dotenv
PORTAL_LOGO="Venue Logo.png"
PORTAL_LOGO_ALT="Venue name"
```

Restart the portal to apply the settings. An empty `PORTAL_LOGO` uses the kit’s `blackhat-logo-white.png` from `imgs/`. Use artwork that stays legible on the black masthead.

## Portal theme

The portal uses the BHNOC dark theme with native HTML controls. Express serves the styles, fonts, and logo locally.

`portal-assets/bhnoc.css` combines the local `bhnoc-ui-kit/styles.css` imports in their original order. The kit’s font CDN import is replaced with local Archivo and Archivo Black WOFF2 files from Fontsource. Their licenses ship alongside the files. To refresh the theme, consolidate the updated kit imports in the same order, keeping the local font declarations. Portal layout and control styles live in `portal-assets/portal.css`.

## Service and log file

Run `npm start` to launch the portal under PM2. PM2 lists it as `captive-portal-<checkout-id>`. Use `npm restart` to apply settings changes and `npm stop` to stop the portal in the current checkout. The project installs PM2 with its other dependencies and requires Node.js 18 or newer.

Set `PORTAL_LOG_DIR` in `.env` to choose where PM2 writes `portal.log`. The default is `logs/portal.log` in the project directory. For a directory outside the project, use its absolute path. PM2 captures both process streams in this file, so it contains the same JSON event lines and plain-text diagnostics the portal emits in the foreground. [PM2 log management](https://pm2.keymetrics.io/docs/usage/log-management/)

```dotenv
PORTAL_LOG_DIR=/var/log/captive-portal
```

Each request handled by Express produces one JSON line with `event: "request"`, the UTC start time `ts`, `method`, `path`, `status`, elapsed milliseconds `ms`, the resolved `clientIP`, and `ua`. This includes captive portal probes, redirects, static files, and requests that end in an error. When response headers have been sent, redirect records include `location` and Captive Portal API records include the API’s `captive` value. A request that disconnects before the response finishes has `outcome: "aborted"` and `status: null`.

Acceptance events carry `event: "accept"`, `ip`, and `ts`. An accepted `POST /accept` produces both an access record and a separate acceptance event. Startup messages, application errors, and `accept_write_failed` records also go to `portal.log`.

## Acceptance records

Every successful `POST /accept` writes a JSON event to stdout with the server-resolved `ip`, UTC timestamp `ts`, and a `fingerprint` value when available. It also includes `event`, `path`, `ua`, and `xff_ip`. The `xff_ip` field is populated when Express resolves the address through trusted forwarding. Under PM2, the event is appended to `portal.log` across app restarts.

```json
{"ts":"2026-12-07T16:00:00.000Z","event":"accept","ip":"192.0.2.45","xff_ip":"","ua":"Example browser","path":"/accept","fingerprint":null}
```

Set the MongoDB connection URI in the same `.env` file to enable database logging. The example file includes the default database and collection names.

| Setting | Default | Purpose |
| --- | --- | --- |
| `MONGO_URI` | Empty | Enables a MongoDB copy of the acceptance event. |
| `MONGO_DB` | `captive` | Database name. |
| `MONGO_COLLECTION` | `portal_requests` | Collection name. |

MongoDB inserts run asynchronously. If a connection is unavailable or an insert fails, stderr emits an `accept_write_failed` event with the same `ip` and `ts` as the stdout record. The guest can continue, and the original record in `portal.log` is available for recovery.

Query the latest acceptance events for an IP in `mongosh`.

```js
db.portal_requests.find({ event: "accept", ip: "192.0.2.45" }).sort({ ts: -1 }).limit(5)
```

The optional `fingerprint` can correlate acceptance events across addresses. The device status probe uses the request IP, and its in-memory acceptance state resets on process restart.

## Verify the notice flow

1. Direct a test client to the portal and confirm the notice displays the instructions to visit the NOC. If using DHCP Option 114, verify that the advertised API and its `user-portal-url` both use HTTPS and are reachable from the client.
2. Check the box and select **Acknowledge notice**. Confirm the browser requests the configured search engine and a status recheck from the same IP reports `captive: false`.
3. Confirm the `accept` event carries the client IP and timestamp in the data source automation will use.
