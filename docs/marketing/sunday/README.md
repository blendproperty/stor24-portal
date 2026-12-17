# Sundays

Original fictional family story for STOR24 Midpoint. The same seven-note phrase returns after the move. No recorded customer testimony or reused campaign footage or music. The unit is illustrative. Confirm suitability of the storage depiction for instruments before publication. No climate control or preservation guarantee is made.

## Rebuild

Use a fresh folder with the Python files, logo.png, and a copy of Stor24/public/brand/Satoshi-Variable.ttf as brand.ttf. Requires Blender 4.5.18 LTS, Windows Georgia Italic, Python 3.14, NumPy, Pillow and FFmpeg.

1. Run `blender -b --factory-startup --python-exit-code 1 -P sunday.py -a` for the editable scene and the 204 frames animated at 12 fps.
2. Run `python music.py` to generate the original stereo score Her Song.wav.
3. Run `python cut.py test` to review the storyboard. Run `python cut.py` for a 21-second 24 fps MP4 with each animation frame held twice, including a four-second branded closing card.

The video and scene remain local. Review creative, suitability and playback on the destination device before releasing.
