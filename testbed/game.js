"use strict";

const canvas = document.getElementById("game-canvas");
const ctx = canvas.getContext("2d");
const turnLabel = document.getElementById("turn-label");
const endTurnBtn = document.getElementById("end-turn-btn");
const gameStatus = document.getElementById("game-status");

const unitPanel = document.getElementById("unit-panel");
const unitPanelType = document.getElementById("unit-panel-type");
const unitPanelId = document.getElementById("unit-panel-id");
const unitPanelRank = document.getElementById("unit-panel-rank");
const unitPanelHealth = document.getElementById("unit-panel-health");
const unitPanelMove = document.getElementById("unit-panel-move");
const unitPanelRange = document.getElementById("unit-panel-range");

const buildingPanel = document.getElementById("building-panel");
const buildingPanelType = document.getElementById("building-panel-type");
const buildingPanelId = document.getElementById("building-panel-id");
const buildingPanelHealth = document.getElementById("building-panel-health");
const buildingPanelStatus = document.getElementById("building-panel-status");
const buildingDeconstructBtn = document.getElementById("building-deconstruct-btn");
const buildingIntentRow = document.getElementById("building-intent-row");
const buildingGenerateBtn = document.getElementById("building-generate-btn");
const buildingDefendBtn = document.getElementById("building-defend-btn");
const buildingIntentProgressRow = document.getElementById("building-intent-progress-row");
const buildingIntentProgress = document.getElementById("building-intent-progress");

const constructionPanel = document.getElementById("construction-panel");
const constructionPanelType = document.getElementById("construction-panel-type");
const constructionPanelId = document.getElementById("construction-panel-id");
const constructionPanelProgress = document.getElementById("construction-panel-progress");
const constructionPanelStatus = document.getElementById("construction-panel-status");
const constructionCancelBtn = document.getElementById("construction-cancel-btn");

const actionPanel = document.getElementById("action-panel");
const actionMainRow = document.getElementById("action-main-row");
const actionDefendBtn = document.getElementById("action-defend-btn");
const actionMoveBtn = document.getElementById("action-move-btn");
const actionBuildBtn = document.getElementById("action-build-btn");
const actionBuildRow = document.getElementById("action-build-row");
const actionBuildBackBtn = document.getElementById("action-build-back-btn");
const actionBuildHouseBtn = document.getElementById("action-build-house-btn");
const actionBuildWallBtn = document.getElementById("action-build-wall-btn");
const actionSubtext = document.getElementById("action-subtext");

const BUILD_LABELS = { house: "House", wall: "Wall" };
let actionMenuState = "main"; // "main" | "build"

const MAX_RANK = 3;
const PLAYER_TEAM = "A"; // only one team exists for now; future opponents get B, C, ...

// radius is in abstract world design units. moveSpeed is expressed as a
// multiplier of radius (rather than a fixed number) so that if radius ever
// changes - e.g. scaling with rank later - move speed stays proportionate
// automatically instead of needing to be re-tuned by hand.
const UNIT_TYPES = {
  basic: {
    label: "Basic",
    typeLetter: "B",
    radius: 3,
    maxHealth: 3,
    moveSpeedMultiplier: 10, // radius(3) x 10 = 30 per turn
    rangeMultiplier: 3, // radius(3) x 3 = 9 attack range
    // future TBD stats (attack, armor, etc.) go here
  },
};

// Buildings use the same design-unit/render-space scaling as units (see
// buildingRenderRadius). moveCostMultiplier works like water's travel-cost
// penalty (see mapio.js) - a built building is passable but expensive to
// cross, not a hard block. collisionRadiusFraction is how much of the new
// building's own radius counts against collisions (water, other buildings)
// when it's being constructed - see collidesWithWater/
// collidesWithExistingBuilding.
const BUILDING_TYPES = {
  wall: {
    label: "Wall",
    typeLetter: "W",
    radius: 4,
    moveCostMultiplier: 7,
    maxHealth: 2,
    startHealth: 2, // completes at full health
    buildTurns: 2,
    collisionRadiusFraction: 0.5,
  },
  house: {
    label: "House",
    typeLetter: "H",
    radius: 5,
    moveCostMultiplier: 2,
    maxHealth: 3,
    startHealth: 1, // completes damaged - build it back up to maxHealth with "defend"
    buildTurns: 3,
    generateTurns: 5, // turns of "generate" intent needed to produce a unit
    defendTurns: 3, // turns of "defend" intent needed to heal 1 health
    collisionRadiusFraction: 1,
  },
};

// Fill color identifies TEAM: each team letter (A-Z, up to 26) maps to an
// evenly-spaced hue so any team is visually distinct regardless of how many
// exist. Border color identifies TYPE and is fixed across every team, so
// "what is this" and "whose is this" are always readable independently of
// each other at a glance.
function teamFillColor(team) {
  const index = Math.max(0, (team || "A").toUpperCase().charCodeAt(0) - 65) % 26;
  const hue = Math.round((index * 360) / 26);
  return `hsl(${hue}, 70%, 55%)`;
}

const TYPE_BORDER_COLORS = {
  basic: "#9a9a9a", // gray
  house: "#e8d93a", // yellow
  wall: "#e0812e", // orange
};

// Entity codes are TeamLetter + TypeLetter + a number that's sequential per
// (team, type) - e.g. the first two basic units on the player's team are
// AB1 and AB2, and the first wall is AW1, each independent of any other
// type's own numbering. A construction site gets its code the moment it's
// queued and keeps it for life - if it completes, the resulting building
// just carries the same code forward rather than getting a new one.
function makeCodeGenerator(typeTable) {
  const counts = {}; // { basic: 2, ... }
  return (type) => {
    const count = (counts[type] || 0) + 1;
    counts[type] = count;
    return `${PLAYER_TEAM}${typeTable[type].typeLetter}${count}`;
  };
}
const nextUnitCode = makeCodeGenerator(UNIT_TYPES);
const nextConstructionCode = makeCodeGenerator(BUILDING_TYPES);

// Move speed in abstract design units (same system as radius).
function unitMoveSpeed(unit) {
  const def = UNIT_TYPES[unit.type];
  return def.radius * def.moveSpeedMultiplier;
}

// Move speed converted into world/render space, where positions and the
// tile grid live - needed to budget pathfinding, since paths are measured
// in the same space as unit.x/unit.y.
function unitMoveSpeedRender(unit) {
  return unitRenderRadius(unit.type) * UNIT_TYPES[unit.type].moveSpeedMultiplier;
}

