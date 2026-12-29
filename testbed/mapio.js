"use strict";

// Shared between the editor (app.js) and the play mode (game.js): the
// .slowmarch save format and the tile-grid-to-bitmap renderer.

const MAP_FORMAT = "slowmarch-map";
const LEGACY_MAP_FORMAT = "battdle-map"; // the game's old name; those files still load
const MAP_VERSION = 2;
const WORLD_TILE_SIZE = 12; // px per tile at scale = 1, in world space

function serializeMap(grid, unitsPerTile) {
  return JSON.stringify({
    format: MAP_FORMAT,
    version: MAP_VERSION,
    cols: grid.cols,
    rows: grid.rows,
    cells: Array.from(grid.cells),
    unitsPerTile: unitsPerTile,
  });
}

function deserializeMap(json) {
  const data = JSON.parse(json);
  if ((data.format !== MAP_FORMAT && data.format !== LEGACY_MAP_FORMAT) || !Array.isArray(data.cells)) {
    throw new Error("Not a valid .slowmarch file");
  }
  return {
    grid: {
      cells: Uint8Array.from(data.cells),
      cols: data.cols,
      rows: data.rows,
      tileWorldSize: WORLD_TILE_SIZE,
    },
    // Older save files (version 1) predate unit scale calibration.
    unitsPerTile: typeof data.unitsPerTile === "number" ? data.unitsPerTile : 12,
  };
}

// Circle-vs-tile-grid test used for placement/collision: true if no water
// tile intersects a circle of the given radius (world units) centered at
// (worldX, worldY). Space outside the grid bounds also counts as invalid.
function isCircleOnLand(grid, worldX, worldY, radius) {
  const { cells, cols, rows, tileWorldSize } = grid;
  const minTx = Math.floor((worldX - radius) / tileWorldSize);
  const maxTx = Math.floor((worldX + radius) / tileWorldSize);
  const minTy = Math.floor((worldY - radius) / tileWorldSize);
  const maxTy = Math.floor((worldY + radius) / tileWorldSize);

  for (let ty = minTy; ty <= maxTy; ty++) {
    for (let tx = minTx; tx <= maxTx; tx++) {
      if (tx < 0 || ty < 0 || tx >= cols || ty >= rows) return false;

      const tileMinX = tx * tileWorldSize;
      const tileMinY = ty * tileWorldSize;
      const nearestX = Math.max(tileMinX, Math.min(worldX, tileMinX + tileWorldSize));
      const nearestY = Math.max(tileMinY, Math.min(worldY, tileMinY + tileWorldSize));
      const dx = worldX - nearestX;
      const dy = worldY - nearestY;
      if (dx * dx + dy * dy > radius * radius) continue; // tile doesn't touch the circle

      if (cells[ty * cols + tx] === 1) return false; // water tile intersects the circle
    }
  }
  return true;
}

// True if the single tile at (x, y) is water. Unlike isCircleOnLand, this
// ignores clearance radius - it's a point lookup, used to classify terrain
// along a path for travel-cost purposes rather than to test whether a unit
// can occupy that spot.
function isWaterTileAt(grid, x, y) {
  const tx = Math.floor(x / grid.tileWorldSize);
  const ty = Math.floor(y / grid.tileWorldSize);
  if (tx < 0 || ty < 0 || tx >= grid.cols || ty >= grid.rows) return true;
  return grid.cells[ty * grid.cols + tx] === 1;
}

// Obstacles are dynamic (buildings, etc.) rather than part of the static
// tile grid, so they're passed in as a plain array of
// { x, y, radius, costMultiplier } rather than baked into the grid.
// terrainCostMultiplierAt / isPositionClear both treat "no obstacles"
// (undefined/empty array) the same as "water only", so existing callers that
// don't pass obstacles keep working unchanged.
function terrainCostMultiplierAt(grid, x, y, obstacles) {
  if (isWaterTileAt(grid, x, y)) return 2;
  if (obstacles) {
    for (const obs of obstacles) {
      const dx = x - obs.x;
      const dy = y - obs.y;
      if (dx * dx + dy * dy <= obs.radius * obs.radius) return obs.costMultiplier;
    }
  }
  return 1;
}

// Like isCircleOnLand, but also rejects a spot whose clearance disc would
// overlap an obstacle. Used for placement (e.g. choosing a starting
// position), where water and buildings are hard blocks - unlike movement,
// where a unit is free to end its move on either (see isCircleInBounds).
function isPositionClear(grid, x, y, clearanceRadius, obstacles) {
  if (!isCircleOnLand(grid, x, y, clearanceRadius)) return false;
  if (obstacles) {
    for (const obs of obstacles) {
      const dx = x - obs.x;
      const dy = y - obs.y;
      const minDist = clearanceRadius + obs.radius;
      if (dx * dx + dy * dy < minDist * minDist) return false;
    }
  }
  return true;
}

