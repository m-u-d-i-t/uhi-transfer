# UHI-Transfer: Do Geospatial Models Transfer Across Cities?

**Mudit Jain (mj3349), Columbia University - COMS W4995 Deep Learning for Computer Vision, Fall 2026.**

Which parts of a city are hottest in summer? 
Landsat measures land surface temperature (LST) only at 100 m
and only on clear days. We ask whether models that see 30 m inputs can predict a city's heat map when
they have never seen that city. Eight cities on four climates (New York, Houston, Phoenix, Los Angeles,
Cairo, Riyadh, Delhi, Mumbai) are compared under a strict leave-one-city-out protocol.

![New York predicted by models that never saw it](results/figures/demo_nyc_unseen.png)
*New York, held out during training. Top: observed Landsat heat map and predictions from a random forest, the U-Net and frozen Prithvi-EO-2.0. Bottom: true colour input and error maps.*

We compare two input types:
- **Spectral (S):** 6 Sentinel-2 bands, NDVI, NDBI, MNDWI, relative elevation (10 channels)
- **Embeddings (E):** 64-d Google DeepMind AlphaEarth annual embeddings plus relative elevation (65 channels)

and five model families, from pixel models to a geospatial foundation model:
ridge regression, random forest, MLP, U-Net (7.8M parameters) and frozen Prithvi-EO-2.0-300M with a
0.92M-parameter decoder.

## Results (mean over the 8 held-out cities)

| Model | MAE °C | hot-10% MAE °C | R² | hot-spot hit rate % |
|---|---|---|---|---|
| U-Net (S) | **2.14** | 3.52 | **0.34** | 29.8 |
| Prithvi-EO-2.0 frozen | 2.16 | **3.33** | 0.25 | 35.0 |
| Random forest (S) | 2.35 | 3.95 | 0.23 | 24.6 |
| MLP (S) | 2.36 | 4.09 | 0.23 | 25.3 |
| U-Net (E) | 2.37 | 3.85 | 0.16 | **46.3** |
| Ridge (S) | 2.39 | 3.82 | 0.19 | 25.9 |
| MLP (E) | 2.58 | 4.21 | −0.12 | 38.8 |
| Ridge (E) | 2.98 | 3.72 | −0.40 | 39.5 |

Hit rate: share of the true hottest 10% of pixels that a model also ranks in its hottest 10% (chance = 10%).
Spatial context (U-Net) beats pixel models; embeddings find hot spots best but carry city-level offsets.
Full per-city tables are in `results/`, figures in `results/figures/`.

## Running it on Kaggle

Everything after data export runs on Kaggle; each notebook below is public with its outputs.

