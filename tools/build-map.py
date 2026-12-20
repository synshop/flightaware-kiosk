#!/usr/bin/env python3
"""Build public/map.json, the line map behind the radar, from public-domain data.

    python3 -I tools/build-map.py DOWNLOAD_DIR public/map.json

Missing source files are downloaded into DOWNLOAD_DIR. Roads, water, state lines and places come from the
US Census Bureau; airports and runways from OurAirports. To cover another area, change the settings below.
"""
import csv, io, json, math, os, struct, sys, urllib.request, zipfile

CENTER = (36.17, -115.14)  # central Las Vegas
TIGER = 'https://www2.census.gov/geo/tiger/TIGER2024/'
OUR = 'https://davidmegginson.github.io/ourairports-data/'
ROADS = ['32', '04', '06', '49']          # states
WATER = ['32003', '04015']                # counties
SOURCES = {
    **{f'roads_{s}.zip': f'{TIGER}PRISECROADS/tl_2024_{s}_prisecroads.zip' for s in ROADS},
    **{f'water_{c}.zip': f'{TIGER}AREAWATER/tl_2024_{c}_areawater.zip' for c in WATER},
    'states.zip': 'https://www2.census.gov/geo/tiger/GENZ2023/shp/cb_2023_us_state_500k.zip',
    'places.zip': 'https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/2024_Gaz_place_national.zip',
    'airports.csv': OUR + 'airports.csv', 'runways.csv': OUR + 'runways.csv',
}
# Place: widest range (nm) at which its name is shown
PLACES = {('NV', 'Las Vegas'): 250, ('NV', 'Henderson'): 25, ('NV', 'Boulder City'): 50, ('NV', 'Pahrump'): 100,
    ('NV', 'Mesquite'): 100, ('NV', 'Laughlin'): 50, ('NV', 'Indian Springs'): 50, ('NV', 'Searchlight'): 50,
    ('NV', 'Moapa Valley'): 50, ('NV', 'Beatty'): 100, ('NV', 'Tonopah'): 250, ('NV', 'Caliente'): 150, ('NV', 'Alamo'): 100,
    ('AZ', 'Kingman'): 150, ('AZ', 'Bullhead City'): 100, ('AZ', 'Lake Havasu City'): 150, ('AZ', 'Flagstaff'): 250,
    ('UT', 'St. George'): 150, ('UT', 'Cedar City'): 250, ('CA', 'Baker'): 100, ('CA', 'Barstow'): 250,
    ('CA', 'Needles'): 100, ('CA', 'Los Angeles'): 250, ('CA', 'Bakersfield'): 250, ('AZ', 'Phoenix'): 250}
WATER_NAMES = [('Lake Mead', 36.14, -114.45, 100), ('Lake Mohave', 35.45, -114.66, 50)]
AIRPORTS = {'LAS': 25, 'HND': 25, 'VGT': 25, 'LSV': 25, 'BVU': 25}


def nm(lat, lon):
    """Approximate offset from CENTER in nautical miles."""
    return (lon - CENTER[1]) * 60 * math.cos(math.radians(CENTER[0])), (lat - CENTER[0]) * 60

def dist(p): return math.hypot(*nm(*p))

def fetch(folder):
    os.makedirs(folder, exist_ok=True)
    for name, url in SOURCES.items():
        path = os.path.join(folder, name)
        if not os.path.exists(path):
            print('downloading', url)
            with urllib.request.urlopen(url, timeout=200) as r: data = r.read()
            with open(path, 'wb') as f: f.write(data)

def shapes(path):
    """Yield (attributes, parts) from a zipped line or polygon shapefile; points are (lat, lon)."""
    z = zipfile.ZipFile(path)
    read = lambda ext: z.read(next(n for n in z.namelist() if n.endswith(ext)))
    dbf, shp = read('.dbf'), read('.shp')
    count, head, size = struct.unpack('<IHH', dbf[4:12])
    fields, at, off = [], 32, 1
    while dbf[at] != 0x0D:
        width = dbf[at + 16]
        fields.append((dbf[at:at + 11].split(b'\0')[0].decode(), off, width))
        at, off = at + 32, off + width
    pos = 100
    for i in range(count):
        row = dbf[head + i * size:head + (i + 1) * size]
        attrs = {n: row[o:o + w].decode('utf-8', 'replace').strip() for n, o, w in fields}
        length = struct.unpack('>i', shp[pos + 4:pos + 8])[0] * 2
        rec, pos = shp[pos + 8:pos + 8 + length], pos + 8 + length
        if struct.unpack('<i', rec[:4])[0] not in (3, 5): continue
        nparts, npts = struct.unpack('<ii', rec[36:44])
        starts = [*struct.unpack(f'<{nparts}i', rec[44:44 + 4 * nparts]), npts]
        xy = struct.unpack(f'<{2 * npts}d', rec[44 + 4 * nparts:44 + 4 * nparts + 16 * npts])
        pts = list(zip(xy[1::2], xy[::2]))
        yield attrs, [pts[a:b] for a, b in zip(starts, starts[1:])]