// Attack range in abstract design units (same system as radius).
function unitRange(unit) {
  const def = UNIT_TYPES[unit.type];
  return def.radius * def.rangeMultiplier;
}

// Attack range converted into world/render space - see unitMoveSpeedRender.
function unitRangeRender(unit) {
  return unitRenderRadius(unit.type) * UNIT_TYPES[unit.type].rangeMultiplier;
}

// ---------- State ----------
let mapData = null; // { grid: { cells, cols, rows, tileWorldSize, bitmap }, unitsPerTile }
let units = [];      // { id, code, team, type, x, y, health, rank, intent } in world coords
let nextUnitId = 1;
let buildings = [];      // completed: { id, code, team, type, x, y, health, pendingDeconstruct, intent, intentProgress } in world coords
let constructions = [];  // in progress: { id, code, team, type, x, y, ownerUnitId, progress, pendingCancel } in world coords
let nextBuildingId = 1;
let nextConstructionId = 1;
let placementIntent = null; // { x, y } - ghost position before the first unit is committed
let gamePhase = "placement"; // "placement" | "playing"
let turnNumber = 0;
let selectedUnit = null;
let selectedBuilding = null;
let selectedConstruction = null;

// Active while planning a move for a unit: { unit, preview, pendingX, pendingY }
// preview is null until the first hover, then { found, clamped, waypoints, length }.
let movePlanning = null;
let lastMouseX = 0;
let lastMouseY = 0;

const view = { offsetX: 0, offsetY: 0, scale: 1 };

// ---------- Map loading ----------
function loadMapFromStorage() {
  const json = sessionStorage.getItem("slowmarch-play-map");
  if (!json) {
    gameStatus.textContent = 'No map loaded. Go back to the editor and click "Play This Map" from a committed map.';
    endTurnBtn.disabled = true;
    return false;
  }
  try {
    mapData = deserializeMap(json);
    mapData.grid.bitmap = buildCellBitmap(mapData.grid, (v) =>
      v === 1 ? [42, 111, 214, 255] : [58, 143, 74, 255]
    );
    return true;
  } catch (err) {
    gameStatus.textContent = "Failed to load map: " + err.message;
    endTurnBtn.disabled = true;
    return false;
  }
}

// ---------- View ----------
function resizeCanvas() {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
}

function resetView() {
  resizeCanvas();
  if (!mapData) return;
  const { cols, rows, tileWorldSize } = mapData.grid;
  const worldWidth = cols * tileWorldSize;
  const worldHeight = rows * tileWorldSize;
  const fitScale = Math.min(
    canvas.width / worldWidth,
    canvas.height / worldHeight
  ) * 0.95;
  view.scale = fitScale > 0 ? fitScale : 1;
  view.offsetX = (canvas.width - worldWidth * view.scale) / 2;
  view.offsetY = (canvas.height - worldHeight * view.scale) / 2;
}

function screenToWorld(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (clientX - rect.left - view.offsetX) / view.scale,
    y: (clientY - rect.top - view.offsetY) / view.scale,
  };
}

function worldToScreen(x, y) {
  return { x: x * view.scale + view.offsetX, y: y * view.scale + view.offsetY };
}

function findUnitAt(world) {
  for (let i = units.length - 1; i >= 0; i--) {
    const unit = units[i];
    const r = unitRenderRadius(unit.type) + 2;
    const dx = world.x - unit.x;
    const dy = world.y - unit.y;
    if (dx * dx + dy * dy <= r * r) return unit;
  }
  return null;
}

function findBuildingAt(world) {
  for (let i = buildings.length - 1; i >= 0; i--) {
    const building = buildings[i];
    const r = buildingRenderRadius(building.type) + 2;
    const dx = world.x - building.x;
    const dy = world.y - building.y;
    if (dx * dx + dy * dy <= r * r) return building;
  }
  return null;
}

function findConstructionAt(world) {
  for (let i = constructions.length - 1; i >= 0; i--) {
    const site = constructions[i];
    const r = buildingRenderRadius(site.type) + 2;
    const dx = world.x - site.x;
    const dy = world.y - site.y;
    if (dx * dx + dy * dy <= r * r) return site;
  }
  return null;
}

function unitRenderRadius(type) {
  const def = UNIT_TYPES[type];
  return def.radius * (mapData.grid.tileWorldSize / mapData.unitsPerTile);
}

function buildingRenderRadius(type) {
  const def = BUILDING_TYPES[type];
  return def.radius * (mapData.grid.tileWorldSize / mapData.unitsPerTile);
}

// Completed buildings as pathfinding obstacles: passable at extra cost, but
// a unit can't end its move with its clearance disc overlapping one (see
// isPositionClear / terrainCostMultiplierAt in mapio.js). Constructions
// (walls in progress) aren't included - they have no collision effect yet.
function buildingObstacles() {
  return buildings.map((b) => ({
    x: b.x,
    y: b.y,
    radius: buildingRenderRadius(b.type),
    costMultiplier: BUILDING_TYPES[b.type].moveCostMultiplier,
  }));
}

// A unit may only occupy land within half its radius, and can't overlap a
// built wall - the collision/placement check used for terrain and
// buildings now, and for unit-vs-unit spacing later.
function isPlacementValid(x, y, type) {
  return isPositionClear(mapData.grid, x, y, unitRenderRadius(type) / 2, buildingObstacles());
}

// Where a unit's construction site spawns: the same point on the map as the
// unit itself.
function buildConstructionPosition(unit) {
  return { x: unit.x, y: unit.y };
}

const INVALID_COLORS = { fill: "#d94f4f", outline: "#7a1f1f" };

// ---------- Rendering ----------
// Fill = team color, border = type color (see teamFillColor/
// TYPE_BORDER_COLORS) unless colorOverride replaces both, e.g. for an
// invalid-placement preview.
function drawUnitMarker(x, y, type, team, alpha, colorOverride) {
  const r = unitRenderRadius(type);
  const fill = colorOverride ? colorOverride.fill : teamFillColor(team);
  const outline = colorOverride ? colorOverride.outline : TYPE_BORDER_COLORS[type];
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = Math.max(0.8, r * 0.22);
  ctx.strokeStyle = outline;
  ctx.stroke();
  ctx.globalAlpha = 1;
}