// True if a disc of the given radius fits within the map's edges. Doesn't
// care about terrain - water and buildings are fine to stand on (they just
// cost extra to cross, see terrainCostMultiplierAt); only leaving the map
// entirely is disallowed.
function isCircleInBounds(grid, x, y, radius) {
  return (
    x - radius >= 0 &&
    y - radius >= 0 &&
    x + radius <= grid.cols * grid.tileWorldSize &&
    y + radius <= grid.rows * grid.tileWorldSize
  );
}

// Weighted travel cost of a straight segment from (startX,startY) toward
// (dirX,dirY) for `distance` world units, where crossing water or an
// obstacle costs a multiple of its actual distance (see
// terrainCostMultiplierAt). Sampled in steps rather than computed per-tile
// since the segment can cross several tiles/obstacles at any angle.
function weightedTravelCost(grid, startX, startY, dirX, dirY, distance, stepSize, obstacles) {
  let cost = 0;
  let d = 0;
  while (d < distance) {
    const step = Math.min(stepSize, distance - d);
    const midX = startX + dirX * (d + step / 2);
    const midY = startY + dirY * (d + step / 2);
    cost += step * terrainCostMultiplierAt(grid, midX, midY, obstacles);
    d += step;
  }
  return cost;
}

// Routes a disc of clearanceRadius from (startX,startY) toward (goalX,goalY),
// bounded to maxLength of travel budget. Only points on the straight line
// between start and the (possibly range-clamped) target are considered -
// there's no detour logic. Crossing water or an obstacle (see `obstacles`,
// optional) costs a multiple of its actual distance against the budget,
// which can shorten how far a straight shot reaches even when the line
// itself is short enough that it would otherwise be in range - but a unit
// is free to end its move standing on either; only leaving the map itself
// is disallowed (see isCircleInBounds).
//
// The farthest point the budget reaches (accounting for terrain cost) is
// found first, then walked backward toward the start until it's within the
// map bounds - so there's always a destination as long as the start itself
// is, even if the exact spot under the cursor isn't reachable this turn.
function findPath(grid, startX, startY, goalX, goalY, clearanceRadius, maxLength, obstacles) {
  if (maxLength <= 0) return { found: false };

  const fullDist = Math.hypot(goalX - startX, goalY - startY);
  if (fullDist <= 1e-9) return { found: false };

  const dirX = (goalX - startX) / fullDist;
  const dirY = (goalY - startY) / fullDist;
  const costStepSize = Math.max(grid.tileWorldSize * 0.25, 0.1);
  const searchStepSize = Math.max(clearanceRadius * 0.5, 0.1);

  // Binary search for the farthest raw distance along the line whose
  // weighted cost still fits the movement budget. Cost only ever increases
  // with distance, so this is well-defined.
  let lo = 0;
  let hi = Math.min(fullDist, maxLength);
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (weightedTravelCost(grid, startX, startY, dirX, dirY, mid, costStepSize, obstacles) <= maxLength) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const rangeLimitedDist = lo;

  // From there, back off toward the start until back within the map bounds
  // - moving backward only ever reduces cost, so this never exceeds budget.
  let d = rangeLimitedDist;
  while (d > 0) {
    const x = startX + dirX * d;
    const y = startY + dirY * d;
    if (isCircleInBounds(grid, x, y, clearanceRadius)) {
      return {
        found: true,
        clamped: d < fullDist - 1e-6,
        waypoints: [{ x: startX, y: startY }, { x, y }],
        length: weightedTravelCost(grid, startX, startY, dirX, dirY, d, costStepSize, obstacles),
      };
    }
    d -= searchStepSize;
  }

  // Nothing along the line worked - fall back to staying put.
  if (isCircleInBounds(grid, startX, startY, clearanceRadius)) {
    return {
      found: true,
      clamped: true,
      waypoints: [{ x: startX, y: startY }, { x: startX, y: startY }],
      length: 0,
    };
  }

  return { found: false };
}

// Renders a cols x rows grid to a small canvas (one pixel per tile), so it
// can later be scaled up with a single drawImage call. That avoids the
// seams/gridlines that show up when drawing many adjacent fillRect() calls.
function buildCellBitmap(grid, colorFn) {
  const { cells, cols, rows } = grid;
  const bitmap = document.createElement("canvas");
  bitmap.width = cols;
  bitmap.height = rows;
  const bctx = bitmap.getContext("2d");
  const imageData = bctx.createImageData(cols, rows);
  for (let i = 0; i < cells.length; i++) {
    const [r, g, b, a] = colorFn(cells[i]);
    const idx = i * 4;
    imageData.data[idx] = r;
    imageData.data[idx + 1] = g;
    imageData.data[idx + 2] = b;
    imageData.data[idx + 3] = a;
  }
  bctx.putImageData(imageData, 0, 0);
  return bitmap;
}
