# Shapes and solids

Which maker to reach for inside `build(k)`. Every code line on this page is run by the project's test suite, so
what it shows is what the engine does.

Conventions: z is up, the ground is z = 0, the front of the scene is -y, the right is +x. Angles are in degrees.
Sizes are in scene units; a figure a few units across frames well. A maker returns one of three things:

- a **shape**: a flat outline with optional holes (`k.rect`, `k.circle`, ...). Not drawn by itself. Feed it to a solid, `k.face` or `k.outline`.
- a **path**: a plain list of `[x, y, z]` points (`k.arc`, `k.helix`, ...). Feed it to `k.tube`, `k.sweep` or `k.stroke`.
- a **part**: a solid, drawn with faces and lines (`k.box`, `k.lathe`, ...). Place it with `.at(x, y, z)`, `.on(other)`, `.sit()`, `.rot(...)`.

Bad arguments throw `rasm: ...` with what to pass instead. Read the message; it names the argument.

## 2D shapes

All are centred on the origin. The outline runs counter-clockwise whatever order you give the points in.

| Maker | What it is | Defaults and notes |
| --- | --- | --- |
| `k.rect(w, h)` | rectangle | |
| `k.rrect(w, h, r, seg)` | rounded rectangle | `r` one radius or `[bottom-left, bottom-right, top-right, top-left]`, clamped to half the short side; `seg` 8 steps per corner |
| `k.circle(r, seg)` | circle | `seg` 48 sides; a vertex lies on +x |
| `k.ellipse(rx, ry, seg)` | ellipse | `seg` 48 |
| `k.ngon(n, r, rot)` | regular polygon inscribed in radius `r` | `rot` 0 puts a corner on +x |
| `k.star(n, r1, r2, rot)` | star, tips at `r1`, notches at `r2` | `rot` 90 puts a tip on +y |
| `k.pill(w, h, seg)` | stadium (fully round ends) | `seg` 12 |
| `k.ring(r1, r2, seg)` | circle with a round hole | radii in either order |
| `k.sector(r, a0, a1, r0, seg)` | pie slice from angle `a0` to `a1`; with `r0` an arc-shaped band | corner at the origin (not centred); 360 or more gives a disc or ring |
| `k.gear(teeth, r, depth)` | gear outline | `depth` 0.18 r |
| `k.poly(points, { round, seg })` | any polygon from `[[x, y], ...]` | not re-centred; `round` one radius or one per point; `seg` 6 steps per quarter turn |
| `k.spline(points, { seg })` | smooth closed curve through the points | not re-centred; `seg` 8 pieces between points |
| `k.path(d, { size, curveSeg, flipY, center })` | the largest outline of SVG path data, with its holes | flipped upright and centred; `size` sets the longer side; `curveSeg` 14 |
| `k.paths(d, opts)` | every separate outline of SVG path data, as a list of shapes | centred and sized together, largest first |
| `k.shape(outer, holes)` | outline and holes from raw point lists | not re-centred |

```js
k.prism(k.rrect(3, 2, [0.6, 0.6, 0.1, 0.1]), 0.4);
k.prism(k.sector(1.5, 20, 160, 0.9), 0.3);
k.prism(k.poly([[0, 0], [3, 0], [3, 1], [1, 1], [1, 2], [0, 2]], { round: [0, 0, 0.3, 0.3, 0.3, 0] }), 0.5);
k.prism(k.spline([[1.6, 0], [0.6, 0.9], [-0.6, 0.7], [-1.5, 0], [-0.5, -0.8], [0.7, -0.9]]), 0.3);
k.prism(k.path('M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20z M8 8h8v8h-8z', { size: 2 }), 0.2);
for (const s of k.paths('M0 4H2V12H0Z M0 0H2V2H0Z', { size: 2 })) k.prism(s, 0.2);
```

A shape never changes; each method returns a new one:

| Method | Does |
| --- | --- |
| `.hole(shape, x, y)` | cuts `shape` out, with its origin at (x, y). For a hole that lies wholly inside |
| `.cut(shape, x, y)` | cuts `shape` out wherever it lies: inside it is a hole, across the edge a notch or a bite, and where it reaches a hole the hole grows. The cutter is a shape without holes |
| `.join(shape, x, y)` | adds `shape`: one outline round both (a circle on a bar is a keyhole, two bars an L). They must overlap or share an edge |
| `.clip(shape, x, y)` | keeps only what lies inside `shape` (a circle clipped by a rectangle is a D) |
| `.translate(x, y)` `.rotate(deg)` `.scale(sx, sy)` `.mirror()` `.center()` | moves it; `rotate` is counter-clockwise; `mirror` flips left to right |
| `.round(r, seg)` | fillets every corner, of holes too |
| `.offset(d)` | grows (`d > 0`) or shrinks the outline; holes go the other way. Refused where a neck, wall or gap is narrower than `2 * d` |
| `.bounds()` `.area` `.perimeter` `.outer` `.holes` | measurements and the raw point lists |

```js
const plate = k.rect(4, 2).hole(k.circle(0.4), -1, 0).hole(k.rect(1, 0.5).rotate(30), 1, 0);
k.prism(plate, 0.2);
k.prism(k.star(5, 1, 0.5).round(0.12), 0.3);
k.prism(k.ngon(6, 1).offset(0.2).hole(k.ngon(6, 1)), 0.4);
k.prism(k.rect(4, 2).cut(k.rect(1, 1), 0, 0.5).cut(k.circle(0.8), 2, -1), 0.3);    // a notch in the top edge, a bite out of a corner
k.prism(k.circle(1).join(k.rect(0.8, 2), 0, -1.4), 0.2);                           // a keyhole
k.prism(k.rect(3, 1).join(k.rect(1, 3), -1, 1), 0.5);                              // an L from two bars
k.prism(k.ring(2, 1.2).clip(k.rect(4, 2), 0, 1), 0.3);                             // half a ring: an arch
```

## Solids

Unless noted, a solid stands on z = 0 centred in x and y, so `.at(x, y, 0)` puts it on the ground at (x, y) and
`.on(other)` stands it on another part.

| Maker | What it is | Options (defaults) and how it sits |
| --- | --- | --- |
| `k.box(w, d, h, o)` | box: w along x, d along y, h up | `r` plan corner radius; `round` top fillet; `roundBottom`; `taper`; `seg` fillet steps (4) |
| `k.rbox(w, d, h, r, o)` | box with every edge and corner rounded | `seg` 6 steps per quarter; `rims` `'all'`, `'top'` or `false`: outlines of the flat faces |
| `k.prism(shape, h, o)` | a shape extruded upward | `round`, `roundBottom`, `taper` (inward at the top; negative flares), `seg` 4 (1 = flat bevel), `rim` (`false` drops the line where a `round` top meets the flat face), `axis` |
| `k.cylinder(r, h, o)` | cylinder | `seg` 48 sides; `round`, `roundBottom`, `taper`; `roundSeg` fillet steps; `axis` |
| `k.cone(r, h, o)` | cone; cut cone with `r2` | `r2` 0; `seg` 48; `axis` |
| `k.pyramid(sides, r, h, o)` | pyramid with flat faces | a corner of the base lies on +x; `r2`; `axis` |
| `k.sphere(r, o)` | ball resting on the ground (centre at z = r) | `seg` 48 |
| `k.dome(r, o)` | half ball, flat side down | `seg` 48; `axis` |
| `k.capsule(r, h, o)` | cylinder with round ends, h overall | `seg` 40; `axis` |
| `k.torus(R, r, o)` | ring lying flat: R to the middle of the tube, r the tube | `seg` 64, `tube` 20; `axis` |
| `k.wedge(w, d, h)` | ramp rising toward the back (+y) | |
| `k.lathe(profile, o)` | `[[radius, z], ...]` revolved about the vertical axis | `seg` 48; `cap` true; `closed` (ring section); `angle` 360; `axis`. z values are kept: not moved to the ground |
| `k.loft(sections, o)` | a skin through `[{ shape, z, scale, rotate, at }, ...]` | `smooth` false; `steps`; `cap` true; `axis`. z values are kept |
| `k.tube(points, r, o)` | round tube along a path | absolute coordinates; `seg` 16 sides; `smooth` true; `closed`; `scale`; `twist`; `cap` true (flat), false (open) or `'round'` |
| `k.sweep(shape, points, o)` | any cross-section along a path | as `tube`, plus `up`. The shape's y axis is up |
| `k.surface(fn, nu, nv, o)` | `fn(u, v) => [x, y, z]` for u, v in 0..1 | absolute coordinates; 24 x 24 steps; `closedU`, `closedV`, `thickness`, `base`, `flip` |
| `k.polyhedron(vertices, faces, o)` | corner points and faces as lists of corner numbers | absolute coordinates; faces may be listed either way round; `crease` 8 |
| `k.hull(points, o)` | the convex solid round a set of points | absolute coordinates; points inside it are ignored; needs 4 or more points not in one plane; `crease` 8 |
| `k.mesh(geometry, o)` | a `THREE.BufferGeometry` or `{ positions, indices }` | `crease` 32 degrees |

