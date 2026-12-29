"use strict";

// ---------- Elements ----------
const phases = {
  select: document.getElementById("select-phase"),
  adjust: document.getElementById("adjust-phase"),
  view: document.getElementById("view-phase"),
};

const mapSelect = document.getElementById("map-select");
const loadMapBtn = document.getElementById("load-map-btn");
const mapFileInput = document.getElementById("map-file-input");
const loadSaveBtn = document.getElementById("load-save-btn");
const saveFileInput = document.getElementById("save-file-input");
const selectStatus = document.getElementById("select-status");

const tileSizeInput = document.getElementById("tile-size");
const tileSizeVal = document.getElementById("tile-size-val");
const waterThresholdInput = document.getElementById("water-threshold");
const waterThresholdVal = document.getElementById("water-threshold-val");
const previewCanvas = document.getElementById("preview-canvas");
const previewCtx = previewCanvas.getContext("2d");
const commitBtn = document.getElementById("commit-btn");
const backToSelectBtn = document.getElementById("back-to-select-btn");

const viewCanvas = document.getElementById("view-canvas");
const viewCtx = viewCanvas.getContext("2d");
const editAgainBtn = document.getElementById("edit-again-btn");
const centerViewBtn = document.getElementById("center-view-btn");
const saveMapBtn = document.getElementById("save-map-btn");
const playMapBtn = document.getElementById("play-map-btn");

const paintToggleBtn = document.getElementById("paint-toggle-btn");
const paintControls = document.getElementById("paint-controls");
const paintValueRadios = document.querySelectorAll('input[name="paint-value"]');
const paintBrushSizeInput = document.getElementById("paint-brush-size");
const paintBrushSizeVal = document.getElementById("paint-brush-size-val");

const unitTypeRadios = document.querySelectorAll('input[name="unit-type"]');
const unitScaleInput = document.getElementById("unit-scale");
const unitScaleVal = document.getElementById("unit-scale-val");
const commitScaleBtn = document.getElementById("commit-scale-btn");
const readjustScaleBtn = document.getElementById("readjust-scale-btn");
const scaleStatus = document.getElementById("scale-status");

// ---------- State ----------
let sourceImage = null;   // HTMLImageElement, natural-resolution source
let imgWidth = 0;
let imgHeight = 0;
let pixelData = null;     // Uint8ClampedArray from getImageData

let committedGrid = null; // { cells, cols, rows, tileWorldSize, bitmap? }

const view = {
  offsetX: 0,
  offsetY: 0,
  scale: 1,
  dragging: false,
  lastX: 0,
  lastY: 0,
};

// Unit radii are expressed in abstract "world units" (the game's floating-point
// coordinate space). unitsPerTile calibrates how many of those fit across one
// tile, which determines how big a unit renders relative to the terrain.
const UNIT_TYPES = {
  basic: { label: "Basic", radius: 3, fill: "#e8b93a", outline: "#7a5c12" },
  house: { label: "House", radius: 5, fill: "#c0392b", outline: "#6e1d13" },
};

let unitsPerTile = 12;
let committedUnitsPerTile = null; // locked once "Commit Scale" is clicked

const unitMarker = {
  type: "basic",
  worldX: 0,
  worldY: 0,
  dragging: false,
};

// ---------- Paint state ----------
let paintMode = false;
let paintValue = 0; // 0 = land, 1 = water
let paintBrushSize = 3; // radius in tiles
let painting = false; // mouse currently held down while paintMode is active
let paintHover = null; // { x, y } world coords - last hovered point, for the brush preview

// ---------- Phase switching ----------
function setPhase(name) {
  for (const key of Object.keys(phases)) {
    phases[key].classList.toggle("active", key === name);
  }
}

// ---------- Select phase ----------
async function populateMapList() {
  try {
    const res = await fetch("maps/manifest.json");
    if (!res.ok) throw new Error("manifest fetch failed");
    const files = await res.json();
    mapSelect.innerHTML = "";
    if (!Array.isArray(files) || files.length === 0) {
      const opt = document.createElement("option");
      opt.textContent = "(no maps listed in maps/manifest.json)";
      opt.disabled = true;
      mapSelect.appendChild(opt);
      mapSelect.disabled = true;
      loadMapBtn.disabled = true;
      selectStatus.textContent = "Add PNGs to the maps/ folder and list their filenames in maps/manifest.json, or use the file picker below.";
      return;
    }
    for (const file of files) {
      const opt = document.createElement("option");
      opt.value = file;
      opt.textContent = file;
      mapSelect.appendChild(opt);
    }
    mapSelect.disabled = false;
    loadMapBtn.disabled = false;
    selectStatus.textContent = "";
  } catch (err) {
    mapSelect.innerHTML = "";
    mapSelect.disabled = true;
    loadMapBtn.disabled = true;
    selectStatus.textContent = "Could not read maps/manifest.json (this can happen when opening the page directly from disk). Use the file picker below instead.";
  }
}