function drawBuilding(building) {
  const r = buildingRenderRadius(building.type);
  ctx.beginPath();
  ctx.arc(building.x, building.y, r, 0, Math.PI * 2);
  ctx.fillStyle = teamFillColor(building.team);
  ctx.fill();
  ctx.lineWidth = Math.max(0.8, r * 0.22);
  ctx.strokeStyle = building.pendingDeconstruct ? INVALID_COLORS.outline : TYPE_BORDER_COLORS[building.type];
  ctx.stroke();

  if (building.pendingDeconstruct) {
    ctx.font = `${r}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = INVALID_COLORS.outline;
    ctx.fillText("✕", building.x, building.y);
  }
}

function drawConstruction(site) {
  const r = buildingRenderRadius(site.type);
  const color = site.pendingCancel ? INVALID_COLORS.outline : TYPE_BORDER_COLORS[site.type];
  ctx.beginPath();
  ctx.arc(site.x, site.y, r, 0, Math.PI * 2);
  ctx.setLineDash([Math.max(0.6, r * 0.15), Math.max(0.6, r * 0.1)]);
  ctx.lineWidth = Math.max(0.8, r * 0.2);
  ctx.strokeStyle = color;
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.font = `${r}px sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = color;
  ctx.fillText(site.pendingCancel ? "✕" : "⚒", site.x, site.y);
}

function render() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  if (!mapData) return;

  ctx.save();
  ctx.translate(view.offsetX, view.offsetY);
  ctx.scale(view.scale, view.scale);
  ctx.imageSmoothingEnabled = false;

  const { cols, rows, tileWorldSize, bitmap } = mapData.grid;
  ctx.drawImage(bitmap, 0, 0, cols * tileWorldSize, rows * tileWorldSize);

  for (const building of buildings) {
    drawBuilding(building);
    if (building === selectedBuilding) {
      const r = buildingRenderRadius(building.type);
      ctx.beginPath();
      ctx.arc(building.x, building.y, r + Math.max(0.6, r * 0.2), 0, Math.PI * 2);
      ctx.lineWidth = Math.max(0.4, r * 0.12);
      ctx.strokeStyle = "#fff";
      ctx.stroke();
    }
  }
  for (const site of constructions) {
    drawConstruction(site);
    if (site === selectedConstruction) {
      const r = buildingRenderRadius(site.type);
      ctx.beginPath();
      ctx.arc(site.x, site.y, r + Math.max(0.6, r * 0.2), 0, Math.PI * 2);
      ctx.lineWidth = Math.max(0.4, r * 0.12);
      ctx.strokeStyle = "#fff";
      ctx.stroke();
    }
  }

  for (const unit of units) {
    const isPlanningThis = movePlanning && movePlanning.unit === unit;
    if (unit.intent && unit.intent.type === "move" && unit.intent.waypoints && !isPlanningThis) {
      drawPath(unit.intent.waypoints, unit.type, "#8fd98f");
      const dest = unit.intent.waypoints[unit.intent.waypoints.length - 1];
      drawUnitMarker(dest.x, dest.y, unit.type, unit.team, 0.4, null);
    }

    drawUnitMarker(unit.x, unit.y, unit.type, unit.team, 1);
    if (unit === selectedUnit) {
      const r = unitRenderRadius(unit.type);
      ctx.beginPath();
      ctx.arc(unit.x, unit.y, r, 0, Math.PI * 2);
      ctx.lineWidth = Math.max(0.4, r * 0.12);
      ctx.strokeStyle = "#fff";
      ctx.stroke();
    }
  }
  if (placementIntent) {
    const valid = isPlacementValid(placementIntent.x, placementIntent.y, "basic");
    drawUnitMarker(placementIntent.x, placementIntent.y, "basic", PLAYER_TEAM, 0.6, valid ? null : INVALID_COLORS);
  }
  if (movePlanning && movePlanning.preview) {
    const { found, waypoints } = movePlanning.preview;
    if (waypoints) {
      drawPath(waypoints, movePlanning.unit.type, found ? "#8fd98f" : "#d94f4f");
      const dest = waypoints[waypoints.length - 1];
      drawUnitMarker(dest.x, dest.y, movePlanning.unit.type, movePlanning.unit.team, 0.6, found ? null : INVALID_COLORS);
    }
  }

  if (selectedUnit) {
    const r = unitRangeRender(selectedUnit);
    drawRangeRing(selectedUnit.x, selectedUnit.y, r, false);

    const planningThis = movePlanning && movePlanning.unit === selectedUnit;
    let destCenter = null;
    if (planningThis) {
      if (movePlanning.preview && movePlanning.preview.found) {
        const wp = movePlanning.preview.waypoints;
        destCenter = wp[wp.length - 1];
      }
    } else if (selectedUnit.intent && selectedUnit.intent.type === "move" && selectedUnit.intent.waypoints) {
      // Already has a confirmed destination this turn - also preview range
      // there, alongside the current-position ring, for comparison.
      const wp = selectedUnit.intent.waypoints;
      destCenter = wp[wp.length - 1];
    }
    if (destCenter) {
      drawRangeRing(destCenter.x, destCenter.y, r, true);
    }

    if (selectedUnit.intent && selectedUnit.intent.type === "build") {
      // Already has a queued build this turn - preview the site's footprint
      // where it'll actually spawn (the unit's own position).
      const buildRadius = buildingRenderRadius(selectedUnit.intent.building);
      drawConstructionPreviewRing(selectedUnit.x, selectedUnit.y, buildRadius);
    }
  }

  ctx.restore();

  updateUnitPanel();
  updateActionPanel();
  updateBuildingPanel();
  updateConstructionPanel();
}

function drawPath(waypoints, type, color) {
  const r = unitRenderRadius(type);
  ctx.beginPath();
  ctx.moveTo(waypoints[0].x, waypoints[0].y);
  for (let i = 1; i < waypoints.length; i++) ctx.lineTo(waypoints[i].x, waypoints[i].y);
  ctx.setLineDash([Math.max(1, r * 0.3), Math.max(1, r * 0.2)]);
  ctx.lineWidth = Math.max(0.4, r * 0.15);
  ctx.strokeStyle = color;
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawRangeRing(x, y, radius, isFuture) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.setLineDash([Math.max(0.6, radius * 0.06), Math.max(0.6, radius * 0.05)]);
  ctx.lineWidth = Math.max(0.3, radius * 0.03);
  ctx.strokeStyle = isFuture ? "rgba(108, 204, 255, 0.4)" : "rgba(108, 204, 255, 0.85)";
  ctx.stroke();
  ctx.setLineDash([]);
}

