# Nearby

Share files and messages with devices on your Wi-Fi. Open the page on two devices, tap the one that appears on the radar, and send. No account, no upload, no server of your own.

## Deploy on GitHub Pages

1. Create a new repository on GitHub.
2. Upload `index.html` and this `README.md` to the repository root.
3. Open **Settings → Pages**.
4. Under **Build and deployment**, set **Source** to **Deploy from a branch**, pick **main** and the **/ (root)** folder, then **Save**.
5. After a minute your site is live at `https://<your-username>.github.io/<repository-name>/`.

Open that address on two devices that share a network and they find each other.

## How it works

- Each tab gets an 8-character code (letters and digits). Enter another device's code and tap **Join** to connect across networks.
- Devices on the same public IP appear on each other's radar. Nearby looks up your public IP, hashes it, and uses the hash as a topic on a public MQTT broker to announce itself.
- The same broker passes the WebRTC handshake. After that, files and messages travel directly between the two devices, encrypted, and never touch the broker.
- Every connection and every file needs to be accepted by the receiving device.

## Services used

| Purpose | Service |
| --- | --- |
| Public IP lookup | api.ipify.org (fallback: cloudflare.com/cdn-cgi/trace) |
| Message relay for discovery and handshake | broker.emqx.io, test.mosquitto.org, broker.hivemq.com (tried in this order) |
| MQTT client library | mqtt.js from jsDelivr or unpkg |
| NAT traversal | Public STUN servers from Google and Cloudflare |

These are free public services with no guarantees. To use your own broker, change the `BROKERS` list near the top of the discovery section in `index.html`.

## Limits

- Needs an internet connection on both devices to discover each other and start a connection.
- Guest Wi-Fi networks that isolate devices can block the direct connection.
- Received files are held in memory until saved, so very large files may not fit on older phones.