`axis: 'x'` or `axis: 'y'` lays a solid on its side, centred on its origin: its top then faces right (+x) or the
front (-y). Use `.sit()` afterwards to rest it on the ground. Every solid also takes `crease` (degrees, default 32;
8 for `k.polyhedron` and `k.hull`, so every facet shows): edges sharper than this are drawn as lines, gentler ones
only where they form the silhouette. The round makers (`k.sphere`, `k.dome`, `k.capsule`, `k.torus`, `k.lathe`,
`k.tube`) stay round at any `seg`: below 12 sides their default crease is raised just above the facet angle, so a
thin 8-sided tube is drawn as a tube. `k.cylinder` and `k.cone` do the same from 9 sides up; with 3 to 8 sides
the count names a shape (`k.cylinder(1, 0.5, { seg: 6 })` is a hexagonal bolt head) and every edge is drawn.
Pass `crease` to decide for yourself.
Options are checked: a misspelt name, or a number where the options object goes (`k.sphere(1, 8)`), throws and
lists the options the maker takes.

```js
k.box(3, 2, 0.6, { r: 0.3, round: 0.08 });
k.rbox(2, 1.4, 1, 0.3);
k.prism(k.rrect(4, 3, 0.5), 1.2, { axis: 'y', round: 0.1 });
k.cylinder(0.5, 2, { axis: 'x' }).sit();
k.cone(1, 2, { r2: 0.4 });
k.pyramid(4, 1, 1.5);
k.sphere(1);
k.dome(1);
k.capsule(0.4, 2);
k.torus(1, 0.25, { axis: 'y' }).sit();
k.wedge(2, 3, 1);
k.lathe([[0.6, 0], [1, 0.8], [0.5, 2], [0.7, 2.4]]);
k.loft([{ shape: k.rect(2, 2), z: 0 }, { shape: k.circle(0.8), z: 2 }]);
k.tube([[0, 0, 0.2], [2, 0, 0.2], [2, 2, 1.5]], 0.15);
k.sweep(k.rrect(0.5, 0.15, 0.05), [[-2, 0, 0.1], [0, 1, 0.1], [2, 0, 0.1]]);
k.surface((u, v) => [u * 4 - 2, v * 4 - 2, 0.6 + 0.3 * Math.sin(u * 6) * Math.cos(v * 5)], 32, 32, { base: 0 });
k.polyhedron([[1, 1, 0], [-1, 1, 0], [-1, -1, 0], [1, -1, 0], [0, 0, 1.6]], [[0, 1, 2, 3], [0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4]]);
k.hull([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0.5, 0.5, 1.2], [-0.5, -0.5, 1.2], [0, 0, 1.8]]);
```

### Details worth knowing

**`k.lathe`** The profile is drawn in a half plane: radius to the right, z up. List the points in order along the
outline, either way round. Ends that are off the axis are capped flat. Go up the outside and back down the inside
for a thick-walled vessel. `closed: true` is for a section that never touches the axis (a ring): list the loop
once, without repeating the first point at the end (a profile that ends where it starts without `closed` is refused).
`angle` less than 360 gives a slice, starting on +x and turning counter-clockwise, with flat cut faces.

```js
k.lathe([[0, 0], [1, 0], [1.3, 1.4], [1.2, 1.4], [0.9, 0.12], [0, 0.12]]);
k.lathe(k.rrect(0.5, 0.3, 0.1).translate(1.5, 0.15).outer, { closed: true });
k.lathe([[0.3, 0], [1, 0], [1, 0.6], [0.3, 0.6]], { angle: 270 });
```

**`k.loft`** Sections are joined in order of z. Each outline is walked from the point straight to the right of its
centre, and points the same fraction of the way round are joined, so corners stay sharp and a section given
`rotate` carries its corners round with it. `scale: 0` ends in a point. `smooth: true` curves the walls through the
sections without swinging past them (two equal sections in a row keep a straight wall between them); without it the
walls between two sections are straight.