// Shows how big (and where) a construction site would be while the player
// is hovering House or Wall in the build submenu, before they commit to it.
function drawConstructionPreviewRing(x, y, radius) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.setLineDash([Math.max(0.6, radius * 0.08), Math.max(0.6, radius * 0.06)]);
  ctx.lineWidth = Math.max(0.3, radius * 0.04);
  ctx.strokeStyle = "rgba(201, 138, 43, 0.85)";
  ctx.stroke();
  ctx.setLineDash([]);
}

// ---------- Unit stat panel ----------
function renderPips(container, filled, max, className) {
  container.innerHTML = "";
  for (let i = 0; i < max; i++) {
    const pip = document.createElement("span");
    pip.className = className + (i < filled ? " filled" : "");
    container.appendChild(pip);
  }
}

function updateUnitPanel() {
  if (!selectedUnit || (movePlanning && movePlanning.unit === selectedUnit)) {
    unitPanel.hidden = true;
    return;
  }

  const def = UNIT_TYPES[selectedUnit.type];
  unitPanelType.textContent = def.label;
  unitPanelId.textContent = `· ${selectedUnit.code}`;
  renderPips(unitPanelRank, selectedUnit.rank, MAX_RANK, "rank-pip");
  renderPips(unitPanelHealth, selectedUnit.health, def.maxHealth, "health-pip");
  unitPanelMove.textContent = unitMoveSpeed(selectedUnit);
  unitPanelRange.textContent = unitRange(selectedUnit);

  unitPanel.hidden = false;

  const screenR = unitRenderRadius(selectedUnit.type) * view.scale;
  const center = worldToScreen(selectedUnit.x, selectedUnit.y);
  const rect = unitPanel.getBoundingClientRect();
  const margin = 10;

  let left = center.x + screenR + margin;
  if (left + rect.width > window.innerWidth - 8) {
    left = center.x - screenR - margin - rect.width;
  }
  left = Math.max(8, Math.min(left, window.innerWidth - rect.width - 8));

  let top = Math.max(8, Math.min(center.y - rect.height / 2, window.innerHeight - rect.height - 8));

  unitPanel.style.left = `${left}px`;
  unitPanel.style.top = `${top}px`;
}

// ---------- Building stat panel ----------
function updateBuildingPanel() {
  if (!selectedBuilding) {
    buildingPanel.hidden = true;
    return;
  }

  const def = BUILDING_TYPES[selectedBuilding.type];
  buildingPanelType.textContent = def.label;
  buildingPanelId.textContent = `· ${selectedBuilding.code}`;
  renderPips(buildingPanelHealth, selectedBuilding.health, def.maxHealth, "stone-pip");

  const canDeconstruct = selectedBuilding.team === PLAYER_TEAM;
  buildingDeconstructBtn.hidden = !canDeconstruct;
  if (canDeconstruct) {
    buildingDeconstructBtn.textContent = selectedBuilding.pendingDeconstruct ? "↺" : "⛏";
    buildingDeconstructBtn.title = selectedBuilding.pendingDeconstruct
      ? "Undo deconstruction"
      : "Deconstruct (takes effect at End Turn)";
    buildingDeconstructBtn.classList.toggle("pending", selectedBuilding.pendingDeconstruct);
  }
  const canCommand = selectedBuilding.type === "house" && selectedBuilding.team === PLAYER_TEAM;
  buildingIntentRow.hidden = !canCommand;
  if (canCommand) {
    buildingGenerateBtn.classList.toggle("active", selectedBuilding.intent.type === "generate");
    buildingDefendBtn.classList.toggle("active", selectedBuilding.intent.type === "defend");
  }

  const hasActiveIntent = canCommand &&
    (selectedBuilding.intent.type === "generate" || selectedBuilding.intent.type === "defend");
  buildingIntentProgressRow.hidden = !hasActiveIntent;
  if (hasActiveIntent) {
    const threshold = selectedBuilding.intent.type === "generate" ? def.generateTurns : def.defendTurns;
    renderPips(buildingIntentProgress, selectedBuilding.intentProgress, threshold, "progress-pip");
  }

  buildingPanelStatus.textContent = selectedBuilding.pendingDeconstruct
    ? "Deconstructing at End Turn"
    : "";

  buildingPanel.hidden = false;

  const screenR = buildingRenderRadius(selectedBuilding.type) * view.scale;
  const center = worldToScreen(selectedBuilding.x, selectedBuilding.y);
  const rect = buildingPanel.getBoundingClientRect();
  const margin = 10;

  let left = center.x + screenR + margin;
  if (left + rect.width > window.innerWidth - 8) {
    left = center.x - screenR - margin - rect.width;
  }
  left = Math.max(8, Math.min(left, window.innerWidth - rect.width - 8));

  const top = Math.max(8, Math.min(center.y - rect.height / 2, window.innerHeight - rect.height - 8));

  buildingPanel.style.left = `${left}px`;
  buildingPanel.style.top = `${top}px`;
}

// Toggles deconstruction - it isn't actually removed until End Turn (see
// resolveBuildings), and only takes effect once a defending unit of the
// same team is in reach, so this can be flipped back and forth freely.
buildingDeconstructBtn.addEventListener("click", () => {
  if (!selectedBuilding || selectedBuilding.team !== PLAYER_TEAM) return;
  selectedBuilding.pendingDeconstruct = !selectedBuilding.pendingDeconstruct;
  gameStatus.textContent = selectedBuilding.pendingDeconstruct
    ? `${selectedBuilding.code} will be deconstructed once a unit is nearby to defend.`
    : `${selectedBuilding.code}'s deconstruction was undone.`;
  render();
});

// Switching a house's intent restarts its progress from scratch - only
// resolveHouseIntent (in resolveBuildings) actually ticks it forward.
function setHouseIntent(type) {
  if (!selectedBuilding || selectedBuilding.type !== "house" || selectedBuilding.team !== PLAYER_TEAM) return;
  if (selectedBuilding.intent.type === type) return;
  selectedBuilding.intent = { type };
  selectedBuilding.intentProgress = 0;
  render();
}

buildingGenerateBtn.addEventListener("click", () => setHouseIntent("generate"));
buildingDefendBtn.addEventListener("click", () => setHouseIntent("defend"));

