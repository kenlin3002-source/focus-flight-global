"""
Download open-source global aviation data (OpenFlights + OurAirports)
and Natural Earth 110m world coastline/countries GeoJSON into raw_data/.
"""
import os
import urllib.request

RAW_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "raw_data")
os.makedirs(RAW_DIR, exist_ok=True)

SOURCES = {
    "airports.dat": "https://raw.githubusercontent.com/jpatokal/openflights/master/data/airports.dat",
    "airlines.dat": "https://raw.githubusercontent.com/jpatokal/openflights/master/data/airlines.dat",
    "routes.dat": "https://raw.githubusercontent.com/jpatokal/openflights/master/data/routes.dat",
    "planes.dat": "https://raw.githubusercontent.com/jpatokal/openflights/master/data/planes.dat",
    "ourairports_airports.csv": "https://davidmegginson.github.io/ourairports-data/airports.csv",
    "world_110m.geojson": "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_admin_0_countries.geojson",
}

headers = {"User-Agent": "FocusFlightDataBuilder/1.0"}

for filename, url in SOURCES.items():
    dest = os.path.join(RAW_DIR, filename)
    print(f"Downloading {filename} from {url} ...")
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=45) as resp:
        data = resp.read()
    with open(dest, "wb") as f:
        f.write(data)
    print(f"  Saved {dest} ({len(data):,} bytes)")

print("All downloads complete.")