function loadImageFromSrc(src) {
  selectStatus.textContent = "Loading...";
  const img = new Image();
  img.onload = () => {
    onImageLoaded(img);
    selectStatus.textContent = "";
  };
  img.onerror = () => {
    selectStatus.textContent = "Failed to load image.";
  };
  img.src = src;
}

loadMapBtn.addEventListener("click", () => {
  const file = mapSelect.value;
  if (!file) return;
  loadImageFromSrc(`maps/${file}`);
});

mapFileInput.addEventListener("change", () => {
  const file = mapFileInput.files[0];
  if (!file) return;
  const url = URL.createObjectURL(file);
  loadImageFromSrc(url);
});

function onImageLoaded(img) {
  sourceImage = img;
  imgWidth = img.naturalWidth;
  imgHeight = img.naturalHeight;

  const offscreen = document.createElement("canvas");
  offscreen.width = imgWidth;
  offscreen.height = imgHeight;
  const offCtx = offscreen.getContext("2d");
  offCtx.drawImage(img, 0, 0);
  pixelData = offCtx.getImageData(0, 0, imgWidth, imgHeight).data;

  setPhase("adjust");
  syncSliderLabels();
  renderPreview();
}

// ---------- Adjust phase ----------
function syncSliderLabels() {
  tileSizeVal.textContent = tileSizeInput.value;
  waterThresholdVal.textContent = waterThresholdInput.value;
}

function classifyGrid(tileSize, threshold) {
  const cols = Math.ceil(imgWidth / tileSize);
  const rows = Math.ceil(imgHeight / tileSize);
  const cells = new Uint8Array(cols * rows); // 1 = water, 0 = land

  for (let ty = 0; ty < rows; ty++) {
    const yStart = ty * tileSize;
    const yEnd = Math.min(yStart + tileSize, imgHeight);
    for (let tx = 0; tx < cols; tx++) {
      const xStart = tx * tileSize;
      const xEnd = Math.min(xStart + tileSize, imgWidth);

      let rSum = 0, gSum = 0, bSum = 0, count = 0;
      for (let y = yStart; y < yEnd; y++) {
        let idx = (y * imgWidth + xStart) * 4;
        for (let x = xStart; x < xEnd; x++) {
          rSum += pixelData[idx];
          gSum += pixelData[idx + 1];
          bSum += pixelData[idx + 2];
          idx += 4;
          count++;
        }
      }
      const rAvg = rSum / count;
      const gAvg = gSum / count;
      const bAvg = bSum / count;
      // Water tends to be blue-dominant relative to red/green.
      const score = bAvg - (rAvg + gAvg) / 2;
      cells[ty * cols + tx] = score > threshold ? 1 : 0;
    }
  }

  return { cells, cols, rows, tileSize };
}

function renderPreview() {
  if (!sourceImage) return;

  const maxDisplayWidth = 800;
  const displayScale = Math.min(1, maxDisplayWidth / imgWidth);
  previewCanvas.width = Math.round(imgWidth * displayScale);
  previewCanvas.height = Math.round(imgHeight * displayScale);

  previewCtx.clearRect(0, 0, previewCanvas.width, previewCanvas.height);
  previewCtx.filter = "brightness(0.5)";
  previewCtx.drawImage(sourceImage, 0, 0, previewCanvas.width, previewCanvas.height);
  previewCtx.filter = "none";

  const tileSize = parseInt(tileSizeInput.value, 10);
  const threshold = parseInt(waterThresholdInput.value, 10);
  const grid = classifyGrid(tileSize, threshold);

  const overlay = buildCellBitmap(grid, (v) =>
    v === 1 ? [40, 120, 255, 140] : [50, 160, 80, 140]
  );
  previewCtx.imageSmoothingEnabled = false;
  previewCtx.drawImage(overlay, 0, 0, previewCanvas.width, previewCanvas.height);

  previewCanvas._lastGrid = grid;
}