```js
k.loft([{ shape: k.rect(1.4, 1.4), z: 0 }, { shape: k.rect(1.4, 1.4), z: 2, rotate: 45 }]);
k.loft([{ shape: k.circle(0.7), z: 0 }, { shape: k.circle(0.7), z: 1.2 }, { shape: k.circle(0.25), z: 1.8 }, { shape: k.circle(0.25), z: 2.4 }], { smooth: true });
k.loft([{ shape: k.ellipse(0.3, 0.6), z: 0, scale: 0 }, { shape: k.ellipse(0.5, 0.9), z: 1.5 }, { shape: k.ellipse(0.4, 0.8), z: 4 }, { shape: k.ellipse(0.2, 0.5), z: 5 }], { smooth: true, axis: 'y' }).sit();
```

**`k.tube` and `k.sweep`** By default the path is a smooth curve through the points: samples are added where it
bends, until no step turns more than a 48-sided circle does (`steps`, default 10, is the most pieces between two
of your points). `smooth: false` keeps straight runs with mitred corners. `scale` and `twist` vary the section
along the path: a number, `[start, end]`, or a function of the fraction of the path's LENGTH covered so far
(0 at the first point, 1 at the last); a scale of 0 ends in a point.
In `k.sweep` the shape is the cross-section seen from the end of the path looking back, with its y axis up, so a
wide flat shape lies flat along a level path. "Up" is +z at the start of the path (+y when the path starts
straight up or down) and is carried along the bends without twisting; `up: [x, y, z]` chooses another direction. A `closed` sweep with a `twist` must turn by an angle its section
repeats at (any whole turn; 180 for a centred rectangle, which makes a Moebius band; 90 for a square), or it is refused.

```js
k.tube([[0, 0, 0], [0.2, 0, 0.9], [-0.2, 0.3, 1.7], [0.5, 0.2, 2.3]], 0.4, { scale: [1, 0] });
k.sweep(k.rect(0.7, 0.7), [[0, 0, 0], [0, 0, 2.2]], { twist: 180 });
k.sweep(k.ring(0.3, 0.22), k.polyline([[0, 0, 0.3], [2, 0, 0.3], [2, 2, 0.3]], { round: 0.6 }), { smooth: false });
```

**`k.surface`** The front of the surface is the side `du x dv` points to; `flip: true` swaps it. Left open it is a
sheet: its border is drawn and `verify` notes "open edges", which is right for a sail or a leaf. `thickness` grows
a solid shell behind the front. `base` fills in a solid block down to that z (the surface must be a height field:
one border, no overhangs). A function that closes on itself (a ball, a ring) is welded shut and turned to face
outward, with or without `closedU` / `closedV`.

```js
k.surface((u, v) => [u * 2 - 1, 0.4 * Math.sin(u * Math.PI) * (0.4 + v), v * 2], 20, 12); // open
k.surface((u, v) => [u * 3, v * 2, 0.4 * Math.sin(u * 4)], 24, 8, { thickness: 0.06 });
k.surface((u, v) => { const r = 0.25 + v; return [r * Math.cos(u * 6.2832), r * Math.sin(u * 6.2832), 0.1 + 0.8 * v * v]; }, 40, 10, { closedU: true, thickness: 0.07, flip: true });
```

## 3D paths

Lists of `[x, y, z]`. A point written `[x, y]` lies on the ground.

| Maker | What it is | Options (defaults) |
| --- | --- | --- |
| `k.arc(r, a0, a1, o)` | part of a circle; `r` may be `[rx, ry]` | `plane` `'xy'` flat, `'xz'` upright facing front, `'yz'` upright facing right; `at` centre; `seg` 48 per full turn |
| `k.helix(r, pitch, turns, o)` | coil around the vertical axis, rising `pitch` per turn | `r2` end radius (pitch 0 and `r2` make a flat spiral); `seg` 48 per turn; `start` angle; `at`; negative `turns` wind clockwise |
| `k.bezier(controls, o)` | one Bezier curve; 3 control points make a parabola, 4 a cubic | `seg` 24 |
| `k.polyline(points, { round, seg, closed })` | straight runs joined by arcs of radius `round` | `seg` 6 per quarter turn |
| `k.hang(a, b, sag, o)` | cable hanging between two points, dipping `sag` at the middle | `seg` 24 |
| `k.loop(shape, { plane, at, hole })` | the outline of a 2D shape as a closed loop in space | for `k.tube(..., { closed: true })` |
| `k.smooth(points, { closed, steps })` | the smooth curve `k.tube` would use, as points | for `k.stroke` and `k.lathe`; `steps` 10: the most pieces between two of your points |

