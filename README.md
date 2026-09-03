# NHAI RO Territory Map — technical reference

Everything about how the map in `index.html` is built: the data sources, the
boundary algorithm, the figures on the page, and the known data problems.

Artifact: https://claude.ai/code/artifact/138a8a18-0cd3-4d7b-a2c0-86236717d035

---

## 1. Files

| File | Size | What it is |
|---|---|---|
| `index.html` | 313 KB | The complete published page — CSS + markup + data + JS in one file. This is what the artifact serves. |
| `styles.css` | 10 KB | All four `<style>` blocks concatenated, in cascade order. |
| `markup.html` | 21 KB | The page structure with CSS/JS/data stripped out. |
| `map.js` | 9 KB | The whole interactive layer: projection, rendering, colour modes, pan/zoom, tooltip. |
| `data.json` | 825 KB | The payload embedded in the page as `<script id="d" type="application/json">`. |

To rebuild `index.html`: `styles.css` (wrapped in `<style>`) + `markup.html` +
`data.json` (wrapped in `<script id="d" type="application/json">`) + `map.js`
(wrapped in `<script>`), in that order. The data block **must** come before the
script, which reads it by id on load.

### data.json shape

```jsonc
{
  "ro": [                       // 25 GeoJSON Features, one per office
    {
      "type": "Feature",
      "properties": {
        "ro_name": "RO-Delhi",
        "home_state": "Delhi",       // registered state, master_region_zone
        "upc_count": 49,             // projects
        "length_km": 1579.8,
        "piu_count": 9,
        "district_count": 26,        // districts in its territory
        "states": [                  // every state it works in, most projects first
          {"state": "Haryana", "n": 22, "km": 534}, ...
        ],
        "out_states": ["Haryana","Uttar Pradesh","Rajasthan"],
        "out_upc": 38,               // projects outside home_state
        "out_km": 1293,
        "src": {"centreline":0,"bbox":18,"db_coords":12,"district":19},
        "real_geom": 30              // projects placed by real coordinates
      },
      "geometry": {"type": "MultiPolygon", "coordinates": [...]}
    }
  ],
  "pal":  { "light": {"RO-Delhi":"#C851AA", ...},   // 25 colours
            "dark":  {"RO-Delhi":"#9D2F82", ...} },
  "outline": {"type":"MultiPolygon","coordinates":[...]}  // India reference outline
}
```

Coordinates are `[lon, lat]`, rounded to 3 decimals (~110 m), simplified with
Douglas–Peucker at 0.010° tolerance.

---

## 2. Where the data comes from

### 2a. PostgreSQL — `dhms_staging` (AWS RDS, ap-south-1)

The authoritative source for every number on the page.

| Table | Used for |
|---|---|
| `master_upc_project` | The 880 projects: `upc`, `region_id`, `piu_id`, `state_id`, `length_km`, `start_lat/lng`, `end_lat/lng`, `nh_number`, `alternate_upcs` |
| `master_region_zone` | The 25 offices: `region_name`, `state_id` (home state), `is_active` |
| `master_piu` | `piu_name` — district/town names, used to locate projects with no coordinates |
| `master_state` | State names for `state_id` joins |

Query shape:

```sql
SELECT p.upc, p.alternate_upcs, p.start_lat, p.start_lng, p.end_lat, p.end_lng,
       p.length_km, p.nh_number,
       r.id AS rid, r.region_name, rs.state_name AS ro_home,
       ps.state_name AS pstate, u.piu_name
FROM master_upc_project p
JOIN master_region_zone r ON r.id = p.region_id
JOIN master_piu         u ON u.id = p.piu_id
LEFT JOIN master_state ps ON ps.id = p.state_id
LEFT JOIN master_state rs ON rs.id = r.state_id
WHERE r.is_active = true;
```

**`master_ro_district` is NOT used.** That table is the administrative
district→RO assignment seeded in `seeds/09_master_ro_district.ts`. Earlier
versions of this map were built from it; this one is built from where projects
actually are.

### 2b. Bhuvan NH-GCI — NRSC / ISRO

Real surveyed geometry for NHAI corridors. Open, no auth; a `Referer` header is
enough.

- **JSON API** `https://bhuvan.nrsc.gov.in/nhai_gci_service`
  - `getBoundingBox?nationalHighwayNumber=ALL&stateName=…&regionalOfficeName=…&projectImplementationUnitName=…&uniqueProjectCode=…`
    → `[minLon, minLat, maxLon, maxLat]` for one UPC. **One call, ~0.3 s.**
  - Scope: 468 UPCs, of which **401 match this project master**.
  - 401 calls ran in 22 s, zero failures.
