# FlightAware kiosk

Full-screen display for a PiAware/SkyAware receiver. No dependencies, no build step. Works without internet, apart from flight routes. Requires Node 20+.

    npm start       # live data from the receiver
    npm run demo    # simulated aircraft
    npm run sample  # replay aircraft.json and receiver.json from this folder
    npm run tailnet         # live data, reachable only over Tailscale
    npm run tailnet:sample  # replay, reachable only over Tailscale
    npm test

Then open http://localhost:3000. Settings are environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `RECEIVER_URL` | `http://10.0.40.161:8080/skyaware` | SkyAware base URL |
| `PORT` | `3000` | Port to serve on |
| `HOST` | `127.0.0.1` | Set to `0.0.0.0` to open it from other devices |
| `ROTATE_SECONDS` | `10` | Time each aircraft is featured; `0` always features the closest |
| `ROUTES` | on | `0` turns off route lookups |
| `LAT`, `LON` | from the receiver | Override the centre of the map |

Aircraft stopped on the ground (under 3 knots) are hidden. The featured aircraft rotates through the whole list. Tap an aircraft or list row to hold it for 45 seconds; an emergency squawk holds the screen until it clears. Tap the range button to change the scale.

## Flight routes

The feed has no destinations, so the server looks up airline callsigns at [adsbdb.com](https://www.adsbdb.com) and remembers the answers for 12 hours. Only the callsign is sent: never the receiver's location, and never private tail numbers. Routes are the usual ones for a flight number, so they are hidden when they don't match where the aircraft is and where it is heading.

## Docker

Copy `compose.yml.example` to `compose.yml` and run `docker compose up -d`. The Docker host must be able to reach the receiver. There is no login, so anyone who can reach the port can see the display and the receiver's coordinates.

Publishing a GitHub release tagged like `v0.1.0` tests the code, then pushes `ghcr.io/synshop/flightaware-kiosk` as `0.1.0` and `latest`, for amd64 and arm64.

## License

[MIT](LICENSE)
