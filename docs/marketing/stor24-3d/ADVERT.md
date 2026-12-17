# Moving Home advert

Run from Sitelink/output/stor24-3d with Blender 4.5.18, FFmpeg and Python with Pillow. Keep the original local campaign folder alongside this one. The required assets under ../stor24-self-storage-2026-12-15/assets are hero-tape.mp4, household.mp4, precinct-close.mp4, score-v2.m4a and Satoshi-Variable.ttf. Use mark.png for the overlay logo.

1. With the existing STOR24.blend and frames 0001–0144, skip to step 2. To rebuild from scratch in an empty copy with logo.svg and scene.py, run `blender -b --factory-startup -P scene.py` and `blender -b STOR24.blend -a`.
2. Run `blender -b STOR24.blend -P overhead.py -s 145 -e 234 -a`.
3. Run `python advert.py` to encode STOR24-Moving-Home.mp4. This replaces the previous advert export.

The campaign footage and music are reused locally. Confirm marketing approval, rights and audio playback before publication. The storage model is illustrative.