def clip(line, radius):
    """Split a line into the runs that lie within radius."""
    run = []
    for p in line:
        if dist(p) <= radius: run.append(p)
        else:
            if len(run) > 1: yield run
            run = []
    if len(run) > 1: yield run

def simplify(line):
    """Douglas-Peucker, coarser farther from the centre."""
    xy = [nm(*p) for p in line]
    tol = 0.03 + 0.001 * min(math.hypot(*p) for p in xy)
    keep, stack = {0, len(line) - 1}, [(0, len(line) - 1)]
    while stack:
        a, b = stack.pop()
        (ax, ay), (bx, by) = xy[a], xy[b]
        dx, dy = bx - ax, by - ay
        L = dx * dx + dy * dy
        worst, at = tol, None
        for i in range(a + 1, b):
            t = max(0, min(1, ((xy[i][0] - ax) * dx + (xy[i][1] - ay) * dy) / L)) if L else 0
            d = math.hypot(xy[i][0] - ax - t * dx, xy[i][1] - ay - t * dy)
            if d > worst: worst, at = d, i
        if at: keep.add(at); stack += [(a, at), (at, b)]
    return [line[i] for i in sorted(keep)]

def flat(line): return [round(v * 1e4) for p in line for v in p]  # 1e-4 degrees is about 11 m


def main(folder, out):
    fetch(folder)
    src = lambda name: os.path.join(folder, name)
    layers = {'interstate': [], 'highway': [], 'road': [], 'state': [], 'water': [], 'runway': []}
    for s in ROADS:
        for a, parts in shapes(src(f'roads_{s}.zip')):
            if a['RTTYP'] == 'I' or a['MTFCC'] == 'S1100' or '215' in a['FULLNAME']: layer, radius = 'interstate', 210
            elif a['RTTYP'] == 'U': layer, radius = 'highway', 150
            elif a['RTTYP'] == 'S': layer, radius = 'road', 100
            else: continue
            layers[layer] += [flat(simplify(r)) for p in parts for r in clip(p, radius)]
    edges = set()
    for a, parts in shapes(src('states.zip')):
        if a['STUSPS'] not in ('NV', 'CA', 'AZ', 'UT'): continue
        for p in parts:
            for r in clip(p, 210):
                # Neighbours share borders: keep each stretch once.
                run = [r[0]]
                for u, v in zip(r, r[1:]):
                    key = frozenset((u, v))
                    if key in edges:
                        if len(run) > 1: layers['state'].append(flat(simplify(run)))
                        run = [v]
                    else: edges.add(key); run.append(v)
                if len(run) > 1: layers['state'].append(flat(simplify(run)))
    for c in WATER:
        for a, parts in shapes(src(f'water_{c}.zip')):
            if int(a['AWATER'] or 0) < 1_000_000: continue
            layers['water'].append([flat(simplify(p)) for p in parts if len(p) > 3])

    labels = []
    with zipfile.ZipFile(src('places.zip')) as z: text = z.read(z.namelist()[0]).decode('utf-8-sig')
    found = {}
    for r in csv.DictReader(io.StringIO(text), delimiter='\t'):
        r = {k.strip(): v.strip() for k, v in r.items() if k}
        name = r['NAME'].rsplit(' ', 1)[0]
        if (r['USPS'], name) in PLACES: found[r['USPS'], name] = (float(r['INTPTLAT']), float(r['INTPTLONG']))
    print('places not found:', sorted(set(PLACES) - set(found)) or 'none')
    labels += [[n, *map(lambda v: round(v, 4), found[k]), PLACES[k], 'place'] for k in PLACES if k in found for n in [k[1]]]
    labels += [[n, la, lo, r, 'water'] for n, la, lo, r in WATER_NAMES]

    near = {}
    with open(src('airports.csv'), encoding='utf-8') as f:
        for r in csv.DictReader(f):
            p = (float(r['latitude_deg']), float(r['longitude_deg']))
            if r['type'] in ('large_airport', 'medium_airport', 'small_airport') and dist(p) < 120: near[r['id']] = r
            if r['iata_code'] in AIRPORTS and r['iso_country'] == 'US':
                labels.append([r['iata_code'], round(p[0], 4), round(p[1], 4), AIRPORTS[r['iata_code']], 'airport'])
    with open(src('runways.csv'), encoding='utf-8') as f:
        for r in csv.DictReader(f):
            ends = [r[k] for k in ('le_latitude_deg', 'le_longitude_deg', 'he_latitude_deg', 'he_longitude_deg')]
            if r['airport_ref'] in near and r['closed'] != '1' and all(ends) and int(r['length_ft'] or 0) >= 3000:
                layers['runway'].append([round(float(v) * 1e4) for v in ends])

    with open(out, 'w') as f: json.dump({'layers': layers, 'labels': labels}, f, separators=(',', ':'))
    print(f'{os.path.getsize(out) / 1024:.0f} KB;', ', '.join(f'{k} {len(v)}' for k, v in layers.items()), f'; labels {len(labels)}')

main(*sys.argv[1:])