```js
k.tube(k.helix(0.6, 0.35, 5), 0.08);
k.tube(k.arc(0.9, 0, 270, { plane: 'xz', at: [0, 0, 1] }), 0.1);
k.tube(k.polyline([[0, 0, 0], [0, 0, 1.6], [1.4, 0, 1.6], [1.4, 1.2, 1.6]], { round: 0.35 }), 0.14, { smooth: false });
k.tube(k.hang([-2, 0, 2], [2, 0, 2], 0.8), 0.04);
k.tube(k.loop(k.rrect(2, 1.4, 0.3)), 0.09, { closed: true, smooth: false }).sit();
k.stroke(k.bezier([[0, 0, 0], [1, 0, 2], [3, 0, 2], [4, 0, 0]]));
k.stroke(k.smooth([[0, 0, 0], [1, 1, 0], [2, 0, 0], [3, 1, 0]]));
```

## Marks and lines

Flat things drawn on or beside the solids. They are centred on the shape's own origin; place them with `.at()`.

| Maker | Makes | Options |
| --- | --- | --- |
| `k.face(shape, o)` | a filled patch: a very thin slab of the shape (a screen, a label area). Hides what is behind it | `plane`: `'xy'` lying flat (default), `'xz'` upright facing the front, `'yz'` upright facing right; `crease`, `tone`, `dash` |
| `k.outline(shape, o)` | the outline of a shape, and of its holes, as lines | `plane`, `tone`, `dash` |
| `k.stroke(points, o)` | one line through 3D points | `closed`, `tone`, `dash` |
| `k.strokes(list, o)` | several lines as one part: `[[p, p, ...], ...]` or `[{ points, closed }, ...]` | `tone`, `dash` |

Lines hide nothing and cannot be the hero (the pointer hits faces). `tone` is `contour`, `crease`, `detail`
(the default for lines), `guide`, `accent` or `ink`; `dash` is `[dash, gap]` in CSS px. Any other option throws.

```js
k.face(k.rrect(1.2, 0.8, 0.1), { plane: 'xz' }).at(0, -1.002, 0.5);
k.outline(k.pill(1, 0.2), { plane: 'xy', tone: 'guide' }).at(0, 0, 0.602);
k.stroke([[0, 0, 0], [0, 0, 1], [0.5, 0, 1.5]], { dash: [5, 4] });
k.strokes([[[0, 0, 0], [1, 0, 0]], { points: [[0, 0.2, 0], [1, 0.2, 0], [1, 0.6, 0]], closed: true }]);
```

## Raw geometry

`k.geo.<name>` gives the triangles of a solid without making a part: `{ positions, indices, rims }`. The names are
`extrude` (what `k.prism` uses), `lathe`, `sphere`, `dome`, `cone`, `torus`, `capsule`, `wedge`, `rbox`, `loft`,
`tube`, `sweep`, `surface`, `polyhedron` and `hull`, with the same arguments as on the kit, except that they stand
upright: `axis`, `crease` and the kit's other drawing options are refused (lay one down with `mapGeo`). Reshape them with
`k.geo.mapGeo(geo, (x, y, z) => [x, y, z])`, join them with `k.geo.mergeGeos([a, b])`, and hand the result to
`k.mesh` to draw it. Joining does not cut one solid out of another: there are no boolean operations on solids. (Flat shapes have them:
`.join`, `.cut` and `.clip` above, so a plate with a notch or a keyhole is one extruded shape.)

```js
const body = k.geo.capsule(0.5, 2);
const bent = k.geo.mapGeo(body, (x, y, z) => [x + 0.15 * z * z, y, z]);
k.mesh(k.geo.mergeGeos([bent, k.geo.mapGeo(k.geo.sphere(0.3), (x, y, z) => [x + 1.2, y, z])]));
```

## How do I make ...

