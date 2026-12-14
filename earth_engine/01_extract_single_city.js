// Step 1: one city (New York), summer 2023

// 1. Settings 
var CITY  = 'nyc';
var center = ee.Geometry.Point([-73.95, 40.72]);   // longitude, latitude of city centre
var region = center.buffer(20000).bounds();          // square box 40 km x 40 km
var CRS   = 'EPSG:32618';                            // UTM zone 18N: a map grid in metres for New York
var YEAR  = 2023;
var START = '2023-06-01', END = '2023-09-01';        // summer: June to August

Map.centerObject(region, 10);                        // zoom map to our box
Map.addLayer(region, {color: 'red'}, 'region', false);

// 2. Landsat 8 + 9: land surface temperature (the TARGET)
function maskLandsat(img) {
  var qa = img.select('QA_PIXEL');                   // quality band: bits flag clouds
  var clear = qa.bitwiseAnd(1 << 1).eq(0)            // bit 1 = dilated cloud -> must be 0
      .and(qa.bitwiseAnd(1 << 3).eq(0))              // bit 3 = cloud
      .and(qa.bitwiseAnd(1 << 4).eq(0));             // bit 4 = cloud shadow
  var lstC = img.select('ST_B10')                    // thermal band, stored as integers
      .multiply(0.00341802).add(149.0)               // -> Kelvin (official scale factor)
      .subtract(273.15);                             // -> degrees Celsius
  return lstC.rename('lst').updateMask(clear);       // hide cloudy pixels
}
var landsatAll = ee.ImageCollection('LANDSAT/LC08/C02/T1_L2')
  .merge(ee.ImageCollection('LANDSAT/LC09/C02/T1_L2'))
  .filterBounds(region).filterDate(START, END)
  .filter(ee.Filter.lt('CLOUD_COVER', 60));          // skip very cloudy scenes
print('Landsat scenes used:', landsatAll.size());
var landsat = landsatAll.map(maskLandsat);
var lst  = landsat.median();                         // typical summer temperature per pixel
var nObs = landsat.count().rename('n_obs');          // how many clear looks each pixel had

// 3. Sentinel-2: what the ground looks like (INPUTS)
function maskS2(img) {
  var scl = img.select('SCL');                       // scene classification band
  var clear = scl.neq(3).and(scl.neq(8)).and(scl.neq(9))
                .and(scl.neq(10)).and(scl.neq(11));  // drop shadow, cloud, cirrus, snow
  return img.select(['B2','B3','B4','B8','B11','B12'])
            .divide(10000)                           // stored as integers -> reflectance 0..1
            .updateMask(clear);
}
var s2All = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
  .filterBounds(region).filterDate(START, END)
  .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 30));
print('Sentinel-2 scenes used:', s2All.size());
var s2 = s2All.map(maskS2).median()
  .rename(['blue','green','red','nir','swir1','swir2']);   // 6 bands Prithvi also uses

var ndvi  = s2.normalizedDifference(['nir','red']).rename('ndvi');      // vegetation
var ndbi  = s2.normalizedDifference(['swir1','nir']).rename('ndbi');    // built-up
var mndwi = s2.normalizedDifference(['green','swir1']).rename('mndwi'); // water

// 4. AlphaEarth embeddings (INPUTS for the MLP
var emb = ee.ImageCollection('GOOGLE/SATELLITE_EMBEDDING/V1/ANNUAL')
  .filterDate(YEAR + '-01-01', (YEAR + 1) + '-01-01')
  .filterBounds(region).mosaic();                    // one 64-band image for 2023
print('Embedding bands (expect 64):', emb.bandNames().size());

// 5. Elevation and land cover (context + error analysis)
var elev = ee.Image('USGS/SRTMGL1_003').select('elevation').rename('elev');
var landcover = ee.ImageCollection('ESA/WorldCover/v200').first()
  .select('Map').rename('landcover');                // 10 = trees, 50 = built-up, 80 = water ...

// 6. Put everything on ONE 30 m grid
var features10 = s2.addBands([ndvi, ndbi, mndwi]).addBands(emb);
var features30 = features10
  .setDefaultProjection({crs: CRS, scale: 10})       // restate composites lose their grid
  .reduceResolution({reducer: ee.Reducer.mean(), maxPixels: 64})   // average 10 m -> 30 m
  .reproject({crs: CRS, scale: 30});
var lc30 = landcover
  .reduceResolution({reducer: ee.Reducer.mode(), maxPixels: 64})   // most common class
  .reproject({crs: CRS, scale: 30});
var elev30 = elev.resample('bilinear').reproject({crs: CRS, scale: 30});
var lst30  = lst.reproject({crs: CRS, scale: 30});
var nObs30 = nObs.reproject({crs: CRS, scale: 30});

var stack = features30.addBands([lst30, nObs30, elev30, lc30])
  .toFloat().clip(region);
print('Stack band names:', stack.bandNames());

// 7. Looking at it
Map.addLayer(s2, {bands: ['red','green','blue'], min: 0, max: 0.3}, 'Sentinel-2 true colour');
Map.addLayer(lst, {min: 25, max: 50, palette: ['blue','cyan','yellow','orange','red']}, 'LST (°C)');
Map.addLayer(ndvi, {min: 0, max: 0.8, palette: ['white','green']}, 'NDVI', false);
Map.addLayer(emb, {bands: ['A01','A16','A09'], min: -0.3, max: 0.3}, 'Embeddings (3 of 64)', false);

print('LST °C percentiles (5, 50, 95):', lst.reduceRegion({
  reducer: ee.Reducer.percentile([5, 50, 95]),
  geometry: region, scale: 30, maxPixels: 1e9}));

// 8. Exporting
Export.image.toDrive({
  image: stack,
  description: 'heat_' + CITY + '_' + YEAR,
  folder: 'heat_project',
  region: region, scale: 30, crs: CRS, maxPixels: 1e10
});