- **GeoServer WMS** `https://bhuvan.nrsc.gov.in/vec3wms/nhai_data/wms`
  - WFS is disabled; `GetFeatureInfo` with `info_format=application/json` is the
    only way to get GeoJSON out. Layer `upc_chainage_layer_new` carries per-100 m
    chainage points.
  - `buffer` is a **pixel radius, not a spatial filter** — one call cannot cover
    a corridor. A 14×14 tile sweep converges.
  - **~247 s per UPC** (measured). Full centreline for all 401 ≈ 6 h at 4 workers.
    Only 54 UPCs were harvested this way (from an earlier August run); the rest
    use bounding boxes.

Local mirror: `/home/softsensor/Desktop/LMD/DHMS/nhai_gci_data/`
(`harvest.py` is resumable via `manifest.jsonl`; a `--only <upcs.json>` flag was
added to restrict a run).

### 2c. Vendored boundary geometry

In `dhms_nhai_msrv/assets/boundaries/`:

| File | Source | Licence | Role |
|---|---|---|---|
| `india-districts.gb-adm2.geojson` | geoBoundaries IND ADM2, 735 features | CC-BY 4.0 | The territory building blocks |
| `india-states.ne10m.geojson` | Natural Earth 10m | Public domain | Resolving districts to states |
| `india-outline.official.geojson` | Approved national boundary | — | The dashed reference outline |

---

## 3. How a project gets located

Each of the 880 projects is placed at the best resolution its data supports.
Resolution is chosen in this order, first match wins:

| Rank | Source | Projects | Precision | How |
|---|---|---:|---|---|
| 1 | **Bhuvan centreline** | 54 | ~100 m | Surveyed chainage points, buffered 4 km |
| 2 | **Bhuvan extent** | 349 | 23×27 km median | `getBoundingBox` per UPC, drawn as an inscribed ellipse padded 2 km |
| 3 | **Project master coords** | 137 | corridor endpoints | `start_lat/lng` → `end_lat/lng`, buffered 6 km |
| 4 | **PIU district** | 340 | whole district | Fallback: the district the project's PIU office sits in |
| | **Real geometry (1–3)** | **540** | | |

Bounding boxes are drawn as **ellipses, not rectangles** — a rectangle grid reads
as a data artifact; the information content is identical.

### PIU → district resolution

PIU names are district or town names (`Chitradurga`, `Aligarh`). Matching them to
geoBoundaries district names needs a ~55-entry alias table plus suffix stripping:

- Spelling/renaming: `Sonepat`→`Sonipat`, `Bengaluru`→`Bangalore`, `Mysuru`→`Mysore`,
  `Kalaburagi`→`Gulbarga`, `Purnea`→`Purnia`, `Roorkee`→`Hardwar`
- Town → district: `Chandikhole`→`Cuttack`, `Sohna`→`Gurgaon`, `Dwarka`→`South West`,
  `Kharagpur`→`Paschim Medinipur`, `Gandhidham`→`Kachchh`
- Office serials stripped: `Bhiwani-DL`→`Bhiwani`, `Chennai - 2`→`Chennai`,
  `CMU Mathura`→`Mathura`

**879 of 880 resolve.** The one miss is Delhi PIU *Vasant Vihar*, absent from the
district source; it is counted in every figure but contributes no geometry.

---

## 4. How the RO boundary is built

Four steps. Implemented in `build3.ts` + `roMerge.ts` (kept in the session
scratchpad under `geo/scripts/`).

### Step 1 — Project evidence claims districts

A district that hosts projects goes to the office holding **the most projects in
it**; ties break on kilometres. Projects with real coordinates also claim every
district their geometry physically passes through (containment only — see §6).

Three districts were contested:

| District | Awarded to | Over |
|---|---|---|
| Ambala | RO-Chandigarh (HR) — 5 | RO-Chandigarh (PB) — 1 |
| Bhiwani | RO-Delhi — 8 | RO-Chandigarh (HR) — 7 |
| Chandigarh | RO-Chandigarh (PB) — 11 | RO-Chandigarh (HR) — 5 |

This step assigns ~176 districts and leaves the map as scattered islands.

### Step 2 — Nearest-project fill

A district with **no** projects goes to the office whose **nearest actual project**
is closest, capped at **120 km**. Beyond that nobody claims it and it stays blank.

Distance is measured to real project coordinates (centreline points, bbox
corners and centre, DB endpoints), falling back to a PIU district centroid.

> **This replaced an earlier adjacency rule** that awarded a district to whichever
> office owned most of its *neighbours*. That counted districts rather than
> evidence, so a large office absorbed ground nowhere near its work. Under the
> old rule RO-Delhi took Rohtak, Panipat, Jhajjar, Yamunanagar and Panchkula;
> under the new one those correctly go to RO-Chandigarh (HR), whose projects are
> 4–17 km away.