| I want | Use |
| --- | --- |
| a hole through a plate | `k.prism(k.rect(4, 2).hole(k.circle(0.5), 1, 0), 0.3)` |
| a notch, a slot open at the edge, a bitten corner | `k.prism(k.rect(4, 2).cut(k.rect(0.6, 1.2), 0, 0.6), 0.3)` |
| an outline made of two (a keyhole, an L, a T, a tab on a disc) | `k.prism(k.circle(1).join(k.rect(0.8, 2), 0, -1.4), 0.3)` |
| half a disc, an arch, a segment | `k.prism(k.circle(1).clip(k.rect(2, 1), 0, 0.5), 0.3)` |
| a rounded top edge | `k.box(3, 2, 1, { round: 0.15 })` |
| a flat bevel (chamfer) | `k.box(3, 2, 1, { round: 0.15, seg: 1 })` |
| every edge rounded (a die, a phone, a pebble) | `k.rbox(1.2, 1.2, 1.2, 0.2)` |
| a hollow pipe | `k.prism(k.ring(1, 0.8), 3)` |
| a bent pipe | `k.tube(k.polyline([[0, 0, 0], [0, 0, 2], [2, 0, 2]], { round: 0.5 }), 0.2, { smooth: false })` |
| a bent hollow pipe | `k.sweep(k.ring(0.3, 0.22), k.polyline([[0, 0, 0], [0, 0, 2], [2, 0, 2]], { round: 0.6 }), { smooth: false })` |
| a cup, bowl or vase with a wall | `k.lathe([[0, 0], [1, 0], [1.2, 1.5], [1.1, 1.5], [0.9, 0.1], [0, 0.1]])` |
| a smooth vase or teapot body from a few points | `k.lathe(k.smooth([[0, 0], [0.8, 0], [1.2, 0.6], [0.9, 1.6], [0.5, 2], [0.6, 2.3], [0, 2.3]]))` |
| a handle | `k.tube(k.arc(0.5, -90, 90, { plane: 'xz', at: [1.1, 0, 0.8] }), 0.08)` |
| a spring | `k.tube(k.helix(0.5, 0.3, 6), 0.06)` |
| a flat spiral | `k.tube(k.helix(0.1, 0, 4, { r2: 1.2 }), 0.04).sit()` |
| a sausage, or an arm with round ends | `k.tube(k.polyline([[0, 0, 0.3], [0, 0, 1.5], [1, 0, 1.5]], { round: 0.3 }), 0.2, { cap: 'round', smooth: false })` |
| a hanging cable | `k.tube(k.hang([-3, 0, 3], [3, 0, 3], 1), 0.05)` |
| a frame, belt or chain round an outline | `k.tube(k.loop(k.pill(3, 1), { plane: 'xz' }), 0.06, { closed: true, smooth: false }).sit()` |
| a wheel standing up | `k.torus(1, 0.2, { axis: 'y' }).sit()` |
| an axle or log lying down | `k.cylinder(0.2, 3, { axis: 'x' }).sit()` |
| an arch | `k.prism(k.sector(1.5, 0, 180, 1.1), 0.6, { axis: 'y' }).sit()` |
| a slice of cake or pie | `k.lathe([[1.5, 0], [1.5, 0.8]], { angle: 50 })` |
| a house roof | `k.prism(k.poly([[-1.5, 0], [1.5, 0], [0, 1.2]]), 3, { axis: 'y' })` |
| a tapered horn, branch or tail | `k.tube([[0, 0, 0], [0.3, 0, 1], [0, 0.4, 2]], 0.3, { scale: [1, 0.2] })` |
| a twisted bar or drill bit | `k.sweep(k.star(2, 0.3, 0.12).round(0.03), [[0, 0, 0], [0, 0, 3]], { twist: 540 })` |
| a bottle with a square body | `k.loft([{ shape: k.rrect(1.4, 1.4, 0.2), z: 0 }, { shape: k.rrect(1.4, 1.4, 0.2), z: 2 }, { shape: k.circle(0.3), z: 2.8 }, { shape: k.circle(0.3), z: 3.4 }])` |
| a boat hull or fuselage | `k.loft([{ shape: k.ellipse(0.5, 0.3), z: 0, scale: 0 }, { shape: k.ellipse(0.9, 0.5), z: 2 }, { shape: k.ellipse(0.6, 0.4), z: 5 }], { smooth: true, axis: 'y' }).sit()` |
| an organic blob | `k.surface((u, v) => { const a = u * 6.2832, b = v * 3.1416, s = 1 + 0.2 * Math.sin(3 * a) * Math.sin(b) ** 2; return [s * Math.sin(b) * Math.cos(a), s * Math.sin(b) * Math.sin(a), 1 - s * Math.cos(b)]; }, 48, 24)` |
| a bulged or bent copy of a solid | `k.mesh(k.geo.mapGeo(k.geo.sphere(1), (x, y, z) => [x * (1 + 0.3 * z), y, z * 1.4]))` |
| a pebble or guitar-body outline | `k.prism(k.spline([[2, 0], [1, 1.2], [-0.4, 0.8], [-1.6, 1.1], [-2.2, 0], [-1.4, -1.1], [-0.4, -0.8], [1, -1.2]]), 0.4, { round: 0.1 })` |
| terrain or a mound | `k.surface((u, v) => [u * 6 - 3, v * 6 - 3, 0.6 + 0.3 * Math.sin(u * 5) * Math.sin(v * 4)], 32, 32, { base: 0 })` |
| a sail, leaf or flag (a thin sheet) | `k.surface((u, v) => [u * 2, 0.3 * Math.sin(u * 3.14), v * 3], 16, 8, { thickness: 0.03 })` |
| a gem, crystal or rock (give the corners) | `k.hull([...k.arc(1, 0, 315, { seg: 8, at: [0, 0, 1] }), ...k.arc(0.6, 0, 315, { seg: 8, at: [0, 0, 1.3] }), [0, 0, 0]])` |
| a solid whose faces I list myself | `k.polyhedron([[1, 0, 1], [0, 1, 1], [-1, 0, 1], [0, -1, 1], [0, 0, 1.5], [0, 0, 0]], [[0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4], [0, 1, 5], [1, 2, 5], [2, 3, 5], [3, 0, 5]])` |
| a faceted (low-poly) look | `k.sphere(1, { seg: 12, crease: 1 })` |
| a logo or icon from SVG path data | `k.prism(k.path('M2 2h20v20h-20z M7 7v10h10v-10z', { size: 3 }), 0.2)` |
| a mirrored copy of a solid | `k.mesh(k.geo.mapGeo(k.geo.wedge(2, 1, 1), (x, y, z) => [-x, y, z]))` |
| two solids as one part | `k.mesh(k.geo.mergeGeos([k.geo.sphere(0.5), k.geo.mapGeo(k.geo.sphere(0.5), (x, y, z) => [x + 0.8, y, z])]))` |
| a mark on a flat face (a label, a slot, a screen) | `k.outline(k.pill(1, 0.2), { plane: 'xz' }).at(0, -1.002, 0.5)` |
| a filled patch on a flat face | `k.face(k.rrect(1.2, 0.8, 0.1), { plane: 'xz' }).at(0, -1.002, 0.5)` |
| a band round a cylinder or ball | `k.outline(k.circle(1), { plane: 'xy' }).at(0, 0, 0.7)` |
| lines over a curved surface | `k.strokes([0.25, 0.5, 0.75].map((v) => Array.from({ length: 33 }, (_, i) => [i / 8 - 2, v * 4 - 2, 0.6 + 0.3 * Math.sin((i / 32) * 6) * Math.cos(v * 5)])))` |

