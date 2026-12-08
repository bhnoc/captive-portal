# Changelog

## Unreleased

- Document the NeverSSL manual redirect check and the older ChromeOS and optional NetworkManager probe URLs.
- Document fresh installs, upgrades, and current captive-portal probe domains. Handle modern Windows NCSI probes and the NetworkManager paths used by Ubuntu, Debian, and Arch Linux.
- Show a Black Hat NOC security notice for potentially harmful activity associated with the device, with instructions to visit the NOC for an in-person review.
- Apply the BHNOC dark theme, local Archivo fonts, and white Black Hat masthead logo to the notice and acknowledgment form.
- Record every Express request in `portal.log` with its client IP and timestamp, including redirects, static files, errors, and captive portal probes.
- Run the portal under PM2 and combine its acceptance, request, and error output in a configurable `portal.log`.
- Improve phone layout, control contrast, retry focus, and redirect guidance.
- Make the header logo and its accessible description configurable in `.env`.
- Restore DuckDuckGo as the default landing page and make Google selectable with `PORTAL_REDIRECT`.
- Make the notice text configurable through `PORTAL_MESSAGE`.
- Load `.env` when starting the portal and include all portal settings in `.env.example`.
- Redirect after successful acceptance and provide an in-page retry when submission fails.
- Send the optional FingerprintJS visitor ID and allow the guest to continue when it is unavailable.
- Log each acceptance with its IP and timestamp, and report missed MongoDB writes.
- Add an HTTPS portal origin setting and explicit reverse-proxy trust for client IP resolution.
- Repair the npm start commands and update Express to include patched request parsing and proxy address dependencies.
- Upgrade Mongoose to 7.8.14 and `ip-address` to 10.7.7 to resolve the remaining npm audit findings.