tileSizeInput.addEventListener("input", () => {
  syncSliderLabels();
  renderPreview();
});
waterThresholdInput.addEventListener("input", () => {
  syncSliderLabels();
  renderPreview();
});

backToSelectBtn.addEventListener("click", () => {
  setPhase("select");
});

commitBtn.addEventListener("click", () => {
  const grid = previewCanvas._lastGrid;
  if (!grid) return;
  committedGrid = {
    cells: grid.cells,
    cols: grid.cols,
    rows: grid.rows,
    tileWorldSize: WORLD_TILE_SIZE,
  };
  centerUnitMarker();
  setPhase("view");
  resetView();
  renderView();
});

// ---------- View phase ----------
function resizeViewCanvas() {
  const rect = viewCanvas.getBoundingClientRect();
  viewCanvas.width = Math.round(rect.width || 800);
  viewCanvas.height = Math.round(rect.height || 500);
}

function resetView() {
  resizeViewCanvas();
  if (!committedGrid) return;
  const worldWidth = committedGrid.cols * committedGrid.tileWorldSize;
  const worldHeight = committedGrid.rows * committedGrid.tileWorldSize;
  const fitScale = Math.min(
    viewCanvas.width / worldWidth,
    viewCanvas.height / worldHeight
  ) * 0.95;
  view.scale = fitScale > 0 ? fitScale : 1;
  view.offsetX = (viewCanvas.width - worldWidth * view.scale) / 2;
  view.offsetY = (viewCanvas.height - worldHeight * view.scale) / 2;
}

function centerUnitMarker() {
  if (!committedGrid) return;
  unitMarker.worldX = (committedGrid.cols * committedGrid.tileWorldSize) / 2;
  unitMarker.worldY = (committedGrid.rows * committedGrid.tileWorldSize) / 2;
}

function screenToWorld(clientX, clientY) {
  const rect = viewCanvas.getBoundingClientRect();
  const mx = clientX - rect.left;
  const my = clientY - rect.top;
  return {
    x: (mx - view.offsetX) / view.scale,
    y: (my - view.offsetY) / view.scale,
  };
}

function unitRenderRadius() {
  if (!committedGrid) return 0;
  const def = UNIT_TYPES[unitMarker.type];
  return def.radius * (committedGrid.tileWorldSize / unitsPerTile);
}

function buildViewBitmap(grid) {
  return buildCellBitmap(grid, (v) => (v === 1 ? [42, 111, 214, 255] : [58, 143, 74, 255]));
}

function renderView() {
  if (!committedGrid) return;
  if (!committedGrid.bitmap) {
    committedGrid.bitmap = buildViewBitmap(committedGrid);
  }

  viewCtx.setTransform(1, 0, 0, 1, 0, 0);
  viewCtx.clearRect(0, 0, viewCanvas.width, viewCanvas.height);
  viewCtx.fillStyle = "#000";
  viewCtx.fillRect(0, 0, viewCanvas.width, viewCanvas.height);

  viewCtx.save();
  viewCtx.translate(view.offsetX, view.offsetY);
  viewCtx.scale(view.scale, view.scale);
  viewCtx.imageSmoothingEnabled = false;

  const { cols, rows, tileWorldSize, bitmap } = committedGrid;
  viewCtx.drawImage(bitmap, 0, 0, cols * tileWorldSize, rows * tileWorldSize);

  if (!paintMode) {
    const def = UNIT_TYPES[unitMarker.type];
    const r = unitRenderRadius();
    viewCtx.beginPath();
    viewCtx.arc(unitMarker.worldX, unitMarker.worldY, r, 0, Math.PI * 2);
    viewCtx.fillStyle = def.fill;
    viewCtx.fill();
    viewCtx.lineWidth = Math.max(0.4, r * 0.12);
    viewCtx.strokeStyle = def.outline;
    viewCtx.stroke();
  }

  if (paintMode && paintHover) {
    const brushWorldRadius = paintBrushSize * tileWorldSize;
    viewCtx.beginPath();
    viewCtx.arc(paintHover.x, paintHover.y, brushWorldRadius, 0, Math.PI * 2);
    viewCtx.setLineDash([tileWorldSize * 0.3, tileWorldSize * 0.2]);
    viewCtx.lineWidth = Math.max(0.4, tileWorldSize * 0.06);
    viewCtx.strokeStyle = paintValue === 1 ? "rgba(80, 150, 255, 0.9)" : "rgba(100, 220, 120, 0.9)";
    viewCtx.stroke();
    viewCtx.setLineDash([]);
  }

  viewCtx.restore();
}