// ---------- Construction site panel ----------
function updateConstructionPanel() {
  if (!selectedConstruction) {
    constructionPanel.hidden = true;
    return;
  }

  const def = BUILDING_TYPES[selectedConstruction.type];
  constructionPanelType.textContent = def.label;
  constructionPanelId.textContent = `· ${selectedConstruction.code}`;
  renderPips(constructionPanelProgress, selectedConstruction.progress, def.buildTurns, "progress-pip");

  constructionCancelBtn.textContent = selectedConstruction.pendingCancel ? "↺" : "✕";
  constructionCancelBtn.title = selectedConstruction.pendingCancel
    ? "Undo cancellation"
    : "Cancel construction (takes effect at End Turn)";
  constructionCancelBtn.classList.toggle("pending", selectedConstruction.pendingCancel);
  constructionPanelStatus.textContent = selectedConstruction.pendingCancel
    ? "Cancelling at End Turn"
    : "";

  constructionPanel.hidden = false;

  const screenR = buildingRenderRadius(selectedConstruction.type) * view.scale;
  const center = worldToScreen(selectedConstruction.x, selectedConstruction.y);
  const rect = constructionPanel.getBoundingClientRect();
  const margin = 10;

  let left = center.x + screenR + margin;
  if (left + rect.width > window.innerWidth - 8) {
    left = center.x - screenR - margin - rect.width;
  }
  left = Math.max(8, Math.min(left, window.innerWidth - rect.width - 8));

  const top = Math.max(8, Math.min(center.y - rect.height / 2, window.innerHeight - rect.height - 8));

  constructionPanel.style.left = `${left}px`;
  constructionPanel.style.top = `${top}px`;
}

// Toggles the site's cancellation - it isn't actually removed until End
// Turn (see resolveConstructions), so this can be flipped back and forth
// freely before then.
constructionCancelBtn.addEventListener("click", () => {
  if (!selectedConstruction) return;
  selectedConstruction.pendingCancel = !selectedConstruction.pendingCancel;
  gameStatus.textContent = selectedConstruction.pendingCancel
    ? `${selectedConstruction.code} will be cancelled at End Turn.`
    : `${selectedConstruction.code}'s cancellation was undone.`;
  render();
});

// ---------- Action panel ----------
function updateActionPanel() {
  const planningThis = movePlanning && movePlanning.unit === selectedUnit;
  if (!selectedUnit || planningThis) {
    actionPanel.hidden = true;
    return;
  }
  actionPanel.hidden = false;

  actionMainRow.hidden = actionMenuState !== "main";
  actionBuildRow.hidden = actionMenuState !== "build";

  actionDefendBtn.classList.toggle("active", selectedUnit.intent.type === "defend");
  actionMoveBtn.classList.toggle("active", selectedUnit.intent.type === "move");
  actionBuildBtn.classList.toggle("active", selectedUnit.intent.type === "build");

  if (selectedUnit.intent.type === "build") {
    actionSubtext.textContent = `Build: ${BUILD_LABELS[selectedUnit.intent.building]}`;
  } else if (selectedUnit.intent.type === "move") {
    actionSubtext.textContent = "Move";
  } else {
    actionSubtext.textContent = "Defend";
  }

  const screenR = unitRenderRadius(selectedUnit.type) * view.scale;
  const center = worldToScreen(selectedUnit.x, selectedUnit.y);
  const rect = actionPanel.getBoundingClientRect();
  const margin = 10;

  let left = center.x - screenR - margin - rect.width;
  if (left < 8) {
    left = center.x + screenR + margin;
  }
  left = Math.max(8, Math.min(left, window.innerWidth - rect.width - 8));

  const top = Math.max(8, Math.min(center.y - rect.height / 2, window.innerHeight - rect.height - 8));

  actionPanel.style.left = `${left}px`;
  actionPanel.style.top = `${top}px`;
}

actionDefendBtn.addEventListener("click", () => {
  if (!selectedUnit) return;
  stopMovePreviewLoop();
  movePlanning = null;
  selectedUnit.intent = { type: "defend" };
  gameStatus.textContent = "";
  render();
});

actionMoveBtn.addEventListener("click", () => {
  if (!selectedUnit) return;
  const start = screenToWorld(lastMouseX, lastMouseY);
  movePlanning = { unit: selectedUnit, preview: null, pendingX: start.x, pendingY: start.y };
  recomputeMovePreview(); // don't make them wait a full second for the first preview
  startMovePreviewLoop();
  gameStatus.textContent = "Click a destination to preview the path, then click again to confirm. Escape to cancel.";
  render();
});

actionBuildBtn.addEventListener("click", () => {
  if (!selectedUnit) return;
  actionMenuState = "build";
  render();
});

actionBuildBackBtn.addEventListener("click", () => {
  actionMenuState = "main";
  render();
});

function chooseBuild(building) {
  if (!selectedUnit) return;
  selectedUnit.intent = { type: "build", building };
  actionMenuState = "main";
  gameStatus.textContent = `Build queued: ${BUILD_LABELS[building]}. It will resolve at End Turn.`;
  selectedUnit = null;
  render();
}

actionBuildHouseBtn.addEventListener("click", () => chooseBuild("house"));
actionBuildWallBtn.addEventListener("click", () => chooseBuild("wall"));

function cancelMovePlanning() {
  stopMovePreviewLoop();
  movePlanning = null;
  gameStatus.textContent = "";
  render();
}

// The destination is the exact floating-point cursor position in world
// space - never snapped to a tile. mousemove only records where the cursor
// is (cheap); the actual pathfinding runs at most 4 times per second, on
// whatever the latest recorded position is at that moment.
function updateMovePreview(clientX, clientY) {
  const world = screenToWorld(clientX, clientY);
  movePlanning.pendingX = world.x;
  movePlanning.pendingY = world.y;
}

let movePreviewTimer = null;

function startMovePreviewLoop() {
  stopMovePreviewLoop();
  movePreviewTimer = setInterval(recomputeMovePreview, 250);
}

function stopMovePreviewLoop() {
  if (movePreviewTimer !== null) {
    clearInterval(movePreviewTimer);
    movePreviewTimer = null;
  }
}

function recomputeMovePreview() {
  if (!movePlanning) return;
  const unit = movePlanning.unit;
  const clearance = unitRenderRadius(unit.type) / 2;
  const budget = unitMoveSpeedRender(unit);
  movePlanning.preview = findPath(
    mapData.grid, unit.x, unit.y,
    movePlanning.pendingX, movePlanning.pendingY,
    clearance, budget, buildingObstacles()
  );
  render();
}

