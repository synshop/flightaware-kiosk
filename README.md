# FlightAware kiosk

Full-screen display for a [PiAware/SkyAware receiver](https://www.flightaware.com/adsb/piaware/).  This is a widget that runs on the main [kiosk display at the SYN Shop Makerspace](https://github.com/synshop/dashboard-qr-codes).

![Radar map beside the featured flight, its route and the aircraft list](docs/landscape.png)


## Running the Application (Docker Compose)

Copy `env.example` to `.env` and edit `.env` as needed - for example, you'll need to specify the URL of your SkyAware URL in `RECEIVER_URL`. Then run `docker compose up -d`. The Docker host must be able to reach the receiver. There is no login, so anyone who can reach the port can see the display and the receiver's coordinates.

Publishing a GitHub release tagged like `v0.1.0` tests the code, then pushes `ghcr.io/synshop/flightaware-kiosk` as `0.1.0` and `latest`, for amd64 and arm64.

## Local Development 

With Node 24+ installed, clone the repo and run the following commands:

    npm start       # live data from the receiver
    npm run demo    # simulated aircraft
    npm run sample  # replay aircraft.json and receiver.json from this folder
    npm test

Then open http://localhost:3000. To reach it from other devices, give it an address to listen on. This works with every mode:

    HOST=192.168.1.50 npm run sample

## Settings

Settings are environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `RECEIVER_URL` | `http://10.0.40.161:8080/skyaware` | SkyAware base URL |
| `PORT` | `3000` | Port to serve on |
| `HOST` | `127.0.0.1` | IP address to listen on; `0.0.0.0` means all of them |
| `ROTATE_SECONDS` | `10` | Time each aircraft is featured; `0` always features the closest |
| `ROUTES` | on | `0` turns off route lookups |
| `MAP_VIEW` | `flat` | Map to start with: `flat` or `3d` |
| `LAT`, `LON` | from the receiver | Override the centre of the map |

Aircraft stopped on the ground (under 3 knots) are hidden. The list starts with the closest aircraft; after that each one keeps its place and new ones join at the end. The featured aircraft rotates through the whole list. Tap an aircraft or list row to hold it for 45 seconds; an emergency squawk holds the screen until it clears. The map shows 50 nautical miles and never changes scale by itself: a featured aircraft beyond the edge is pinned there with its distance. Tap the range button to change the scale.

## 3D map

Tap **3D map** to see the traffic in perspective, looking north over LAS, with each aircraft at its altitude above the ground. To start in this view, set `MAP_VIEW=3d`.

The 3D map is centred on LAS and stops at 25,000 feet. Aircraft above that are left out of the map, the list and the rotation, except in an emergency. Heights are exaggerated so that they can be seen, and the ground is drawn flat at the airport's elevation. To change the centre or ceiling, edit the top of `public/scene.js`.

## Flight routes

The feed has no destinations, so the server looks up airline callsigns at [adsbdb.com](https://www.adsbdb.com) and remembers the answers for 12 hours. Only the callsign is sent: never the receiver's location, and never private tail numbers. Routes are the usual ones for a flight number, so they are hidden when they don't match where the aircraft is and where it is heading.

## Map

The line map behind the radar covers about 200 nautical miles around Las Vegas and ships with the app as `public/map.json`, so it needs no internet. Roads, water, state lines and places come from the US Census Bureau, and airports and runways from [OurAirports](https://ourairports.com/data/); all of it is public domain. To rebuild it, or to cover another area, edit the settings at the top of `tools/build-map.py` and run:

    python3 -I tools/build-map.py /tmp/mapdata public/map.json

## License

[MIT](LICENSE)
