"""1-bit global land mask at 1/50 degree from Natural Earth 1:10m land. usage: build_landmask.py ne_10m_land.shp OUT"""
import sys, gzip, numpy as np, shapefile
from shapely.geometry import shape
from rasterio.features import rasterize
from rasterio.transform import from_origin
g = [shape(s.__geo_interface__) for p in sys.argv[1:-1] for s in shapefile.Reader(p).iterShapes()]
m = rasterize(g, (9000, 18000), transform=from_origin(-180, 90, 0.02, 0.02), all_touched=False, dtype='uint8')
open(sys.argv[-1], 'wb').write(gzip.compress(np.packbits(m).tobytes(), 9, mtime=0)); print(m.mean())