function confirmMovePlanning() {
  if (!movePlanning || !movePlanning.preview || !movePlanning.preview.found) {
    gameStatus.textContent = "There's nowhere to go from here.";
    return;
  }
  const unit = movePlanning.unit;
  const clamped = movePlanning.preview.clamped;
  unit.intent = {
    type: "move",
    waypoints: movePlanning.preview.waypoints,
    length: movePlanning.preview.length,
  };
  stopMovePreviewLoop();
  movePlanning = null;
  selectedUnit = null;
  gameStatus.textContent = clamped
    ? "Move confirmed - moving as far as possible toward that point. It will resolve at End Turn."
    : "Move confirmed. It will resolve at End Turn.";
  render();
}

// ---------- Turn logic ----------
function updateHud() {
  if (gamePhase === "placement") {
    turnLabel.textContent = "Choose a starting position";
  } else {
    turnLabel.textContent = `Turn ${turnNumber}`;
  }
}

function handleMapClick(clientX, clientY) {
  const world = screenToWorld(clientX, clientY);

  if (gamePhase === "placement") {
    placementIntent = { x: world.x, y: world.y };
    gameStatus.textContent = 'Starting position set. Click "End Turn" to place your unit.';
    render();
    return;
  }

  // Playing phase: click a unit, building, or construction site to inspect
  // it (units take priority over buildings, which take priority over
  // construction sites, where they overlap), click empty ground to
  // deselect whichever is selected.
  selectedUnit = findUnitAt(world);
  selectedBuilding = selectedUnit ? null : findBuildingAt(world);
  selectedConstruction = selectedUnit || selectedBuilding ? null : findConstructionAt(world);
  actionMenuState = "main";
  render();
}

// ---------- Turn resolution ----------
// End Turn processes three categories in a fixed order - constructions,
// then buildings, then units - and shuffles the order of entities within
// each category every turn.
function shuffledCopy(arr) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function newBuildingCollisionRadius(type) {
  return buildingRenderRadius(type) * BUILDING_TYPES[type].collisionRadiusFraction;
}

// True if a building of `type` at (x, y) would overlap an existing building:
// the new one's collision radius (see BUILDING_TYPES.collisionRadiusFraction
// - half for a wall, full for a house) against each existing one's full radius.
function collidesWithExistingBuilding(type, x, y) {
  const newRadius = newBuildingCollisionRadius(type);
  return buildings.some((b) => {
    const dx = x - b.x;
    const dy = y - b.y;
    const minDist = newRadius + buildingRenderRadius(b.type);
    return dx * dx + dy * dy < minDist * minDist;
  });
}

// True if a building of `type` at (x, y) would have water within its
// collision radius (see collidesWithExistingBuilding).
function collidesWithWater(type, x, y) {
  return !isCircleOnLand(mapData.grid, x, y, newBuildingCollisionRadius(type));
}

// True if a unit's full radius overlaps a building or construction site's
// full radius (using its footprint - buildings and sites are both { x, y,
// type }) - the range at which a defending unit can work on it, whether
// that's making progress on a site or deconstructing a finished building.
function unitReachesBuilding(unit, target) {
  const dx = unit.x - target.x;
  const dy = unit.y - target.y;
  const minDist = unitRenderRadius(unit.type) + buildingRenderRadius(target.type);
  return dx * dx + dy * dy <= minDist * minDist;
}

// Each construction site needs buildTurns worth of progress to complete.
// Every turn, each unit currently set to "defend" contributes one turn of
// progress to a single nearby site on its own team (its full radius
// touching the site's - a different team's units can't work on it at all),
// chosen at random if more than one is in reach - so a unit can't work two
// sites at once, but multiple units can pile onto the same site to finish
// it faster. Sites that haven't reached buildTurns yet just carry their
// progress over to next turn; there's no abandonment for lack of workers.
//
// Cancellation (see the construction panel's toggle button) takes priority
// over all of that: a site marked pendingCancel is removed before workers
// are even assigned to anything this turn, so it can never sneak in a final
// turn of progress (or complete) on its way out. Since it can be toggled
// back and forth freely up until End Turn, this is the one place it
// actually takes effect.
//
// This runs before resolveUnits() resets intents for the next turn, so
// unit.intent.type here still reflects what was chosen for the turn that's
// ending - which is what "currently defending" needs to mean.
//
// Sites that DO finish this turn still have to pass two checks before they
// actually become a building: no water within half their radius (the same
// clearance rule used for unit placement), and no overlap with an existing
// building (half radius of the new one against full radius of each
// existing one). Failing either abandons the site rather than completing
// it. Sites are resolved one at a time in shuffled order, and each
// completed building is pushed into `buildings` immediately rather than
// batched at the end - so if two adjacent sites both finish the same turn,
// whichever is processed first succeeds, and the second one's collision
// check sees (and collides with) the one that just completed.
function resolveConstructions() {
  const notes = [];

  const active = constructions.filter((site) => !site.pendingCancel);
  for (const site of constructions) {
    if (site.pendingCancel) notes.push(`${site.code} was cancelled.`);
  }

  const contributions = new Map(); // site -> worker count this turn
  for (const unit of shuffledCopy(units)) {
    if (unit.intent.type !== "defend") continue;
    const inReach = active.filter((site) => site.team === unit.team && unitReachesBuilding(unit, site));
    if (inReach.length === 0) continue;
    const chosen = inReach[Math.floor(Math.random() * inReach.length)];
    contributions.set(chosen, (contributions.get(chosen) || 0) + 1);
  }

  const remaining = [];
  for (const site of shuffledCopy(active)) {
    site.progress += contributions.get(site) || 0;

    const def = BUILDING_TYPES[site.type];
    if (site.progress < def.buildTurns) {
      remaining.push(site);
      continue;
    }

    if (collidesWithWater(site.type, site.x, site.y)) {
      notes.push(`A ${def.label.toLowerCase()} construction couldn't be completed over water and was abandoned.`);
      continue;
    }

    if (collidesWithExistingBuilding(site.type, site.x, site.y)) {
      notes.push(`A ${def.label.toLowerCase()} construction collided with an existing building and was abandoned.`);
      continue;
    }

    buildings.push({
      id: nextBuildingId++,
      code: site.code, // carried over - the site was already this building's identity
      team: site.team,
      type: site.type,
      x: site.x,
      y: site.y,
      health: def.startHealth,
      pendingDeconstruct: false,
      intent: { type: "idle" }, // only houses act on this - see resolveHouseIntent
      intentProgress: 0,
    });
    notes.push(`${site.code} was completed.`);
  }
  constructions = remaining;
  return notes;
}

