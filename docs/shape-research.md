# Cell shape research — choosing the optimal block

## Candidates

| Shape | Packing efficiency | Tiling | Hits | Misses |
| --- | --- | --- | --- | --- |
| **Square** | 100% | Trivial | Simple `(x,y)` math; merges into rectangles; axis-aligned = trivial culling | Boring; wide text (headlines) wastes vertical space; poor aspect for cards |
| **Rectangle (wide)** | 100% | Trivial | Same simple math; matches real card aspect ratios (news, events); fewer cells per card | Merging needs gcd logic (trivial with fixed grid) |
| **Hexagon** | ~90% (honeycomb) | Offset rows | neighbors equidistant; organic look | `floor(x/CELL)` breaks; offset-row parity bugs; DOM/HTML-in-canvas is rect-based → dead space; harder for users to grasp |
| **Diamond** | 50% (waste) | Rotate 45° | Novel | Half the canvas wasted; text rotation issues |
| **Free polygon** | varies | No | Infinite flexibility | Placement/overlap checks become polygon clipping — out of scope |

## Golden-ratio rectangle: 162 × 100 world units

- **Why 1.618:1?** Matches how web cards look (news headline cards, event tiles, photos 3:2, widgets 8:5). A single cell already "reads" as a card; no stretching needed.
- **Merging is clean**: any k adjacent cells form a rect; UI just needs "drag corner → grow by whole cells".
- **Hex-offset bug tax**: with hexagons, every spatial query needs row-parity logic. Wrong parity = invisible one-frame flickers. Not worth it for a wall of rectangular cards.
- **Zoom LOD fits**: far zoom = 1 cell = 1 marker dot (round), near zoom = merged rect card. Shape morphs naturally.

## Decision

`CELL_W = 162, CELL_H = 100` (golden ratio rectangle), square fallback for widgets, stored in `src/shared/coords.ts` as the single source of truth so the future server-side placement validator agrees with the client.
