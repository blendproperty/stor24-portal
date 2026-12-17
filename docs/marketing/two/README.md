# Room for Two

Standalone 18-second fictional STOR24 Midpoint advert. New spare room, travel cases, rolling shutter, nursery, mobiles and rainbow. In Pairs is an original synthesized composition with plucked strings and two melodic voices. No earlier footage or audio is used. Brand assets and reusable production code carry forward.

## Rebuild

In a fresh folder use Blender 4.5.18, Windows Georgia Italic, Python 3.14 with Pillow and NumPy, and FFmpeg. Use logo.png and copy Stor24/public/brand/Satoshi-Variable.ttf as brand.ttf.

1. Run `blender -b --factory-startup --python-exit-code 1 -P two.py -a` to generate Room for Two.blend and 168 animation frames at 12 fps.
2. Run `python pairs.py` for the original 48 kHz stereo instrumental.
3. Run `python edit.py test` for the preview and `python edit.py` for 24 fps output. Each source frame holds twice. The last four seconds are a separate branded end card.

Illustrative storage model. Review on the destination device and obtain marketing sign-off before posting.