// True if any unit's position falls within the building's footprint - used
// to hold a house's "generate" intent at full progress instead of spawning
// a unit into an already-occupied spot.
function hasUnitOnBuilding(building) {
  const r = buildingRenderRadius(building.type);
  return units.some((unit) => {
    const dx = unit.x - building.x;
    const dy = unit.y - building.y;
    return dx * dx + dy * dy <= r * r;
  });
}

// A house's intent (see the building panel's Generate/Defend toggle,
// player's own team only) ticks forward by one turn every resolution,
// taking effect once it reaches its type's turn requirement, then resets to
// keep going - so a house left on "generate" keeps producing units
// indefinitely, one every generateTurns turns, and "defend" keeps healing
// 1 health every defendTurns turns (capped at maxHealth; turns still tick
// and reset even once fully healed, they just don't do anything further).
// Switching intent (setHouseIntent) restarts progress from zero.
//
// New houses default to "idle" (see the buildings.push above) rather than
// "defend", so a house you haven't given an order to just sits at its
// starting health instead of silently healing itself.
function resolveHouseIntent(building, notes) {
  if (building.intent.type !== "generate" && building.intent.type !== "defend") return;

  const def = BUILDING_TYPES[building.type];

  if (building.intent.type === "generate") {
    // Progress holds at generateTurns (doesn't keep climbing) once full, so
    // it's just waiting on a clear spot rather than "overdue".
    if (building.intentProgress < def.generateTurns) building.intentProgress++;
    if (building.intentProgress < def.generateTurns) return;

    if (hasUnitOnBuilding(building)) {
      notes.push(`${building.code} is ready to produce a unit but one is already standing on it.`);
      return;
    }

    building.intentProgress = 0;
    const unit = {
      id: nextUnitId++,
      code: nextUnitCode("basic"),
      team: building.team,
      type: "basic",
      x: building.x,
      y: building.y,
      health: UNIT_TYPES.basic.maxHealth,
      rank: 1,
      intent: { type: "defend" },
    };
    units.push(unit);
    notes.push(`${building.code} produced ${unit.code}.`);
  } else if (building.intent.type === "defend") {
    building.intentProgress++;
    if (building.intentProgress < def.defendTurns) return;
    building.intentProgress = 0;
    if (building.health < def.maxHealth) {
      building.health++;
      notes.push(`${building.code} repaired to ${building.health}/${def.maxHealth} health.`);
    }
  }
}

// A building marked pendingDeconstruct (see the building panel's toggle
// button, player's own team only) is removed as soon as a defending unit of
// its own team is within reach - just one turn of a worker being present,
// unlike multi-turn construction. If nothing's nearby this turn, it just
// stays marked and gets checked again next time - and, since it's still
// standing, keeps working its own intent below in the meantime.
//
// This intentionally doesn't compete with resolveConstructions' worker
// assignment - a unit can count toward both a nearby construction site's
// progress and a nearby deconstruction in the same turn, since they're
// separate categories in the constructions -> buildings -> units order.
function resolveBuildings() {
  const notes = [];
  const remaining = [];
  for (const building of shuffledCopy(buildings)) {
    if (building.pendingDeconstruct) {
      const worked = units.some((unit) =>
        unit.intent.type === "defend" &&
        unit.team === building.team &&
        unitReachesBuilding(unit, building)
      );
      if (worked) {
        notes.push(`${building.code} was deconstructed.`);
        continue;
      }
    }

    if (building.type === "house") {
      resolveHouseIntent(building, notes);
    }
    remaining.push(building);
  }
  buildings = remaining;
  return notes;
}

// Applies each unit's queued intent: moves execute; "build" spawns a
// construction site (progressed and checked again by resolveConstructions)
// unless the site would immediately collide with water or an existing
// building, in which case it's refused up front rather than wasting turns
// on something doomed to fail; "defend" has no effect here (see
// resolveConstructions, which is what makes defending near a site useful).
// Every intent resets to defend afterward regardless of type.
function resolveUnits() {
  const notes = [];
  for (const unit of shuffledCopy(units)) {
    if (unit.intent.type === "move" && unit.intent.waypoints) {
      const dest = unit.intent.waypoints[unit.intent.waypoints.length - 1];
      unit.x = dest.x;
      unit.y = dest.y;
    } else if (unit.intent.type === "build") {
      const type = unit.intent.building;
      const def = BUILDING_TYPES[type];
      const pos = buildConstructionPosition(unit);

      if (collidesWithWater(type, pos.x, pos.y) || collidesWithExistingBuilding(type, pos.x, pos.y)) {
        notes.push(`${unit.code} couldn't start building a ${def.label.toLowerCase()} - the site is blocked.`);
      } else {
        constructions.push({
          id: nextConstructionId++,
          code: nextConstructionCode(type),
          team: unit.team, // only this unit's team can work on it - see unitReachesBuilding's caller
          type,
          x: pos.x,
          y: pos.y,
          ownerUnitId: unit.id, // who started it - record-keeping only, doesn't gate progress
          progress: 0,
          pendingCancel: false,
        });
        notes.push(`${unit.code} started building a ${def.label.toLowerCase()}.`);
      }
    }
    unit.intent = { type: "defend" };
  }
  return notes;
}

endTurnBtn.addEventListener("click", () => {
  if (gamePhase === "placement") {
    if (!placementIntent) {
      gameStatus.textContent = "Click on the map to choose a starting position first.";
      return;
    }
    if (!isPlacementValid(placementIntent.x, placementIntent.y, "basic")) {
      gameStatus.textContent = "That position is too close to water. Choose a different starting position.";
      return;
    }
    units.push({
      id: nextUnitId++,
      code: nextUnitCode("basic"),
      team: PLAYER_TEAM,
      type: "basic",
      x: placementIntent.x,
      y: placementIntent.y,
      health: UNIT_TYPES.basic.maxHealth,
      rank: 1,
      intent: { type: "defend" },
    });
    placementIntent = null;
    gamePhase = "playing";
    turnNumber = 1;
    gameStatus.textContent = "Your basic unit has arrived.";
  } else {
    stopMovePreviewLoop();
    movePlanning = null;
    selectedUnit = null;
    selectedBuilding = null;
    selectedConstruction = null;
    actionMenuState = "main";

    const constructionNotes = resolveConstructions();
    const buildingNotes = resolveBuildings();
    const unitNotes = resolveUnits();

    turnNumber++;
    const notes = [...constructionNotes, ...buildingNotes, ...unitNotes];
    gameStatus.textContent = notes.length
      ? `Turn ${turnNumber} begins. ${notes.join(" ")}`
      : `Turn ${turnNumber} begins.`;
  }
  updateHud();
  render();
});

