# First Friend

A 17-second, square STOR24 Midpoint advert. New Blender geometry, camera animation and original synthesised instrumental. The model is illustrative. No footage or audio from earlier campaigns is required.

## Local rebuild

Use a clean folder. Copy the three Python scripts, logo.png and brand.ttf from Sitelink/output/first-friend. The font is Satoshi from Stor24/public/brand/Satoshi-Variable.ttf. The italic typeface is Windows Georgia Italic. The scripts use Blender 4.5.18 LTS, Python 3.14, Pillow, NumPy and FFmpeg.

1. Run `blender -b --factory-startup --python-exit-code 1 -P friend.py -a` to save the editable scene and render 288 frames.
2. Run `python score.py` for the 48 kHz stereo score.
3. Run `python film.py test` for the contact sheet, then `python film.py` for the 408-frame export. The end card and type are added in this step.
4. Check the final MP4 and caption with marketing before publishing. No distribution is configured.
