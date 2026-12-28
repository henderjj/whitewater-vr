# Graphics

Low-poly and coloured by vertex, flat-shaded except for the people, with a bright, readable river as the centre of the picture. Everything is made in code when it is needed, so there is nothing to download.

## The world moves, not the canoe

The canoe stays at the origin and the river group moves and turns round it (`src/systems/river-view-system.ts`). Everything aboard stays steady for both players, and hands never lag behind a moving floor. The horizon always stays level. The hull is drawn leaning at most 5 degrees however hard it rolls (`tilt` in `aboard-system.ts`), and the view never leans.

## Water

`src/scene-assets/water.ts`. One opaque sheet in 50 m pieces, a row every 0.7 m, 26 columns across. Each corner carries the current and the foam that `River.sampleAt` gives there, so the picture can't disagree with the physics. The shader slides a small tiling pattern of foam and ripples along with the current, blending two copies half a cycle apart so it never stretches. Deep water is darker, foam is lacy and gathers behind rocks, on wave tops and at the edges of eddies, and tongues stay smooth and dark. The facets are tilted more steeply than the real surface so small waves still catch the light.

**Light on the water stays put as the head turns.** The paler sky colour seen at low angles comes from how far a spot is below the eye in the world, never in the headset's own tilted axes. The first version used the headset's, so a pale band slid over the river whenever the head tilted. The shader does all its sums on `vFromEye`, from the eye to the surface along the river's axes; keep anything new that depends on the view on that. Checked by drawing the same spots from one place with the head level, pitched, rolled and turned: their brightness used to change by up to 50 of 255, and now by about 4.

**No water inside the hull.** A flat lid, written only to the depth buffer, closes the canoe at the gunwales. It is drawn after the canoe's inside and before the water, so the water behind it is skipped. Water aboard is its own sheet that rises with the litres.

## Banks

`src/scene-assets/river-scenery.ts` builds a river's land, rocks, trees, bushes, flags, banners, landing stages and camp from its data in under 200 ms. The three bank kinds are meadow (willows, broadleaf trees, grass), forest (pines) and canyon (layered cliffs with pines on top). It is merged into one mesh per 50 m, so what is behind you or far ahead is not drawn. Trees far from the water have fewer sides. The seed is fixed, so both players see the same trees.

`src/scene-assets/river-props.ts` holds the gate poles (instanced), spray drops (small solid shapes, never camera-facing sprites), the hills and the clouds.

## Canoe and paddlers

`src/scene-assets/canoe.scene-asset.ts`: a 16 ft tandem canoe, 4.9 m by 0.9 m, with ribs, seats, thwart and end decks, red or blue. The paddle has a T-grip 13 cm wide in the blade's colour, so it shows either side of a glove, and dark tape for the lower hand. The bailer is one closed skin with an arched handle, and hangs on a wooden peg inside the left gunwale in front of each paddler. A slate in front of each seat shows the time, gates and bags.

`src/scene-assets/avatar.scene-asset.ts` puts the crewmate together: a whole seated paddler whose body hangs from the seat rather than the head, so it leans instead of coming apart, with arms that bend at the elbow and run into the glove's cuff. An arm keeps its real length: a long reach first brings the shoulder up to 5 cm forward, and only a hand still out of reach (a player leaning right out) stretches it. You see your own hands and legs, not your arms ([hands.md](hands.md)). On the flat page, V shows your own paddler from behind.

The paddler is life-size and has an average adult's proportions:

- **Head** (`paddler-head.ts`): 23 cm from chin to crown with the eyes half way up, 15 cm wide, pupils 63 mm apart. The face is one sheet of points with the brow, sockets, nose, cheekbones, lips and jaw raised on it by formula, and the skin's colour changes softly across it. The eyes are balls behind real lids.
- **Helmet:** a whitewater helmet with a rolled rim, a short peak, dark vents, cut up over the ears, on a Y-shaped chin strap with a buckle. In the crew colour.
- **Life jacket** (`paddler-body.ts`): foam panels front and back in the crew colour, armholes, padded shoulder straps, a zip, two pockets, three side straps with buckles and reflective patches.
- **Wet suit:** long-sleeved and dark, with lighter stretch panels, a collar, rubber knee pads, and neoprene boots.

`sculpt.ts` is the tool for shapes like these: sheets of points joined into one mesh, smooth across gentle bends and sharp at creases. Colours made with `crewShade` are repainted in place when a player picks another crew colour, which takes under a millisecond; building the head again would drop frames.

## Cost

Budget: 100 draw calls and 300,000 triangles. Measured on the test page: 23 to 57 draw calls and 43,000 to 105,000 triangles over all rivers. Two fixed lights, no real-time shadows, no post-processing. CI counts three scenes on every change ([testing.md](testing.md#performance-budget)).

## Headset check

1. Look at the water close beside the canoe, then 30 m ahead. Nothing should shimmer or flicker, and the foam should move with the current. Then nod, tilt and turn your head: the light on the water should stay where it is.
2. Look at the canoe floor while leaning. No river should show through.
3. Turn on the HUD (X) on **Thunder Gorge** at high water. It should hold 90 Hz. If not, note the river, the place and the numbers.
4. In solo, sit in the stern and turn on a river, then swap seats so the crewmate faces you side on. The face should look like a person, and nothing on the helmet or jacket should flicker as you move your head.
5. Watch the crewmate paddle on both sides. The top hand should sit palm down on the T-grip with the knuckles away from the body, and the arms should look the right length all the time.
