# Captive Portal (DHCP Option 114 + RFC 8910 & 8908)

A Black Hat NOC security notice for attendees whose device is associated with potentially harmful network activity. The notice asks them to visit the NOC in person so the team can review the activity with them. The theme, fonts, and logo load from the portal itself. Once the server records acknowledgment, the browser opens DuckDuckGo or Google. The server reports captive status through the Captive Portal API and supported connectivity probes.

## Files
- `index.html` — Security notice with instructions for visiting the NOC and an acknowledgment form.
- `portal-assets/` — BHNOC dark theme, portal styles, and local web fonts.
- `index.js` — Node.js/Express HTTP server:
  - Serves Captive Portal API at `/.well-known/captive-portal`.
  - Serves UI at `/portal`.
  - Records the acknowledgment at `POST /accept`.

## Quick Start

Install Node.js 18 or newer, then run these commands on the portal host:

```bash
git clone https://github.com/bhnoc/captive-portal.git
cd captive-portal
npm ci
cp .env.example .env
npm start
```

The checkout includes the Black Hat logo, theme, and fonts. `npm ci` installs the local PM2 dependency. Open `http://127.0.0.1:8000/portal` from the portal host to confirm the security notice. The Captive Portal API is at `http://127.0.0.1:8000/.well-known/captive-portal`.

For an event deployment, set `PORTAL_ORIGIN` to your HTTPS portal origin and `TRUSTED_PROXIES` if requests come through a trusted reverse proxy. Make the portal and its local assets reachable by the clients directed to the notice. Use the [deployment guide](docs/deployment.md#https-and-proxies) and the [connectivity probe domain list](docs/deployment.md#connectivity-probes).

To upgrade an existing checkout on `main`, run `git pull --ff-only origin main`, `npm ci`, and `npm restart`. Keep your existing `.env`. If an older `PORTAL_MESSAGE` still contains guest Wi-Fi terms, clear it to use the default security notice or replace it with your event-specific notice.

## Configuration

`npm start` runs the portal under PM2 and loads `.env` from the project directory. Copy `.env.example` to `.env` to configure all portal settings in one file. Variables already set in the process environment take precedence.

| Setting | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8000` | Express listener port. |
| `PORTAL_REDIRECT` | `duckduckgo` | Landing page after acknowledgment. Set `PORTAL_REDIRECT=google` for Google. |
| `PORTAL_MESSAGE` | Black Hat NOC security notice | Plain text that replaces the notice body and preserves line breaks. |
| `PORTAL_LOGO` | Bundled white Black Hat logo | Image filename in `imgs/` for the dark masthead. |
| `PORTAL_LOGO_ALT` | Empty | Optional accessible description of the custom logo. |
| `PORTAL_ORIGIN` | Local HTTP URL derived from the request | Public HTTPS origin, such as `https://portal.example.org`. Set this for DHCP Option 114 and for probes forwarded to the portal. |
| `TRUSTED_PROXIES` | Empty | Comma-separated IP addresses or CIDR ranges for the proxies that provide client addresses. With the default, Express uses the socket address. |
| `PORTAL_LOG_DIR` | `logs` | Directory for PM2’s combined `portal.log`. Relative paths start at the project root. |
| `MONGO_URI` | Empty | MongoDB connection URI. Set it to record acknowledgments in MongoDB. |
| `MONGO_DB` | `captive` | MongoDB database name. |
| `MONGO_COLLECTION` | `portal_requests` | MongoDB collection name. |

## Service and logs

PM2 writes the portal’s stdout and stderr to `logs/portal.log` by default. The file records every request handled by Express, including portal probes, redirects, and static file requests, with the client IP and UTC timestamp. Use `npm restart` after a configuration change and `npm stop` to stop the portal. `npm run start:node` runs it in the foreground and writes to the terminal. [Log format and placement](docs/deployment.md#service-and-log-file)

## How It Works
- API returns JSON like:
  ```json
  {
    "captive": true,
    "user-portal-url": "http://<server>:8000/portal"
  }
  ```
- The page sends `POST /accept` with an optional `visitorId`. Express records the acknowledgment and returns `204` with the `Portal-Redirect` header. The page follows that URL after success and offers a retry after a failed submission.
- Captive status is tracked in memory by client IP. Retained acceptance events can be queried by IP and correlated with the optional fingerprint. See [acceptance records](docs/deployment.md#acceptance-records).

## Configure DHCP Option 114
Set DHCP Option 114 to the public HTTPS Captive Portal API URI where clients are intended to use the notice.

```
https://portal.example.org/.well-known/captive-portal
```

- dnsmasq (`dnsmasq.conf`):
  ```
  dhcp-option=option:captive-portal,https://portal.example.org/.well-known/captive-portal
  ```

- ISC dhcpd (`dhcpd.conf`):
  ```
  option captive-portal code 114 = text;
  option captive-portal "https://portal.example.org/.well-known/captive-portal";
  ```

- Kea DHCP (JSON):
  ```json
  {
    "Dhcp4": {
      "option-data": [
        {
          "name": "captive-portal",
          "code": 114,
          "space": "dhcp4",
          "data": "https://portal.example.org/.well-known/captive-portal"
        }
      ]
    }
  }
  ```

- Windows Server DHCP (PowerShell):
  ```powershell
  Add-DhcpServerv4OptionDefinition -Name "Captive Portal" -OptionId 114 -Type String -Description "RFC8910 Captive Portal API URI"
  Set-DhcpServerv4OptionValue -OptionId 114 -Value "https://portal.example.org/.well-known/captive-portal"
  ```

## Testing

Run `npm test` on Node.js 20 or newer. The suite opens loopback HTTP servers and uses a MongoDB stub for logging success and failure.

- Check API before acceptance:
  ```bash
  curl -H "Host: <server>:8000" http://<server>:8000/.well-known/captive-portal
  ```
  Should show `"captive": true`.

- Open the portal UI, check the box, and select **Acknowledge notice**:
  ```
  http://<server>:8000/portal
  ```

- Re-check API after acceptance:
  ```bash
  curl -H "Host: <server>:8000" http://<server>:8000/.well-known/captive-portal
  ```
  Should show `"captive": false` for your client IP.

## Production Considerations
- Configure the public HTTPS origin and trusted proxies for your network.
- Retain `portal.log` or enable MongoDB for acceptance history used by automation.
- Verify that a client directed to the portal can see the security notice and reach the configured search page after acknowledgment.

## Troubleshooting
- If clients still appear captive:
  - Verify DHCP Option 114 value is the API URI.
  - Confirm client can reach `/.well-known/captive-portal`.
  - Ensure clients and server see distinct client IPs (NAT may cause sharing).
- If the server restarts, acceptance state is lost (in-memory). Consider persistence.

For legacy captive portal detection, use the [connectivity probe domain, path, and response table](docs/deployment.md#connectivity-probes). It includes operator checks for forwarded probes and separates platform defaults from older fallbacks.