// Paints within paintBrushSize tiles (radius, circular) of the given world
// point directly into both the cells array and the small view bitmap, so
// there's no need to rebuild the whole bitmap on every stroke update.
function paintAt(worldX, worldY) {
  if (!committedGrid) return;
  const { cols, rows, tileWorldSize, cells } = committedGrid;
  if (!committedGrid.bitmap) {
    committedGrid.bitmap = buildViewBitmap(committedGrid);
  }
  const bitmapCtx = committedGrid.bitmap.getContext("2d");
  const fillColor = paintValue === 1 ? "rgb(42, 111, 214)" : "rgb(58, 143, 74)";

  const centerTx = Math.floor(worldX / tileWorldSize);
  const centerTy = Math.floor(worldY / tileWorldSize);
  const radius = paintBrushSize;
  let changed = false;

  bitmapCtx.fillStyle = fillColor;
  for (let ty = centerTy - radius + 1; ty <= centerTy + radius - 1; ty++) {
    if (ty < 0 || ty >= rows) continue;
    for (let tx = centerTx - radius + 1; tx <= centerTx + radius - 1; tx++) {
      if (tx < 0 || tx >= cols) continue;
      const dx = tx - centerTx;
      const dy = ty - centerTy;
      if (dx * dx + dy * dy >= radius * radius) continue;

      const idx = ty * cols + tx;
      if (cells[idx] === paintValue) continue;
      cells[idx] = paintValue;
      bitmapCtx.fillRect(tx, ty, 1, 1);
      changed = true;
    }
  }

  if (changed) renderView();
}

viewCanvas.addEventListener("mousedown", (e) => {
  const { x, y } = screenToWorld(e.clientX, e.clientY);

  if (paintMode) {
    painting = true;
    paintAt(x, y);
    viewCanvas.classList.add("dragging");
    return;
  }

  const dx = x - unitMarker.worldX;
  const dy = y - unitMarker.worldY;
  const grabRadius = Math.max(unitRenderRadius(), 4) + 2;

  if (committedGrid && dx * dx + dy * dy <= grabRadius * grabRadius) {
    unitMarker.dragging = true;
    viewCanvas.classList.add("dragging");
    return;
  }

  view.dragging = true;
  view.lastX = e.clientX;
  view.lastY = e.clientY;
  viewCanvas.classList.add("dragging");
});

window.addEventListener("mousemove", (e) => {
  if (paintMode) {
    if (!committedGrid) return;
    paintHover = screenToWorld(e.clientX, e.clientY);
    if (painting) {
      paintAt(paintHover.x, paintHover.y);
    } else {
      renderView();
    }
    return;
  }

  if (unitMarker.dragging) {
    const { x, y } = screenToWorld(e.clientX, e.clientY);
    unitMarker.worldX = x;
    unitMarker.worldY = y;
    renderView();
    return;
  }
  if (!view.dragging) return;
  view.offsetX += e.clientX - view.lastX;
  view.offsetY += e.clientY - view.lastY;
  view.lastX = e.clientX;
  view.lastY = e.clientY;
  renderView();
});

window.addEventListener("mouseup", () => {
  painting = false;
  view.dragging = false;
  unitMarker.dragging = false;
  viewCanvas.classList.remove("dragging");
});

viewCanvas.addEventListener("mouseleave", () => {
  if (paintMode) {
    paintHover = null;
    renderView();
  }
});

viewCanvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  const rect = viewCanvas.getBoundingClientRect();
  const mx = e.clientX - rect.left;
  const my = e.clientY - rect.top;
  const { x: worldX, y: worldY } = screenToWorld(e.clientX, e.clientY);

  const zoomFactor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
  view.scale = Math.min(20, Math.max(0.05, view.scale * zoomFactor));

  view.offsetX = mx - worldX * view.scale;
  view.offsetY = my - worldY * view.scale;

  renderView();
}, { passive: false });

window.addEventListener("resize", () => {
  if (phases.view.classList.contains("active")) {
    resizeViewCanvas();
    renderView();
  }
});

editAgainBtn.addEventListener("click", () => {
  setPhase("adjust");
  renderPreview();
});

centerViewBtn.addEventListener("click", () => {
  resetView();
  renderView();
});