// ---------- Input: click-to-place vs drag-to-pan vs drag-marker ----------
let pointer = null; // { mode: "marker" | "maybe-pan" | "pan", clientX, clientY, startOffsetX, startOffsetY }
const CLICK_THRESHOLD = 5; // px of movement below which a mouseup counts as a click

function hitTestPlacementIntent(world) {
  if (!placementIntent) return false;
  const r = unitRenderRadius("basic");
  const dx = world.x - placementIntent.x;
  const dy = world.y - placementIntent.y;
  const grabRadius = Math.max(r, 4) + 2;
  return dx * dx + dy * dy <= grabRadius * grabRadius;
}

canvas.addEventListener("mousedown", (e) => {
  const world = screenToWorld(e.clientX, e.clientY);
  if (gamePhase === "placement" && hitTestPlacementIntent(world)) {
    pointer = { mode: "marker", clientX: e.clientX, clientY: e.clientY };
  } else {
    pointer = {
      mode: "maybe-pan",
      clientX: e.clientX,
      clientY: e.clientY,
      startOffsetX: view.offsetX,
      startOffsetY: view.offsetY,
    };
  }
  canvas.classList.add("dragging");
});

window.addEventListener("mousemove", (e) => {
  lastMouseX = e.clientX;
  lastMouseY = e.clientY;
  if (movePlanning) {
    updateMovePreview(e.clientX, e.clientY);
  }

  if (!pointer) return;

  if (pointer.mode === "marker") {
    const world = screenToWorld(e.clientX, e.clientY);
    placementIntent.x = world.x;
    placementIntent.y = world.y;
    render();
    return;
  }

  const dx = e.clientX - pointer.clientX;
  const dy = e.clientY - pointer.clientY;

  if (pointer.mode === "maybe-pan" && Math.hypot(dx, dy) > CLICK_THRESHOLD) {
    pointer.mode = "pan";
  }
  if (pointer.mode === "pan") {
    view.offsetX = pointer.startOffsetX + dx;
    view.offsetY = pointer.startOffsetY + dy;
    render();
  }
});

window.addEventListener("mouseup", (e) => {
  if (!pointer) return;
  if (pointer.mode === "maybe-pan") {
    if (movePlanning) {
      confirmMovePlanning();
    } else {
      handleMapClick(e.clientX, e.clientY);
    }
  }
  pointer = null;
  canvas.classList.remove("dragging");
});

// Keyboard shortcuts click the real buttons rather than duplicating their
// logic, so they stay in sync with whatever the buttons themselves do
// (including their own selectedUnit/etc. guards).
// ---------- Dev shortcuts ----------
// '0' drops a basic unit at the cursor, bypassing the normal placement-
// intent/End-Turn flow entirely (no terrain validation, no waiting) - purely
// a testing convenience. If nothing's been placed yet, it also kicks the
// game out of the placement phase, same as the real first placement would.
function spawnDevBasicUnit(clientX, clientY) {
  if (!mapData) return;
  const world = screenToWorld(clientX, clientY);
  const unit = {
    id: nextUnitId++,
    code: nextUnitCode("basic"),
    team: PLAYER_TEAM,
    type: "basic",
    x: world.x,
    y: world.y,
    health: UNIT_TYPES.basic.maxHealth,
    rank: 1,
    intent: { type: "defend" },
  };
  units.push(unit);

  if (gamePhase === "placement") {
    placementIntent = null;
    gamePhase = "playing";
    turnNumber = 1;
  }

  gameStatus.textContent = `Dev: spawned ${unit.code}.`;
  updateHud();
  render();
}

// Delete removes whichever unit is currently selected.
function deleteSelectedUnit() {
  if (!selectedUnit) return;
  const idx = units.indexOf(selectedUnit);
  if (idx === -1) return;

  if (movePlanning && movePlanning.unit === selectedUnit) {
    stopMovePreviewLoop();
    movePlanning = null;
  }

  gameStatus.textContent = `Dev: removed ${selectedUnit.code}.`;
  units.splice(idx, 1);
  selectedUnit = null;
  actionMenuState = "main";
  render();
}

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && movePlanning) {
    cancelMovePlanning();
    return;
  }

  if (e.key === "Enter") {
    if (!endTurnBtn.disabled) endTurnBtn.click();
    return;
  }

  if (e.key === "0") {
    spawnDevBasicUnit(lastMouseX, lastMouseY);
    return;
  }

  if (e.key === "Delete") {
    deleteSelectedUnit();
    return;
  }

  // The rest need a unit selected and no move actively being planned - the
  // action panel itself is hidden in that state, so its buttons should be
  // unreachable by keyboard too, not just by mouse.
  if (!selectedUnit || movePlanning) return;

  switch (e.key.toLowerCase()) {
    case "m": actionMoveBtn.click(); break;
    case "b": actionBuildBtn.click(); break;
    case "h": actionBuildHouseBtn.click(); break;
    case "w": actionBuildWallBtn.click(); break;
    case "d": actionDefendBtn.click(); break;
  }
});

canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  const rect = canvas.getBoundingClientRect();
  const mx = e.clientX - rect.left;
  const my = e.clientY - rect.top;
  const world = screenToWorld(e.clientX, e.clientY);

  const zoomFactor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
  view.scale = Math.min(20, Math.max(0.05, view.scale * zoomFactor));

  view.offsetX = mx - world.x * view.scale;
  view.offsetY = my - world.y * view.scale;

  render();
}, { passive: false });

window.addEventListener("resize", () => {
  resizeCanvas();
  render();
});

// ---------- Init ----------
if (loadMapFromStorage()) {
  resetView();
  updateHud();
  render();
} else {
  resizeCanvas();
}
