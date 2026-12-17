"""Local preview of the atlas: `npm run serve` (sync, then this) or python3 tools/serve.py [port]

Like `python3 -m http.server`, without caching so edits show up on reload; it also saves the layers of
maps/source and of the cities (maps/cities/<id>) edited with the map editor (?edit=map). Local only: it
listens on 127.0.0.1."""
import json
import re
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


SOURCE = Path(__file__).resolve().parent.parent / "maps" / "source"
LAYERS = {"land", "lakes", "rivers", "roads", "borders", "bridges", "swamps", "zones", "areas"}
CITIES = SOURCE.parent / "cities"
CITY_LAYERS = {"buildings", "roads", "structures", "water", "beach", "forest", "garden", "fields", "ice", "mountain", "ground", "labels"}


class Handler(SimpleHTTPRequestHandler):
    def do_POST(self):
        """The map editor (?edit=map) saves a layer of the source: POST /__save/<layer> with its GeoJSON, or of
        a city: POST /__save/cities/<id>/<layer>"""
        name = self.path.removeprefix("/__save/")
        city = re.fullmatch(r"cities/([a-z0-9-]+)/([a-z]+)", name)
        if city and city[2] in CITY_LAYERS and (CITIES / city[1] / "city.json").exists():
            target = CITIES / city[1] / f"{city[2]}.geojson"
        elif self.path.startswith("/__save/") and name in LAYERS:
            target = SOURCE / f"{name}.geojson"
        else:
            return self.send_error(404)
        try:
            data = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
            assert data.get("type") == "FeatureCollection" and isinstance(data.get("features"), list)
        except Exception as e:
            return self.send_error(400, f"not a FeatureCollection: {e}")
        target.write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=target.parent == SOURCE))  # the cities: as city.py writes them
        self.send_response(204)
        self.end_headers()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")  # the site's map widgets (ATLAS_URL=http://localhost:8080)
        super().end_headers()


port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
root = Path(__file__).resolve().parent.parent
print(f"Atlas on http://localhost:{port}")
class Server(ThreadingHTTPServer):
    request_queue_size = 128  # map tiles come in bursts of parallel requests (the default 5 drops some)


Server(("127.0.0.1", port), partial(Handler, directory=str(root))).serve_forever()