Result: **461 districts filled, 98 left blank** → **637 of 735 districts assigned**.
The blanks are in states where NHAI has no projects within reach.

Project evidence is then re-asserted, so filling can never override a district
that actually hosts work.

### Step 3 — Dissolve

Each office's districts plus its buffered project geometry are unioned with
`polygon-clipping` into one shape.

### Step 4 — Clip

Offices are processed in **descending project count** and each is cut against
everything already settled, so every point of land has exactly one owner.

**Verified: 0 overlapping area between any two territories.**

### Result

- 25 territories, one shape per office
- 15 are a single polygon; 10 are several (islands and coastline — Gandhinagar's
  25 are Kachchh islands, Bengaluru's 10 the Karnataka coast)
- 637 districts, 266 deg² covered

---

## 5. What the page shows

### Headline figures

| Figure | Value | Meaning |
|---|---|---|
| Regional offices | 25 | Active rows in `master_region_zone` |
| Projects | 880 | Rows in `master_upc_project` — every one counted |
| Network | 48,369 km | `SUM(length_km)` |
| Districts assigned | 637 of 735 | Districts with an owner |
| Overlapping area | 0 km² | Verified, not asserted |
| Cross-border offices | 6 of 25 | Offices with projects outside their home state |

### Cross-state offices — 50 projects, 1,826 km

| RO | Home | Also works in | Outside |
|---|---|---|---|
| **RO-Delhi** | Delhi | Haryana 22, UP 14, Rajasthan 2 | **38 of 49 — 78%** |
| RO-Guwahati | Assam | Meghalaya 4 | 4 |
| RO-Chennai | Tamil Nadu | Puducherry 3 | 3 |
| RO-Dehradun | Uttarakhand | Delhi 2, UP 1 | 3 |
| RO-Gandhinagar | Gujarat | Rajasthan 1 | 1 |
| RO-Hyderabad | Telangana | Andhra Pradesh 1 | 1 |

RO-Delhi is why a state-shaped map fails: only 11 of its 49 projects are in Delhi.

### Per office

| RO | Projects | Districts | Network km | Real geometry |
|---|---:|---:|---:|---:|
| RO-Jaipur | 86 | 32 | 6,242 | 74 |
| RO-Bhopal | 62 | 52 | 4,056 | 38 |
| RO-Vijayawada | 54 | 17 | 2,992 | 21 |
| RO-UP West | 38 | 36 | 2,833 | 25 |
| RO-Gandhinagar | 49 | 36 | 2,773 | 38 |
| RO-UP East | 43 | 32 | 2,632 | 34 |
| RO-Bengaluru | 42 | 28 | 2,580 | 20 |
| RO-Nagpur | 43 | 20 | 2,422 | 19 |
| RO-Patna | 37 | 37 | 2,193 | 23 |
| RO-Bhubaneswar | 38 | 28 | 2,145 | 20 |
| RO-Madurai | 33 | 21 | 1,974 | 23 |
| RO-Mumbai | 45 | 17 | 1,969 | 21 |
| RO-Chandigarh (HR) | 35 | 19 | 1,869 | 26 |
| RO-Chennai | 35 | 23 | 1,750 | 14 |
| RO-Chandigarh (PB) | 37 | 22 | 1,678 | 32 |
| RO-Delhi | 49 | 26 | 1,580 | 30 |
| RO-Hyderabad | 26 | 34 | 1,431 | 21 |
| RO-Kolkata | 21 | 22 | 1,278 | 8 |
| RO-Ranchi | 24 | 23 | 964 | 10 |
| RO-Raipur | 16 | 19 | 827 | 7 |
| RO-Guwahati | 16 | 36 | 760 | 14 |
| RO-Dehradun | 11 | 15 | 454 | 6 |
| RO-Thiruvananthapuram | 14 | 12 | 387 | 6 |
| RO-Shimla | 11 | 10 | 363 | 5 |
| RO-Jammu | 15 | 20 | 219 | 5 |
| **Total** | **880** | **637** | **48,369** | **540** |

---

## 6. Rendering

Pure SVG, no library. `map.js` is ~250 lines.

**Projection** — equirectangular with a cosine-of-mid-latitude correction,
fitted to the data extent inside a 700×720 viewBox:

```js
kx = cos(midLat)
x  = ox + (lon - minLon) * kx * scale
y  = oy + (maxLat - lat) * scale
```

**Colour** — 25 colours, one per office. Assigned by a greedy + local-search pass
that **maximises the minimum ΔE (CIE-Lab) between offices that share a border**.
Achieved **ΔE 54.9**; anything above ~30 reads as clearly different. Adjacency is
detected by outlines running within 0.18° of each other — an intersection test is
useless because territories are clipped never to overlap.

Separate light and dark ramps; the page re-paints on `prefers-color-scheme` change.

**Interaction** — click a territory or rail row to isolate it; click a legend chip
to isolate one office; toggle "Colour by" between Office and Network length;
scroll/drag to zoom (RO labels appear past 1.35×). Keyboard accessible.

---

## 7. Known data problems

These are in the source data, not the map. Worth fixing at source.

**1. `alternate_upcs` contains other projects' UPCs.** Four Bhuvan records were
each claimed by two different DB projects. One placed a Tamil Nadu project
(`N/08049/01001/TN`, Viluppuram PIU) at 17.79 °N 79.29 °E — **650 km away in
Telangana** — which drew RO-Chennai as an island inside RO-Hyderabad.

Mitigation: a geometry is accepted only if its **UPC or its state** agrees with the
master. That rejected 6 borrowed geometries:

| Project | Borrowed from | States |
|---|---|---|
| N/08049/01001/TN | N/06003/02001/TS | Tamil Nadu vs Telangana |
| N/09084/01003/ML | N/02005/10001/UP | Meghalaya vs UP |
| N/09051/01003/AP | N/08021/07001/HP | Andhra vs Himachal |
| N/08086/01002/AS | N/08025/05001/JH | Assam vs Jharkhand |
| N/09086/01002/UP | N/04004/03002/MP | UP vs Madhya Pradesh |
| N/02017/04002/RJ | N/02017/04001/GJ | Rajasthan vs Gujarat |

**Two same-state projects swapping geometry would still pass this check.**

**2. `CMU Mathura` used as a PIU across three states.** Mathura is in UP, yet it
appears on Haryana, Delhi and UP projects. "CMU" is a Corridor Management Unit,
not a district office, so it cannot anchor a location.

**3. `N/02001/01009/HR` — UPC says Haryana, `state_id` says Delhi.** One is wrong.

**4. `N/04018/04007/OR` — Bhuvan centreline is ~900 km from its PIU.** PIU Koraput
is at 82 °E/18 °N in Odisha; the harvested geometry is at 86 °E/25 °N in Bihar.

**5. `resolveParent()` falls back to the nearest centroid.** In
`src/services/boundary/geo.ts`, when a point is outside every candidate it
returns the *closest* one rather than null. This silently placed a Meghalaya
project in UP. **Any caller doing point-in-polygon must check `hit.contained`,
not just `hit`.** Worth auditing other callers.

---

## 8. Limits

- **District granularity.** The smallest unit is a district, so one project
  anywhere in a district claims all of it. An RO whose true jurisdiction cuts
  through a district cannot be drawn exactly.
- **19 districts genuinely host two offices' projects** (Bhiwani, Jind, Rohtak,
  Agra…). One district can have one owner, so the minority office's projects
  there fall inside the majority's territory. 521 of 546 geolocated projects sit
  in their own office's territory; the 25 that do not are this effect.