There is no lettering: say what a label says with pills, dots, chevrons and bars (a line of text on a screen is a
row of pills of different lengths; a prompt is a small chevron).

## Pitfalls

- **Where two parts meet or pass through each other, the engine draws the seam for you.** A post pushed down into
  a slab, a spout sunk into a kettle body, a rocker in its housing: each gets a thin line along the junction, found
  on screen, so parts may overlap freely. It is thinner than a real edge and cannot be styled per part. Two things it
  does not do: it draws nothing between faces of the SAME part (merge with `k.geo.mergeGeos` and the junction has no
  line), and parts thinner than about two pixels on screen get none. Switch it off with `stage: { seams: false }`
  (seams belong to the drawing, not to the floor: `stage: false` alone leaves them on).
- **Parts must overlap clearly or stay clearly apart.** Two surfaces closer than about a pixel (a disc 0.015 under
  a tyre's surface, an axle end flush with a crank face, a 64-sided ring against a 72-sided one) take turns in
  front of each other and the junction speckles. Push one part well into the other (a few percent of its size),
  or leave a visible gap. For two round parts that share a surface, give both the same `seg`.
- **A stroke lying on a curved surface is cut by it and shows past its edge.** The straight pieces of a ring or a
  zigzag drawn on a turned body dip inside the wall between its vertices, and the far half of a ring floats outside
  the silhouette as a second outline. For a line round a turned body, put it in the body: a small ledge in the
  `k.lathe` profile (two points that make a corner sharper than 32 degrees) is drawn as a ring, or stand a thin
  band on it (`k.torus(r + 0.01, 0.02, { tube: 8 })`). For marks on one side, lift them about 1% of the radius
  (0.002 is not enough on a curve), give the stroke as many points as the surface has sides, and keep them on the
  half that faces the camera.
- **A part pushed into a hollow body shows inside it.** A spout or handle sunk into a solid kettle is hidden by
  the kettle; sunk into a vessel with an open mouth, its root is visible through the mouth. Stop it at the wall,
  or cover the inside with the liquid's surface or a lid.
- **A smooth solid is only its silhouette.** A sphere is a circle and a capsule is a stadium until you give them
  marks: a band (`k.outline`), a rim, a seam. `k.rbox` draws the outlines of its flat faces for this reason.
- **Fillets and drafts are reduced to fit, silently.** `round` and `roundBottom` cannot exceed half the height, and
  no inset can go past the point where the outline (or the wall round a hole) closes up: a neck, a wall or a gap
  between holes takes a fillet or draft of a little under half its width. If a fillet looks smaller than you asked
  for, the outline is too narrow for it there.
- **A crease is drawn only where faces meet at more than 32 degrees** (8 for `k.polyhedron` and `k.hull`). A gentle
  shoulder or a shallow ridge gets no line. Pass `crease: 20` to the solid to draw it, or a larger angle to hide a
  line you do not want.
- **`seg` means different things.** On `k.box` and `k.prism` it is the steps of the fillet; on `k.cylinder`,
  `k.sphere`, `k.lathe`, `k.tube` it is the number of sides. `k.cylinder` takes `roundSeg` for its fillet.
- **`k.tube`, `k.sweep`, `k.surface` and `k.polyhedron` use the coordinates you give.** They are not moved to the
  ground; `k.lathe` and `k.loft` keep your z values too. Use `.sit()` to ground a part.
- **A sweep wider than the bend folds over itself.** On the inside of a bend tighter than half the section's width
  the wall crosses itself and a stray crease appears. Round the path with `k.polyline(points, { round })` using a
  radius larger than half the width, and sweep it with `smooth: false`.
- **A smooth path overshoots sharp corners.** The curve passes through every point and swings wide to do it. For
  straight runs with true corners use `smooth: false`; for rounded corners of a known radius use `k.polyline`.
- **Lathe profiles must stay on one side of the axis** (radius 0 or more), must enclose some area, and must not
  cross or touch themselves, counting the flat caps from each end to the axis: an inner wall that crosses the outer
  one is refused and the error names the place. A profile that touches the axis in the middle makes two solids that
  meet in a point.
- **Loft sections are solid outlines.** A section with a hole is refused. Very different neighbours (a long thin
  bar under a circle) are joined by fractions of their perimeter, which shears the wall; add a section between.
  In the shaded styles (duo, tint) the edge of the shadow on such a wall can look stepped.
- **`thickness` grows behind the surface.** If marks you draw on a shell are hidden, they are on its back: pass
  `flip: true` or draw them on the other side.
- **Polyhedron faces must share whole edges.** Every edge needs exactly two faces. If a corner sits in the middle
  of another face's edge, list it in that face too, or the solid has a crack (`verify` reports open edges).
- **`k.path` keeps one outline.** Extra outlines in the data (the dot of an "i") are dropped; `k.paths` returns
  them all. Path data is filled, never stroked: an open path is closed for you.
- **Outlines must not cross or touch themselves, and holes must lie inside the outline, apart from each other.**
  Touching counts: a hole flush with the edge, two holes that kiss, a corner resting on another edge, or the same
  hole added twice is refused, and the error names the place. A notch or a slot open at the edge is not a hole: use
  `.cut(shape, x, y)`, which works wherever the cutter lies.
- **`.join`, `.cut` and `.clip` give one clean piece or say why not.** Two shapes that are apart, a cut that would
  split the shape in two or remove it, a cutter with holes of its own: each is an error in words. Edges that lie
  flush are fine (a notch flush with the top of a plate, two bars sharing a side). Two outlines that touch at a
  single point, or run along each other at a very flat angle, cannot be decided: move one of them a little.
- **Curved things cost triangles.** A default sphere is about 2,200 triangles and a default torus 2,560. For small
  or repeated parts pass a lower `seg` (12 to 24). `verify` fails a figure above 400,000 triangles.
