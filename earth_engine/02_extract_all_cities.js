// Step 2: building the same 77 band stack for all 8 cities and exporting

var YEAR = 2023;

// City centre, UTM zone (metre grid), and hot season
var CITIES = [
  {name: 'nyc',         lon: -73.95,  lat: 40.72, crs: 'EPSG:32618', start: '2023-06-01', end: '2023-09-01'},
  {name: 'phoenix',     lon: -112.07, lat: 33.45, crs: 'EPSG:32612', start: '2023-06-01', end: '2023-09-01'},
  {name: 'houston',     lon: -95.37,  lat: 29.76, crs: 'EPSG:32615', start: '2023-06-01', end: '2023-09-01'},
  {name: 'delhi',       lon: 77.21,   lat: 28.61, crs: 'EPSG:32643', start: '2023-04-01', end: '2023-07-01'},  // before monsoon
  {name: 'cairo',       lon: 31.24,   lat: 30.04, crs: 'EPSG:32636', start: '2023-06-01', end: '2023-09-01'},
  {name: 'los_angeles', lon: -118.24, lat: 34.05, crs: 'EPSG:32611', start: '2023-06-01', end: '2023-09-01'},
  {name: 'riyadh',      lon: 46.72,   lat: 24.71, crs: 'EPSG:32638', start: '2023-06-01', end: '2023-09-01'},
  {name: 'mumbai',      lon: 72.88,   lat: 19.08, crs: 'EPSG:32643', start: '2023-03-01', end: '2023-06-01'}   // before monsoon
];
var SHOW = 'cairo';  // city to draw on map

// Landsat: hide clouds and shadows, convert thermal band to °C
function maskLandsat(img) {
  var qa = img.select('QA_PIXEL');
  var clear = qa.bitwiseAnd(1 << 1).eq(0)       // dilated cloud
      .and(qa.bitwiseAnd(1 << 3).eq(0))         // cloud
      .and(qa.bitwiseAnd(1 << 4).eq(0));        // shadow
  return img.select('ST_B10').multiply(0.00341802).add(149.0).subtract(273.15)
            .rename('lst').updateMask(clear);
}

// Sentinel-2: hide shadow, cloud, cirrus and snow; scale to reflectance 0..1
function maskS2(img) {
  var scl = img.select('SCL');
  var clear = scl.neq(3).and(scl.neq(8)).and(scl.neq(9)).and(scl.neq(10)).and(scl.neq(11));
  return img.select(['B2','B3','B4','B8','B11','B12']).divide(10000).updateMask(clear);
}

function buildStack(c) {
  var region = ee.Geometry.Point([c.lon, c.lat]).buffer(20000).bounds();  // ~40 x 40 km box

  // Target: median clear sky surface temperature over the season
  var landsatAll = ee.ImageCollection('LANDSAT/LC08/C02/T1_L2')
    .merge(ee.ImageCollection('LANDSAT/LC09/C02/T1_L2'))
    .filterBounds(region).filterDate(c.start, c.end)
    .filter(ee.Filter.lt('CLOUD_COVER', 60));
  var landsat = landsatAll.map(maskLandsat);
  var lst = landsat.median();
  var nObs = landsat.count().rename('n_obs');   // clear looks per pixel

  // Inputs: Sentinel-2 bands (6 Prithvi uses) and three indices
  var s2All = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
    .filterBounds(region).filterDate(c.start, c.end)
    .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 30));
  var s2 = s2All.map(maskS2).median()
    .rename(['blue','green','red','nir','swir1','swir2']);
  var ndvi = s2.normalizedDifference(['nir','red']).rename('ndvi');       // vegetation
  var ndbi = s2.normalizedDifference(['swir1','nir']).rename('ndbi');     // built-up
  var mndwi = s2.normalizedDifference(['green','swir1']).rename('mndwi'); // water

  // Inputs: AlphaEarth embeddings, 64 numbers per pixel
  var emb = ee.ImageCollection('GOOGLE/SATELLITE_EMBEDDING/V1/ANNUAL')
    .filterDate(YEAR + '-01-01', (YEAR + 1) + '-01-01')
    .filterBounds(region).mosaic();

  // Context: elevation and land cover
  var elev = ee.Image('USGS/SRTMGL1_003').select('elevation').rename('elev');
  var landcover = ee.ImageCollection('ESA/WorldCover/v200').first()
    .select('Map').rename('landcover');

  // Put everything on one 30 m grid
  var features30 = s2.addBands([ndvi, ndbi, mndwi]).addBands(emb)
    .setDefaultProjection({crs: c.crs, scale: 10})                    // composites lose their grid
    .reduceResolution({reducer: ee.Reducer.mean(), maxPixels: 64})    // average 10 m to 30 m
    .reproject({crs: c.crs, scale: 30});
  var lc30 = landcover
    .reduceResolution({reducer: ee.Reducer.mode(), maxPixels: 64})    // most common class
    .reproject({crs: c.crs, scale: 30});

  var stack = features30.addBands([
      lst.reproject({crs: c.crs, scale: 30}),
      nObs.reproject({crs: c.crs, scale: 30}),
      elev.resample('bilinear').reproject({crs: c.crs, scale: 30}),
      lc30
    ]).toFloat().clip(region);

  // check in the Console
  print(c.name, 'Landsat scenes', landsatAll.size(), 'Sentinel-2 scenes', s2All.size(),
        'LST °C (5th, 50th, 95th)',
        lst.reduceRegion({reducer: ee.Reducer.percentile([5, 50, 95]),
                          geometry: region, scale: 30, maxPixels: 1e9}));

  return {stack: stack, region: region, lst: lst, s2: s2};
}

CITIES.forEach(function(c) {
  var out = buildStack(c);

    // Queue export 
  Export.image.toDrive({
    image: out.stack,
    description: 'uhi_' + c.name + '_' + YEAR + '_30m',
    folder: 'uhi_transfer_data',
    region: out.region, scale: 30, crs: c.crs, maxPixels: 1e10
  });
  
    // Draw only chosen city, clipped to 40 km box
  if (c.name === SHOW) {
    var lstMedian = ee.Number(out.lst.reduceRegion({
      reducer: ee.Reducer.median(), geometry: out.region, scale: 30, maxPixels: 1e9
    }).get('lst'));
    var relLst = out.lst.subtract(lstMedian);   // hotter (+) or cooler (-) than this city's median

    Map.centerObject(out.region, 11);
    Map.addLayer(out.s2.clip(out.region), {bands: ['red','green','blue'], min: 0, max: 0.3},
                 c.name + ' true colour');
    Map.addLayer(out.lst.clip(out.region), {min: 25, max: 55, palette: ['blue','cyan','yellow','orange','red']},
                 c.name + ' LST (°C)', false);
    Map.addLayer(relLst.clip(out.region), {min: -8, max: 8, palette: ['blue','white','red']},
                 c.name + ' relative LST (°C)');
  }
});
