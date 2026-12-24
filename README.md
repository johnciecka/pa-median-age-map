# PA Median Age Map

Interactive statewide census-tract choropleth map of median age across Pennsylvania, powered by **MapLibre GL JS v6.23.1**, **OpenFreeMap (Positron)**, and **U.S. Census Bureau ACS 2020–2024 5-year estimates (Table B01002)**.

No API keys are required anywhere in the published site.

## Folder Layout

```text
pa-median-age-map/
├── docs/                       # Published directly by GitHub Pages
│   ├── .nojekyll               # Tells GitHub Pages to serve static files directly
│   ├── index.html
│   ├── style.css
│   ├── app.js
│   └── data/
│       └── pa_tracts_2024.geojson   <-- Copy from C:\maps\output\
├── .gitignore                  # Keeps census_API_key.txt out of Git
└── README.md
```

> **Important:** Never copy `census_API_key.txt` into this folder or upload it to GitHub.

## 1. Add Your Data File

Copy `C:\maps\output\pa_tracts_2024.geojson` into `docs\data\pa_tracts_2024.geojson`.

You can delete `docs\data\PUT_GEOJSON_HERE.txt` once the GeoJSON is in place (or leave it—it does no harm).

## 2. Test Locally (VS Code Live Server)

1. Open the `pa-median-age-map` folder in VS Code.
2. Right-click `docs\index.html` → **Open with Live Server**.
3. Confirm all Pennsylvania census tracts load with place labels floating cleanly above the colored bins, hover works immediately, and clicking pins/zooms a tract.

## 3. Publish on GitHub Pages (Browser Upload — No Git CLI Needed)

1. Create a new **Public** repository on GitHub named `pa-median-age-map` (GitHub Pages requires a public repo on GitHub Free and is intended for non-commercial sites).
2. Click **Add file → Upload files**, drag the contents of `pa-median-age-map` (`docs`, `README.md`, and `.gitignore`) onto the page, and click **Commit changes**.
   - Check that `docs/data/pa_tracts_2024.geojson` is under **25 MiB** (GitHub's web-upload per-file limit). If a future file is larger, push with Git instead (50 MiB warning / 100 MiB hard limit).
3. Go to **Settings → Pages**.
4. Under **Build and deployment**, set **Source** to **Deploy from a branch**, pick **`main`** and **`/docs`**, and click **Save**.
5. After a minute or two, your live link appears at:
   `https://<your-username>.github.io/pa-median-age-map/`

## 4. Updating to 2021–2025 ACS Data (After Jan. 21, 2027)

1. In `C:\maps\build_pa_age_geojson.R`, change `ACS_YEAR <- 2024L` to `ACS_YEAR <- 2025L` and re-run it.
2. Copy the new `pa_tracts_2025.geojson` into `docs/data/`.
3. Update `DATA_URL` and `ACS_LABEL` at the top of `docs/app.js` (and the subtitle text in `docs/index.html`).
4. Upload/commit the updated files to GitHub.

## Notes & Attribution

- Map data: **U.S. Census Bureau**, American Community Survey 5-Year Estimates (`B01002` Median Age by Sex, `B01003` Total Population).
- Basemap: **OpenFreeMap** (`positron`), **© OpenMapTiles**, **© OpenStreetMap** contributors (rendered via **MapLibre GL JS**, WebGL2).
- Published site limits on GitHub Pages: 1 GB max site size, 100 GB/month soft bandwidth cap, 10 builds/hour soft cap.
