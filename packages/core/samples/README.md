# Sample floor (dummy data)

These files use **made-up example values**, not a real building. Replace them with your own
graph-paper drawing later. Keep the same IDs where you can, so tests stay meaningful.

- `sample-floor.json`: one floor (Main Block, Floor 2): rooms, walls, routing nodes and edges, a landmark and a QR sticker.
- `sample-campus.json`: the campus manifest (the "table of contents") that lists this floor. Its theme adds a campus room kind, `utility` (⚡), used by the Electrical room.

## The drawing (1 square = 1 m, (0,0) = bottom-left, y goes UP)

```
 y
20 |                              . N018 (end)        +--------+
   |                              |                   |  214   |
16 |                              . N016 ---- N017 door  Physics |
   |   +-------+-------+          |                   |  Lab   |
14 |   |  202  | 204   |          |                   +--------+ (y 12..20)
   |   |       | Staff |------+   |
10 |   |       | Room  |  WC  |   |
 7 +---+       |       |      |   |
 6 | S |  door 8   door 16  door 23
 5 | T .N002 . . . . . . . . . . . . . . . . . . . . .  N015 (corner, water cooler)
 4 | 1 |  door 6   door 14  door 22   door 28
 3 +---+-------+-------+-------+----+
   |   |  201  |  203  |  205  | EL |
 0 +---+-------+-------+-------+----+
   0   4       10      18      26   31     39  -> x
```

## Filled-in template

```
Where (0,0) is: bottom-left corner of the drawing
Building / floor: Main Block (B1), Floor 2 (B1-F2), 3.5 m above ground

Corridor:
- main corridor runs from (4,5) to (30,5), 2 m wide (y 4..6), going right
- bends LEFT (north) at (30,5) and runs up to (30,20), 2 m wide (x 29..31)

Rooms (south side of corridor, y 0..4):
- 201: classroom, corners (4,0) (10,0) (10,4) (4,4), door at (6,4)
- 203: classroom, corners (10,0) (18,0) (18,4) (10,4), door at (14,4)
- 205: lab "Chemistry Lab", corners (18,0) (26,0) (26,4) (18,4), door at (22,4)
- EL: "Electrical" room, corners (26,0) (31,0) (31,4) (26,4), door at (28,4), HIDDEN from search

Rooms (north side of corridor):
- 202: classroom, corners (4,6) (12,6) (12,14) (4,14), door at (8,6)
- 204: office "Staff Room" (aliases: staff room, faculty room), corners (12,6) (20,6) (20,14) (12,14), door at (16,6)
- WC: restroom (aliases: toilet, washroom), corners (20,6) (26,6) (26,10) (20,10), door at (23,6)

Rooms (east side of the north corridor):
- 214: lab "Physics Lab", corners (31,12) (39,12) (39,20) (31,20), door at (31,16)

Stairs:
- stairs area corners (0,3) (4,3) (4,7) (0,7), stairs node at (2,5), at the west end of the corridor

Extras:
- landmark: "water cooler" at the corridor corner (30,5)
- QR sticker "a3f9": on the north corridor wall at (4,6), 1.4 m high, 60 mm,
  facing down into the corridor (bearing 180); routes start from node (4,5)
```