| Step | Notebook | Hardware |
|---|---|---|
| Data | [UHI Transfer prepared data](https://www.kaggle.com/datasets/mudit00/uhi-transfer-prepared-data) (8 cities, 1.8 GB) | |
| Pixel baselines | [04 ridge, random forest, MLP](https://www.kaggle.com/code/mudit00/04-baselines-rf-mlp) | T4 GPU |
| U-Net | [05 U-Net, 3 seeds](https://www.kaggle.com/code/mudit00/05-unet) | T4 GPU |
| Foundation model | [06 frozen Prithvi-EO-2.0](https://www.kaggle.com/code/mudit00/06-foundation-model) | T4 GPU |
| Analysis | [07 tables, statistics, figures](https://www.kaggle.com/code/mudit00/07-analysis-figures) | CPU |
| Demo | [08 train live and predict an unseen city](https://www.kaggle.com/code/mudit00/08-demo) | T4 GPU |

## Repository layout

```
earth_engine/   Google Earth Engine scripts (JavaScript, Code Editor)
  01_extract_single_city.js   one-city prototype of the 77-band stack
  02_extract_all_cities.js    builds and exports the stack for all 8 cities
notebooks/
  03_data_preparation.ipynb   GeoTIFF -> per-city .npz (Colab)
  04_baselines_rf_mlp.ipynb   ridge, random forest, MLP (Kaggle, T4 GPU)
  05_unet.ipynb               U-Net, 3 seeds (Kaggle, T4 GPU)
  06_foundation_model.ipynb   frozen Prithvi-EO-2.0 + decoder, 3 seeds (Kaggle, T4 GPU)
  07_analysis_figures.ipynb   all tables, statistics and figures (CPU)
demo/
  08_demo.ipynb               end-to-end demo: trains the U-Net live and predicts an unseen city (T4 GPU)
results/        CSV results, training curves and figures
```

## Data pipeline

1. **Earth Engine (`02_extract_all_cities.js`)** For each city, a 40 × 40 km box on the local UTM grid
   at 30 m, for the hot season of 2023 (June to August; March to May for Mumbai and April to June for Delhi,
   before the monsoon):
   - Target: Landsat 8/9 Collection 2 Level 2 `ST_B10` converted to °C, clouds and shadows masked with
     `QA_PIXEL`, median of clear scenes, plus the count of clear looks.
   - Inputs: Sentinel-2 SR harmonized median (SCL cloud mask), AlphaEarth annual embedding 2023,
     SRTM elevation, ESA WorldCover (used only to remove water).
   - Exported to Google Drive as one 77-band GeoTIFF per city.
2. **Preparation (`03_data_preparation.ipynb`)** Keeps land pixels with at least 3 clear Landsat looks and
   complete inputs, and computes the target as temperature relative to the city median. Saves `<city>.npz`.
   These files are on Kaggle as the dataset **UHI Transfer prepared data**: https://www.kaggle.com/datasets/mudit00/uhi-transfer-prepared-data
3. **Models (04 to 06)** train on 6 cities, stop early on a 7th and test on the held-out 8th, for every city.
   Each writes a results CSV and a prediction map per city to `/kaggle/working/preds/`.
4. **Analysis (07)** reads those outputs and produces every table and figure in the report.

## How to run

**Earth Engine** On the Code Editor (code.earthengine.google.com), paste `02_extract_all_cities.js`,
press Run, then start the 8 export tasks in the Tasks tab. Files land in Drive under `uhi_transfer_data/`.

**Preparation** Open `03_data_preparation.ipynb` in Google Colab, mount Drive and run all. Upload the
resulting `.npz` files as a Kaggle dataset, or directly use public dataset above.

**Models** On Kaggle, create a notebook from each of 04, 05 and 06, add the dataset as input, choose a
T4 GPU and run all (05 and 06 take a few hours each; Kaggle "Save Version" runs them in the background).
Notebook 06 downloads the Prithvi-EO-2.0-300M weights from Hugging Face, thus internet must be on.

**Analysis** Create a notebook from 07 with the dataset and the outputs of 04, 05 and 06 as inputs.

**Demo** Create a notebook from `demo/08_demo.ipynb` with the dataset and the outputs of 04 and 06 as
inputs, on a T4 GPU. Set `CITY` and run all: it trains the U-Net live on 6 cities (early stopping on a 7th,
same code as notebook 05), predicts the held-out city tile by tile, and compares it with the Landsat heat map,
the random forest and frozen Prithvi, with MAE, R² and hot-spot hit rate. It also saves the trained weights.

Locally, set the environment variable `UHI_INPUT` to a folder holding the `.npz` files and the
prediction maps, then `pip install -r requirements.txt`.

## Acknowledgements and attribution

- **Prithvi-EO-2.0-300M** (IBM and NASA), weights from Hugging Face `ibm-nasa-geospatial/Prithvi-EO-2.0-300M`.
  The encoder is loaded into our own timm-based ViT and kept frozen; only the decoder is ours.
- **AlphaEarth Foundations** satellite embeddings (Google DeepMind), `GOOGLE/SATELLITE_EMBEDDING/V1/ANNUAL`.
  We use the published embeddings; the model itself is not run.
- Landsat 8/9 (USGS), Sentinel-2 (ESA Copernicus), SRTM (NASA/USGS), ESA WorldCover, all through Google Earth Engine.
- Libraries: PyTorch, timm, huggingface_hub, scikit-learn, rasterio, NumPy, pandas, Matplotlib, SciPy.

Full references are in the report.
