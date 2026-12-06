---
name: dongle-m
description: Operate the Sonoff Dongle-M Zigbee coordinator (172.16.0.8) through its undocumented WebSocket API — device info, config backup, LED identify, reboot. Read-only and low-risk commands by default; destructive device methods (factory reset, IEEE change) are dashboard-only.
---

# Dongle-M Coordinator

Drive the Sonoff Dongle-M Zigbee coordinator over its undocumented WebSocket API. Sonoff publishes no API docs; the protocol was decoded from the dashboard frontend and is preserved here and in `scripts/dongle-m.py`.

Use this skill when asked to check, back up, identify (LED flash), or reboot the Dongle-M. For anything Zigbee-network-level (devices, interviews, pairing), use the `home-assistant` skill and Zigbee2MQTT instead — the device API exposes nothing about the mesh.

## Device facts

- Coordinator for the house; runs the Zigbee network migrated from the ZBDongle-E on 2026-11-30 (see `malazan.xyz` repo, `docs/how-to/zigbee-coordinator-migration.md`).
- Ethernet, device-level static IP `172.16.0.8` (Manual mode in the dashboard — its default Smart IP re-requests the previous lease and overrides DHCP reservations).
- Dashboard: `http://172.16.0.8` (mDNS `dongle-m.local`). Zigbee serial over TCP: `tcp://172.16.0.8:6638` (`adapter: ember` in the Z2M add-on).
- MAC (Ethernet): `20:e7:c8:d0:8a:f3`. Firmware as of 2026-12-05: ESP32 `2.0.0`, MG24 EmberZNet `9.1.0`. Auto-update is ENABLED on the device, so versions drift — treat `dongle-m.py info` output as the source of truth, not this line.
- Dashboard login: username and password are in 1Password, item `Sonoff Dongle-M` (fields `username`, `password`). The password field is CONCEALED — fetch it with `op item get "Sonoff Dongle-M" --fields password --reveal`.

## Usage

```bash
python3 ~/.pi/agent/skills_personal/dongle-m/scripts/dongle-m.py info
python3 ~/.pi/agent/skills_personal/dongle-m/scripts/dongle-m.py backup --out /tmp
python3 ~/.pi/agent/skills_personal/dongle-m/scripts/dongle-m.py identify --seconds 10
python3 ~/.pi/agent/skills_personal/dongle-m/scripts/dongle-m.py reboot --yes
```

- `info` — firmware versions, device name/IP, connection mode. Read-only.
- `backup` — downloads the device config as an **encrypted** `.enc` file (same bytes the dashboard saves). Restorable only via the dashboard's UploadBackup. Read-only.
- `identify` — flashes the LED so the physical device can be located. Harmless.
- `reboot` — reboots ESP32 + MG24; Z2M auto-reconnects. Requires `--yes`.

The script needs `websocket-client` on the system python (`uv pip install --system websocket-client`) and an authed `op` CLI.

## API notes (decoded, not documented by Sonoff)

- WebSocket `ws://172.16.0.8/api/ws`; JSON messages `{"method": "<Name>", "seq": <ms-timestamp>, "data": {...}}`. Replies are correlated by `seq` and carry the error **at the top level** of the RSP, not inside `data` — check `rsp["error"]`.
- Broadcasts (`*Notify`) arrive before and after login; collect them from connection start.
- Login: `Sys.AuthRequiredNotify` provides `{realm, nonce, qop, algorithm}`; respond with `Sys.SetLoginState` where `response = SHA256(SHA256("user:realm:pass") : nonce : cnonce : qop : SHA256("dummy_method:dummy_uri"))`, `cnonce` = 8 random alphanumerics, `username` from 1Password (not the literal `admin`).
- Method surface (from the frontend enum): `Device.RebootDevice`, `Device.ResetDevice`, `Device.SetIEEAddress`, `Device.DownloadBackup`/`UploadBackup`, `Device.Identify`, `Device.SetTurboMode`, `Device.SetAutoUpdate`, `Device.SetWebhook`/`TestWebhook`, `Network.SetEthernetConfig`/`SetWiFiConfig`/`SetApConfig`/`SetVpn`/`SetMdnsDomain`, `Sys.SetPassword`. Nothing exposes the Zigbee mesh (children, LQI, routes).

## Safety tiers

- **No confirmation:** `info`, `identify`, `backup`.
- **Explicit confirmation:** `reboot`.
- **Never scripted; dashboard only:** `Device.ResetDevice` (factory reset, wipes data), `Device.SetIEEAddress` (breaks the running Zigbee network if misused — it is the coordinator-migration feature, see the migration runbook), `Sys.SetPassword` (rotate via the dashboard or `op` directly).