- **Buffers are for visibility.** 4 km around centrelines, 2 km around extents,
  6 km around DB endpoints. A drawn territory is wider than the carriageway.
- **98 districts are unassigned** — no NHAI project within 120 km.
- **Bhuvan extents are not corridors.** A bounding box is a rectangle around a
  possibly-diagonal road; a 23×27 km median extent overstates a narrow highway.
  Running the full centreline harvest (~6 h) would upgrade 349 projects in place.

---

## 9. Rebuilding

```bash
# 1. Export project + RO data from Postgres      -> projects_geo.json
# 2. Fetch Bhuvan bounding boxes (401 calls, 22s) -> bhuvan_bbox.json
# 3. Build territories (steps 1-4 above)          -> ro_final.geojson
npx ts-node --transpile-only src/tmpgen/build3.ts
# 4. One feature per office + adjacency           -> ro_only.geojson, ro_adj.json
npx ts-node --transpile-only src/tmpgen/roMerge.ts
# 5. Palette optimisation                         -> ro_palette.json
# 6. Simplify, assemble index.html
```

Scripts are in the session scratchpad under `geo/scripts/`. Nothing was committed
to `dhms_nhai_msrv` — the repo is clean.

Verification worth re-running after any change:

- **Overlap:** pairwise intersection area between all 25 territories must be 0.
- **Area conservation:** total area before/after any split or merge, within 0.1%.
- **Placement:** each geolocated project's midpoint should fall inside its own
  office's territory (currently 521/546; the rest are the shared-district effect).