// ---------- Paint terrain ----------
paintToggleBtn.addEventListener("click", () => {
  paintMode = !paintMode;
  paintToggleBtn.textContent = paintMode ? "Stop Painting" : "Paint Map";
  paintToggleBtn.classList.toggle("primary", paintMode);
  paintControls.hidden = !paintMode;
  if (!paintMode) {
    painting = false;
    paintHover = null;
  }
  renderView();
});

for (const radio of paintValueRadios) {
  radio.addEventListener("change", () => {
    if (radio.checked) paintValue = radio.value === "water" ? 1 : 0;
  });
}

paintBrushSizeInput.addEventListener("input", () => {
  paintBrushSize = parseInt(paintBrushSizeInput.value, 10);
  paintBrushSizeVal.textContent = paintBrushSizeInput.value;
  renderView();
});
paintBrushSizeVal.textContent = paintBrushSizeInput.value;

// ---------- Unit scale calibration ----------
unitScaleInput.addEventListener("input", () => {
  unitsPerTile = parseInt(unitScaleInput.value, 10);
  unitScaleVal.textContent = unitScaleInput.value;
  renderView();
});
unitScaleVal.textContent = unitScaleInput.value;

for (const radio of unitTypeRadios) {
  radio.addEventListener("change", () => {
    if (radio.checked) {
      unitMarker.type = radio.value;
      renderView();
    }
  });
}

commitScaleBtn.addEventListener("click", () => {
  committedUnitsPerTile = unitsPerTile;
  unitScaleInput.disabled = true;
  commitScaleBtn.hidden = true;
  readjustScaleBtn.hidden = false;
  scaleStatus.textContent = `Scale locked: ${committedUnitsPerTile} world units per tile.`;
});

readjustScaleBtn.addEventListener("click", () => {
  unitScaleInput.disabled = false;
  commitScaleBtn.hidden = false;
  readjustScaleBtn.hidden = true;
  scaleStatus.textContent = "";
});

// ---------- Save / load .slowmarch files ----------
async function saveMapFile() {
  if (!committedGrid) return;
  const json = serializeMap(committedGrid, unitsPerTile);

  if (window.showSaveFilePicker) {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: "map.slowmarch",
        types: [{
          description: "Slow March Map",
          accept: { "application/json": [".slowmarch"] },
        }],
      });
      const writable = await handle.createWritable();
      await writable.write(json);
      await writable.close();
    } catch (err) {
      if (err.name !== "AbortError") {
        console.error(err);
        alert("Failed to save map: " + err.message);
      }
    }
    return;
  }

  // Fallback for browsers without the File System Access API.
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "map.slowmarch";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function openLoadedMap({ grid, unitsPerTile: loadedUnitsPerTile }) {
  committedGrid = grid;

  unitsPerTile = loadedUnitsPerTile;
  committedUnitsPerTile = loadedUnitsPerTile;
  unitScaleInput.value = String(unitsPerTile);
  unitScaleVal.textContent = unitScaleInput.value;
  unitScaleInput.disabled = true;
  commitScaleBtn.hidden = true;
  readjustScaleBtn.hidden = false;
  scaleStatus.textContent = `Scale locked: ${committedUnitsPerTile} world units per tile.`;

  centerUnitMarker();
  setPhase("view");
  resetView();
  renderView();
}

async function loadMapFile() {
  if (window.showOpenFilePicker) {
    try {
      const [handle] = await window.showOpenFilePicker({
        types: [{
          description: "Slow March Map",
          accept: { "application/json": [".slowmarch", ".battdle"] },
        }],
      });
      const file = await handle.getFile();
      const text = await file.text();
      openLoadedMap(deserializeMap(text));
    } catch (err) {
      if (err.name !== "AbortError") {
        console.error(err);
        selectStatus.textContent = "Failed to load map: " + err.message;
      }
    }
    return;
  }
  saveFileInput.click();
}

saveFileInput.addEventListener("change", () => {
  const file = saveFileInput.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      openLoadedMap(deserializeMap(reader.result));
    } catch (err) {
      selectStatus.textContent = "Failed to load map: " + err.message;
    }
  };
  reader.readAsText(file);
  saveFileInput.value = "";
});

loadSaveBtn.addEventListener("click", loadMapFile);
saveMapBtn.addEventListener("click", saveMapFile);

playMapBtn.addEventListener("click", () => {
  if (!committedGrid) return;
  const json = serializeMap(committedGrid, unitsPerTile);
  sessionStorage.setItem("slowmarch-play-map", json);
  window.location.href = "play.html";
});

// ---------- Init ----------
populateMapList();
