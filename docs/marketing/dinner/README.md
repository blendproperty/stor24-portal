# Dinner for Two

16-second square edit for STOR24 Midpoint business storage. Original Blender dining room, parcel animation, illustrative storage shelves and dinner scene. Original 120 BPM stereo instrumental, After Hours. Only the brand artwork, type assets and reusable production helpers carry forward from First Friend.

## Rebuild in a fresh folder

Use Blender 4.5.18, Python with NumPy and Pillow, FFmpeg, Windows Georgia Italic and the STOR24 Satoshi font. Copy Stor24/public/brand/Satoshi-Variable.ttf to brand.ttf alongside logo.png and the three Python files.

1. Run `blender -b --factory-startup --python-exit-code 1 -P dinner.py` to generate Dinner for Two.blend.
2. Run `blender -b "Dinner for Two.blend" -a` to render 288 source frames.
3. Run `python groove.py` to compose After Hours.wav.
4. Run `python edit.py test` for a proof sheet and `python edit.py` to export the 384-frame MP4 with copy and closing card.

The shelving is illustrative. Check creative and playback on the destination device before publishing.
