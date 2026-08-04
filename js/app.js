// --- APP CONSTANTS & BOUNDS ---
const FIRCREST_CENTER = [47.228, -122.508];

// Accurate approximate polygon defining Fircrest City Limits [Lng, Lat]
const FIRCREST_POLYGON_COORDS = [
  [
    [-122.5310, 47.2435], // NW Corner (19th & Mildred/67th)
    [-122.4855, 47.2435], // NE Corner (19th & Orchard)
    [-122.4855, 47.2130], // SE Corner (Down Orchard to 44th/Hwy 16)
    [-122.5080, 47.2130], // South Edge
    [-122.5180, 47.2170], // Following Hwy 16 Curve
    [-122.5310, 47.2200], // SW Corner
    [-122.5310, 47.2435]  // Back to NW
  ]
];

// Create Turf Feature for boundary calculations
const fircrestFeature = turf.polygon(FIRCREST_POLYGON_COORDS);

// Step size speeds for simulator (lat/lng step fractions)
const SPEEDS = {
  LOW: 0.0002, // Tiny walk
  MED: 0.0008, // Fast jog
  HIGH: 0.0020 // Vehicle sprint
};

// --- APPLICATION STATE ---
let state = {
  playerPosition: [...FIRCREST_CENTER],
  stepSize: 'MED',
  exploreGrid: [], // Array of sector objects
  poiPoints: [],   // Array of custom POI objects
  routes: [],      // Array of custom routes
  activeRoutePoints: [], // Points for route currently being plotted
  routeLayer: null,      // Active Leaflet polyline
  isDrawingRoute: false,
  interactionMode: 'poi', // 'poi' or 'route'
  fogVisible: true,
  trackVisible: true,
  trackPath: [],         // History of coordinates player has walked
  trackPolyline: null,   // Polyline displaying dynamic trail
  isPaneCollapsed: false // Mobile layout state
};

// Pre-configured Landmark Achievements to trigger "Discovery Unlocked!"
const PRESET_LANDMARKS = [
  { name: "Fircrest Community Pool & Center", lat: 47.2224, lng: -122.4893, discovered: false, icon: "🏊‍♂️" },
  { name: "Roy H. Murphy Community Center", lat: 47.2218, lng: -122.4890, discovered: false, icon: "🏢" },
  { name: "Masko Park", lat: 47.2141, lng: -122.4831, discovered: false, icon: "🌳" },
  { name: "Fircrest Golf Club House", lat: 47.2291, lng: -122.4912, discovered: false, icon: "⛳" },
  { name: "Whittier Park", lat: 47.2201, lng: -122.5022, discovered: false, icon: "🌲" },
  { name: "Gene's Place / Center Street", lat: 47.2325, lng: -122.4815, discovered: false, icon: "🍔" }
];

// --- INITIALIZATION ---
let map, playerMarker, fogLayerGroup, staticLandmarkLayer;
let pendingPoiCoords = null; // Temp holder for modal

document.addEventListener("DOMContentLoaded", () => {
  initMap();
  loadSavedData();
  generateExploreGrid();
  updateFogOfWar(true); // Initial state check
  setupKeyboardControls();
});

function initMap() {
  // Create map locked to Fircrest bounds
  const bbox = turf.bbox(fircrestFeature); // [minX, minY, maxX, maxY]
  map = L.map('map', {
    zoomControl: false,
    maxBounds: [
      [bbox[1] - 0.01, bbox[0] - 0.01], // SouthWest [Lat, Lng]
      [bbox[3] + 0.01, bbox[2] + 0.01]  // NorthEast [Lat, Lng]
    ],
    minZoom: 13,
    maxZoom: 18
  }).setView(FIRCREST_CENTER, 15);

  // Standard light styled tiles for a normal map look
  L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
  }).addTo(map);

  // Draw the Official Fircrest City Limits Outline
  L.geoJSON(fircrestFeature, {
    style: {
      color: '#f59e0b', // Amber / Gold
      weight: 3,
      fill: false,
      dashArray: '8, 8',
      opacity: 0.8
    },
    interactive: false
  }).addTo(map);

  // Layer Group for Fog rectangles
  fogLayerGroup = L.layerGroup().addTo(map);

  // Layer Group for Preset Landmarks
  staticLandmarkLayer = L.layerGroup().addTo(map);

  // Add Custom Custom Player Icon pulsing
  const playerIcon = L.divIcon({
    className: 'player-pulse',
    html: '<div class="w-3 h-3 bg-emerald-400 border border-white rounded-full"></div>',
    iconSize: [12, 12],
    iconAnchor: [6, 6]
  });

  playerMarker = L.marker(state.playerPosition, { icon: playerIcon }).addTo(map);

  // Initialize Tracking Polyline
  state.trackPolyline = L.polyline([], {
    color: '#10b981',
    weight: 3,
    opacity: 0.7,
    dashArray: '5, 8'
  }).addTo(map);

  // Plot Preset Landmarks
  renderPresetLandmarks();

  // Map Click Event Handlers
  map.on('dblclick', handleMapDoubleClick);
  map.on('click', handleMapSingleClick);
}

// --- TAB CONTROLLER ---
function switchTab(tab) {
  const navBtn = document.getElementById('tab-nav');
  const poiBtn = document.getElementById('tab-poi');
  const navPanel = document.getElementById('panel-nav');
  const poiPanel = document.getElementById('panel-poi');

  // Auto-expand pane if it was collapsed on mobile
  if (state.isPaneCollapsed) {
    toggleMobilePane();
  }

  if (tab === 'nav') {
    navBtn.className = "flex-1 py-3 text-xs font-bold uppercase tracking-wider border-b-2 border-emerald-500 text-emerald-400 flex items-center justify-center gap-2";
    poiBtn.className = "flex-1 py-3 text-xs font-bold uppercase tracking-wider border-b-2 border-transparent text-slate-400 hover:text-slate-200 flex items-center justify-center gap-2";
    navPanel.classList.remove('hidden');
    poiPanel.classList.add('hidden');
  } else {
    poiBtn.className = "flex-1 py-3 text-xs font-bold uppercase tracking-wider border-b-2 border-cyan-400 text-cyan-400 flex items-center justify-center gap-2";
    navBtn.className = "flex-1 py-3 text-xs font-bold uppercase tracking-wider border-b-2 border-transparent text-slate-400 hover:text-slate-200 flex items-center justify-center gap-2";
    poiPanel.classList.remove('hidden');
    navPanel.classList.add('hidden');
  }
}

// --- FOG OF WAR ENGINE ---
// Generate uniform grids covering Fircrest boundary
function generateExploreGrid() {
  state.exploreGrid = [];

  const bbox = turf.bbox(fircrestFeature);
  // Generate a grid of squares (0.15km / 150m wide) covering the bounding box
  const grid = turf.squareGrid(bbox, 0.15, {units: 'kilometers'});

  let index = 0;
  // Filter out grid squares that fall completely outside Fircrest city limits
  turf.featureEach(grid, function (currentFeature) {
    if (turf.booleanIntersects(currentFeature, fircrestFeature)) {
      // Extract bounds for Leaflet from the Turf geometry [Lng, Lat]
      const coords = currentFeature.geometry.coordinates[0];
      const sw = [coords[0][1], coords[0][0]]; // [Lat, Lng]
      const ne = [coords[2][1], coords[2][0]]; // [Lat, Lng]

      state.exploreGrid.push({
        id: `grid-${index++}`,
        bounds: [sw, ne],
        center: [(sw[0]+ne[0])/2, (sw[1]+ne[1])/2],
        discovered: false,
        feature: currentFeature, // Save Turf feature for rendering
        polyObject: null
      });
    }
  });
}

// Evaluate proximity & clear fog
function updateFogOfWar(forceDrawAll = false) {
  const pLat = state.playerPosition[0];
  const pLng = state.playerPosition[1];
  let newlyDiscovered = false;

  // Keep user coordinate track updated
  if (state.trackPath.length === 0 ||
      state.trackPath[state.trackPath.length - 1][0] !== pLat ||
      state.trackPath[state.trackPath.length - 1][1] !== pLng) {
    state.trackPath.push([...state.playerPosition]);
    if (state.trackVisible) {
      state.trackPolyline.setLatLngs(state.trackPath);
    }
  }

  // Check sectors for discovery
  state.exploreGrid.forEach(sector => {
    // Simple bounding box check
    const [[s, w], [n, e]] = sector.bounds;
    if (!sector.discovered) {
      if (pLat >= s && pLat <= n && pLng >= w && pLng <= e) {
        sector.discovered = true;
        newlyDiscovered = true;
      }
    }
  });

  // Redraw / update styles of all polygons in map layer
  if (newlyDiscovered || forceDrawAll) {
    drawFogGrid();
    calculateExplorePercentage();
    checkLandmarkDiscovery();
  }
}

// Render the grid polygons onto Leaflet Map
function drawFogGrid() {
  // Clear current visual fog layer representation
  fogLayerGroup.clearLayers();

  if (!state.fogVisible) return; // Hidden completely if toggled off

  state.exploreGrid.forEach(sector => {
    if (!sector.discovered) {
      // Unexplored: Dark translucent polygon representing "Fog"
      // We use GeoJSON directly from Turf to perfectly align with the filtered grid
      const poly = L.geoJSON(sector.feature, {
        style: {
          color: '#312e81',      // Dark Indigo outline
          weight: 0.5,
          fillColor: '#0f172a',  // Dark Slate / Indigo fill
          fillOpacity: 0.88
        },
        interactive: false      // Let clicks pass through to map
      }).addTo(fogLayerGroup);
      sector.polyObject = poly;
    } else {
      // Explored: Very thin glowing boundary signifying safe territory
      const poly = L.geoJSON(sector.feature, {
        style: {
          color: '#10b981',      // Emerald green thin line
          weight: 0.25,
          fillColor: 'transparent',
          fillOpacity: 0
        },
        interactive: false
      }).addTo(fogLayerGroup);
      sector.polyObject = poly;
    }
  });
}

// Calculate percent of explored sectors
function calculateExplorePercentage() {
  const total = state.exploreGrid.length;
  if (total === 0) return;
  const explored = state.exploreGrid.filter(s => s.discovered).length;
  const pct = (explored / total) * 100;

  document.getElementById('explored-percentage').innerText = pct.toFixed(2) + "%";
  document.getElementById('explored-progress-bar').style.width = pct + "%";
}

// Check if player entered a Landmark radius (Achievement System)
function checkLandmarkDiscovery() {
  PRESET_LANDMARKS.forEach(lm => {
    if (!lm.discovered) {
      // Distance approximation
      const dist = getDistance(state.playerPosition, [lm.lat, lm.lng]);
      if (dist < 150) { // inside 150 meters trigger achievement
        lm.discovered = true;
        triggerDiscoveryNotification(lm);
        renderPresetLandmarks(); // Update markers (to display discovered version)
      }
    }
  });
}

// Renders visual markers representing static preset achievements inside Fircrest
function renderPresetLandmarks() {
  staticLandmarkLayer.clearLayers();

  PRESET_LANDMARKS.forEach(lm => {
    const color = lm.discovered ? '#10b981' : '#64748b';
    const opacity = lm.discovered ? 1.0 : 0.45;

    // Simple Circle Marker representing landmark
    const marker = L.circleMarker([lm.lat, lm.lng], {
      radius: 8,
      color: color,
      fillColor: color,
      fillOpacity: opacity * 0.6,
      weight: 2
    }).addTo(staticLandmarkLayer);

    marker.bindPopup(`
      <div class="p-1 text-slate-100 bg-slate-950 rounded border border-slate-800" style="min-width: 140px;">
        <div class="flex items-center gap-1.5 font-bold text-xs">
          <span>${lm.icon}</span>
          <span>${lm.name}</span>
        </div>
        <div class="text-[10px] mt-1 ${lm.discovered ? 'text-emerald-400 font-bold' : 'text-slate-400'}">
          ${lm.discovered ? '✓ LANDMARK DISCOVERED' : '🔒 UNDISCOVERED LANDMARK'}
        </div>
      </div>
    `, { closeButton: false, className: 'custom-popup-theme' });
  });
}

// Trigger on-screen banner for achievements
function triggerDiscoveryNotification(lm) {
  const toast = document.getElementById('toast');
  const msg = document.getElementById('toast-message');
  msg.innerText = `You entered the bounds of "${lm.name}" ${lm.icon}!`;

  toast.classList.remove('scale-0', 'pointer-events-none');
  toast.classList.add('scale-100');

  // Hide after 4 seconds
  setTimeout(() => {
    toast.classList.remove('scale-100');
    toast.classList.add('scale-0', 'pointer-events-none');
  }, 4500);
}

// Helper: Approximate distance in meters between two lat/lng positions
function getDistance(pos1, pos2) {
  const R = 6371e3; // metres
  const phi1 = pos1[0] * Math.PI/180;
  const phi2 = pos2[0] * Math.PI/180;
  const deltaPhi = (pos2[0]-pos1[0]) * Math.PI/180;
  const deltaLambda = (pos2[1]-pos1[1]) * Math.PI/180;

  const a = Math.sin(deltaPhi/2) * Math.sin(deltaPhi/2) +
            Math.cos(phi1) * Math.cos(phi2) *
            Math.sin(deltaLambda/2) * Math.sin(deltaLambda/2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));

  return R * c; // in meters
}

// --- CONTROLLER & MOVEMENT SIMULATOR ---
function simulateMove(direction) {
  const step = SPEEDS[state.stepSize];
  let newLat = state.playerPosition[0];
  let newLng = state.playerPosition[1];

  switch(direction) {
    case 'UP': newLat += step; break;
    case 'DOWN': newLat -= step; break;
    case 'LEFT': newLng -= step; break;
    case 'RIGHT': newLng += step; break;
  }

  // Constrain player strictly within Fircrest boundary sandbox
  const targetPoint = turf.point([newLng, newLat]);
  if (turf.booleanPointInPolygon(targetPoint, fircrestFeature)) {
    state.playerPosition = [newLat, newLng];
    playerMarker.setLatLng(state.playerPosition);
    map.panTo(state.playerPosition);
    updateFogOfWar();
  } else {
    // Shaking effect or mini status indication when hitting boundary limits
    const status = document.getElementById('sim-status');
    if (status) {
      status.innerText = "City Limits Hit!";
      status.className = "inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-amber-500/10 text-amber-400 border border-amber-500/20 animate-pulse";
      setTimeout(() => {
        status.innerText = "Active";
        status.className = "inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20";
      }, 1500);
    }
  }
}

function setStep(speed) {
  state.stepSize = speed;
  document.getElementById('btn-step-low').className = "flex-1 py-1 text-[10px] rounded bg-slate-800 text-slate-400 hover:text-white font-mono uppercase tracking-wider";
  document.getElementById('btn-step-med').className = "flex-1 py-1 text-[10px] rounded bg-slate-800 text-slate-400 hover:text-white font-mono uppercase tracking-wider";
  document.getElementById('btn-step-high').className = "flex-1 py-1 text-[10px] rounded bg-slate-800 text-slate-400 hover:text-white font-mono uppercase tracking-wider";

  const activeBtn = document.getElementById(`btn-step-${speed.toLowerCase()}`);
  activeBtn.className = "flex-1 py-1 text-[10px] rounded bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 font-mono uppercase tracking-wider font-bold";

  const valText = document.getElementById('step-value');
  if (speed === 'LOW') valText.innerText = 'Fine Walk';
  if (speed === 'MED') valText.innerText = 'Fast Jog';
  if (speed === 'HIGH') valText.innerText = 'Sprinting';
}

function teleportTo(lat, lng) {
  state.playerPosition = [lat, lng];
  playerMarker.setLatLng(state.playerPosition);
  map.setView(state.playerPosition, 15);
  updateFogOfWar();
}

function setupKeyboardControls() {
  window.addEventListener("keydown", (e) => {
    // Prevent default scrolling on arrow keys inside browser wrapper
    if(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
      e.preventDefault();
    }

    if (e.key === "ArrowUp") simulateMove('UP');
    if (e.key === "ArrowDown") simulateMove('DOWN');
    if (e.key === "ArrowLeft") simulateMove('LEFT');
    if (e.key === "ArrowRight") simulateMove('RIGHT');
  });
}

// --- MAP LAYOUT UI FUNCTIONS ---
function mapZoomIn() { map.zoomIn(); }
function mapZoomOut() { map.zoomOut(); }

function toggleMobilePane() {
  state.isPaneCollapsed = !state.isPaneCollapsed;
  const collapser = document.getElementById('mobile-pane-collapser');
  if (state.isPaneCollapsed) {
    collapser.classList.remove('h-[45vh]');
    collapser.classList.add('h-0');
  } else {
    collapser.classList.remove('h-0');
    collapser.classList.add('h-[45vh]');
  }

  // Continuously invalidate size during CSS transition so map shifts smoothly
  // and keeps the player marker strictly centered in the available visible map area.
  const start = Date.now();
  const timer = setInterval(() => {
    map.invalidateSize({pan: false});
    if (Date.now() - start > 350) {
      clearInterval(timer);
      map.invalidateSize();
      map.panTo(state.playerPosition); // Final strict center
    }
  }, 16);
}

function hideHowToPlay() {
  const banner = document.getElementById('how-to-play-banner');
  banner.style.opacity = '0';
  setTimeout(() => { banner.style.display = 'none'; }, 300);
}

function toggleFogLayer() {
  state.fogVisible = !state.fogVisible;
  const btn = document.getElementById('btn-fog-toggle');
  if (state.fogVisible) {
    btn.className = "p-2.5 bg-slate-900 text-emerald-400 border border-slate-800 rounded-lg shadow-xl hover:bg-slate-800 transition flex items-center justify-center";
  } else {
    btn.className = "p-2.5 bg-slate-900 text-slate-500 border border-slate-800 rounded-lg shadow-xl hover:bg-slate-800 transition flex items-center justify-center";
  }
  drawFogGrid();
}

function toggleTrack() {
  state.trackVisible = !state.trackVisible;
  const btn = document.getElementById('btn-track-toggle');
  if (state.trackVisible) {
    btn.className = "p-2.5 bg-slate-900 text-emerald-400 border border-slate-800 rounded-lg shadow-xl hover:bg-slate-800 transition flex items-center justify-center";
    state.trackPolyline.setLatLngs(state.trackPath);
  } else {
    btn.className = "p-2.5 bg-slate-900 text-slate-500 border border-slate-800 rounded-lg shadow-xl hover:bg-slate-800 transition flex items-center justify-center";
    state.trackPolyline.setLatLngs([]);
  }
}

// Cheat to uncover all sectors
function revealAllFog() {
  state.exploreGrid.forEach(s => s.discovered = true);
  updateFogOfWar(true);
}

// Clear and start over
function resetFogOfWar() {
  generateExploreGrid();
  state.trackPath = [];
  state.trackPolyline.setLatLngs([]);
  PRESET_LANDMARKS.forEach(lm => lm.discovered = false);
  teleportTo(47.222, -122.490); // teleport to start center point
  renderPresetLandmarks();
  updateFogOfWar(true);
}

// --- POI & ROUTE DRAWING MODES ---
function setMode(mode) {
  state.interactionMode = mode;

  const pBtn = document.getElementById('btn-mode-poi');
  const rBtn = document.getElementById('btn-mode-route');
  const inst = document.getElementById('mode-instruction');

  if (mode === 'poi') {
    pBtn.className = "flex items-center justify-center gap-1.5 py-2 px-1 rounded-lg text-xs font-bold transition bg-cyan-500/20 text-cyan-400 border border-cyan-500/40";
    rBtn.className = "flex items-center justify-center gap-1.5 py-2 px-1 rounded-lg text-xs font-bold transition bg-slate-800 text-slate-400";
    inst.innerText = "Double click / tap holding anywhere inside explored sectors on the map to drop custom markers.";

    // Hide active route drafting panels
    clearCurrentRoute();
  } else {
    rBtn.className = "flex items-center justify-center gap-1.5 py-2 px-1 rounded-lg text-xs font-bold transition bg-emerald-500/20 text-emerald-400 border border-emerald-500/40";
    pBtn.className = "flex items-center justify-center gap-1.5 py-2 px-1 rounded-lg text-xs font-bold transition bg-slate-800 text-slate-400";
    inst.innerText = "Single click consecutive coordinates on the map to draft a customized hiking/walking path route.";

    state.isDrawingRoute = true;
    document.getElementById('route-panel').classList.remove('hidden');
  }
}

// Handle double clicks to create POIs
function handleMapDoubleClick(e) {
  if (state.interactionMode !== 'poi') return;

  const lat = e.latlng.lat;
  const lng = e.latlng.lng;

  // Check if coordinate clicked is in an already discovered area
  const clickedSector = state.exploreGrid.find(sector => {
    const [[s, w], [n, e]] = sector.bounds;
    return (lat >= s && lat <= n && lng >= w && lng <= e);
  });

  if (clickedSector && !clickedSector.discovered) {
    // Can't create markers inside Fog of War!
    alertFallbackMessage("Cannot place POIs inside unexplored territory. Walk there first!");
    return;
  }

  // Open Modal to enter name
  pendingPoiCoords = { lat, lng };
  document.getElementById('modal-poi-lat').innerText = lat.toFixed(5);
  document.getElementById('modal-poi-lng').innerText = lng.toFixed(5);

  const modal = document.getElementById('poi-modal');
  modal.classList.remove('opacity-0', 'pointer-events-none');
  modal.querySelector('div').classList.remove('scale-95');
}

function closePoiModal() {
  const modal = document.getElementById('poi-modal');
  modal.classList.add('opacity-0', 'pointer-events-none');
  modal.querySelector('div').classList.add('scale-95');
  document.getElementById('poi-form').reset();
  pendingPoiCoords = null;
}

function submitPOI(event) {
  event.preventDefault();
  if (!pendingPoiCoords) return;

  const name = document.getElementById('modal-poi-name').value;
  const tag = document.getElementById('modal-poi-tag').value;

  const newPoi = {
    id: 'poi-' + Date.now(),
    name,
    tag,
    lat: pendingPoiCoords.lat,
    lng: pendingPoiCoords.lng
  };

  state.poiPoints.push(newPoi);
  saveDataLocally();
  plotPoiMarkerOnMap(newPoi);
  renderPoisAndRoutesList();
  closePoiModal();
}

function plotPoiMarkerOnMap(poi) {
  // Determine emoji based on tag
  let emoji = "📍";
  if (poi.tag === 'scenic') emoji = "🏔️";
  if (poi.tag === 'recreation') emoji = "🏃‍♂️";
  if (poi.tag === 'favorite') emoji = "⭐";
  if (poi.tag === 'landmark') emoji = "🏢";

  const icon = L.divIcon({
    html: `<div class="text-xl filter drop-shadow-md cursor-pointer select-none">${emoji}</div>`,
    className: 'custom-poi-div',
    iconSize: [24, 24],
    iconAnchor: [12, 12]
  });

  const marker = L.marker([poi.lat, poi.lng], { icon: icon }).addTo(map);
  marker.bindPopup(`
    <div class="p-1.5 text-slate-100 bg-slate-950 border border-slate-800 rounded min-w-[130px]">
      <h4 class="font-bold text-xs text-white">${poi.name}</h4>
      <span class="text-[9px] uppercase tracking-wider text-cyan-400 font-mono font-semibold">${poi.tag}</span>
      <button onclick="deletePoi('${poi.id}')" class="block text-[10px] text-rose-400 hover:underline mt-2">Delete Point</button>
    </div>
  `, { closeButton: false });

  // Cache reference to marker object on state to allow clean deleting later
  poi.markerObject = marker;
}

function deletePoi(id) {
  const idx = state.poiPoints.findIndex(p => p.id === id);
  if (idx > -1) {
    const poi = state.poiPoints[idx];
    if (poi.markerObject) {
      map.removeLayer(poi.markerObject);
    }
    state.poiPoints.splice(idx, 1);
    saveDataLocally();
    renderPoisAndRoutesList();
  }
}

// Handle single clicks for Drawing Custom Routes
function handleMapSingleClick(e) {
  if (!state.isDrawingRoute) return;

  const coord = [e.latlng.lat, e.latlng.lng];
  state.activeRoutePoints.push(coord);

  // Render or update route lines
  if (state.routeLayer) {
    state.routeLayer.setLatLngs(state.activeRoutePoints);
  } else {
    state.routeLayer = L.polyline(state.activeRoutePoints, {
      color: '#38bdf8', // Neon cyan
      weight: 4,
      opacity: 0.95
    }).addTo(map);
  }

  // Update values
  document.getElementById('route-points-count').innerText = state.activeRoutePoints.length;
  calculateRouteDistance();
}

function calculateRouteDistance() {
  if (state.activeRoutePoints.length < 2) {
    document.getElementById('route-distance').innerText = "0.00 km";
    return;
  }
  // Sum up straight distances between each consecutive coordinates
  let sumMeters = 0;
  for (let i = 0; i < state.activeRoutePoints.length - 1; i++) {
    sumMeters += getDistance(state.activeRoutePoints[i], state.activeRoutePoints[i+1]);
  }
  const km = sumMeters / 1000;
  document.getElementById('route-distance').innerText = km.toFixed(2) + " km";
}

function clearCurrentRoute() {
  state.activeRoutePoints = [];
  if (state.routeLayer) {
    map.removeLayer(state.routeLayer);
    state.routeLayer = null;
  }
  document.getElementById('route-points-count').innerText = "0";
  document.getElementById('route-distance').innerText = "0.00 km";
}

function saveActiveRoute() {
  if (state.activeRoutePoints.length < 2) {
    alertFallbackMessage("Please add at least 2 points on the map to form a route!");
    return;
  }

  // Prompt name
  const name = prompt("Name your custom Fircrest route:", `Route #${state.routes.length + 1}`);
  if (!name) return;

  const newRoute = {
    id: 'route-' + Date.now(),
    name: name,
    coords: [...state.activeRoutePoints]
  };

  state.routes.push(newRoute);
  saveDataLocally();

  // Plot route permanently on map
  plotRouteOnMap(newRoute);

  // Clean active drafting lines
  clearCurrentRoute();
  renderPoisAndRoutesList();
}

function plotRouteOnMap(route) {
  const line = L.polyline(route.coords, {
    color: '#a855f7', // Cool purple for saved routes
    weight: 3.5,
    opacity: 0.8
  }).addTo(map);

  // Show popup info on route click
  line.bindPopup(`
    <div class="p-1 text-slate-100 bg-slate-950 border border-slate-800 rounded">
      <h4 class="font-bold text-xs text-white">${route.name}</h4>
      <button onclick="deleteRoute('${route.id}')" class="block text-[10px] text-rose-400 hover:underline mt-1.5">Delete Route</button>
    </div>
  `, { closeButton: false });

  route.lineObject = line;
}

function deleteRoute(id) {
  const idx = state.routes.findIndex(r => r.id === id);
  if (idx > -1) {
    const route = state.routes[idx];
    if (route.lineObject) {
      map.removeLayer(route.lineObject);
    }
    state.routes.splice(idx, 1);
    saveDataLocally();
    renderPoisAndRoutesList();
  }
}

// Renders the POI and Route Lists in Sidebar
function renderPoisAndRoutesList() {
  const container = document.getElementById('pois-container');
  const totalCount = state.poiPoints.length + state.routes.length;
  document.getElementById('poi-count').innerText = `${totalCount} item` + (totalCount !== 1 ? 's' : '');

  if (totalCount === 0) {
    container.innerHTML = `
      <div class="text-slate-500 text-xs text-center py-4 bg-slate-950/20 rounded-lg border border-dashed border-slate-800">
        No custom points or routes created yet. Double-click the map to add one!
      </div>
    `;
    return;
  }

  let html = '';

  // Render POIs
  state.poiPoints.forEach(poi => {
    let emoji = "📍";
    if (poi.tag === 'scenic') emoji = "🏔️";
    if (poi.tag === 'recreation') emoji = "🏃‍♂️";
    if (poi.tag === 'favorite') emoji = "⭐";
    if (poi.tag === 'landmark') emoji = "🏢";

    html += `
      <div class="bg-slate-950/50 border border-slate-800 rounded-lg p-2.5 flex items-center justify-between group">
        <div class="flex items-center gap-2 truncate">
          <span class="text-base">${emoji}</span>
          <div class="truncate">
            <h5 class="text-xs font-bold text-slate-200 truncate">${poi.name}</h5>
            <span class="text-[9px] font-mono text-slate-500 uppercase">${poi.tag}</span>
          </div>
        </div>
        <div class="flex items-center gap-1">
          <button onclick="teleportTo(${poi.lat}, ${poi.lng})" class="p-1 hover:bg-slate-800 text-slate-400 hover:text-white rounded" title="Teleport here">
            <svg xmlns="http://www.w3.org/2000/svg" class="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/><path stroke-linecap="round" stroke-linejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/></svg>
          </button>
          <button onclick="deletePoi('${poi.id}')" class="p-1 hover:bg-rose-950 text-slate-500 hover:text-rose-400 rounded" title="Delete Point">
            <svg xmlns="http://www.w3.org/2000/svg" class="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
          </button>
        </div>
      </div>
    `;
  });

  // Render Routes
  state.routes.forEach(route => {
    html += `
      <div class="bg-slate-950/50 border border-slate-800 rounded-lg p-2.5 flex items-center justify-between group">
        <div class="flex items-center gap-2 truncate">
          <span class="text-purple-400">
            <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M9 20l-5.447-2.724A1 1 0 013 16.382V5.618a1 1 0 011.447-.894L9 7m0 13l6-3m-6 3V7m6 10l4.553 2.276A1 1 0 0021 18.382V7.618a1 1 0 00-.553-.894L15 4m0 13V4m0 0L9 7"/></svg>
          </span>
          <div class="truncate">
            <h5 class="text-xs font-bold text-slate-200 truncate">${route.name}</h5>
            <span class="text-[9px] font-mono text-slate-500 uppercase">${route.coords.length} points plotted</span>
          </div>
        </div>
        <div class="flex items-center gap-1">
          <button onclick="teleportTo(${route.coords[0][0]}, ${route.coords[0][1]})" class="p-1 hover:bg-slate-800 text-slate-400 hover:text-white rounded" title="Teleport to start">
            <svg xmlns="http://www.w3.org/2000/svg" class="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/><path stroke-linecap="round" stroke-linejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/></svg>
          </button>
          <button onclick="deleteRoute('${route.id}')" class="p-1 hover:bg-rose-950 text-slate-500 hover:text-rose-400 rounded" title="Delete Route">
            <svg xmlns="http://www.w3.org/2000/svg" class="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
          </button>
        </div>
      </div>
    `;
  });

  container.innerHTML = html;
}

// Replacement for window.alert inside frame
function alertFallbackMessage(msgText) {
  const toast = document.getElementById('toast');
  const msg = document.getElementById('toast-message');
  toast.querySelector('h4').innerText = "ALERT ACTION Required";
  toast.querySelector('h4').className = "text-xs font-bold text-amber-400 uppercase tracking-wide";
  toast.querySelector('.bg-emerald-500').className = "bg-amber-500 text-slate-950 p-1.5 rounded-lg";
  msg.innerText = msgText;

  toast.classList.remove('scale-0', 'pointer-events-none');
  toast.classList.add('scale-100');

  setTimeout(() => {
    toast.classList.remove('scale-100');
    toast.classList.add('scale-0', 'pointer-events-none');
    // Restore styling defaults
    setTimeout(() => {
      toast.querySelector('h4').innerText = "Discovery Unlocked!";
      toast.querySelector('h4').className = "text-xs font-bold text-emerald-400 uppercase tracking-wide";
      toast.querySelector('.bg-amber-500').className = "bg-emerald-500 text-slate-950 p-1.5 rounded-lg";
    }, 300);
  }, 3500);
}

// --- DATA STATE PERSISTENCE ---
// Simulates Capacitor SQLite persistence with LocalStorage fallback for this browser demo
function saveDataLocally() {
  // Serialize and store POIs and Routes safely
  const cleanPois = state.poiPoints.map(p => ({
    id: p.id,
    name: p.name,
    tag: p.tag,
    lat: p.lat,
    lng: p.lng
  }));
  const cleanRoutes = state.routes.map(r => ({
    id: r.id,
    name: r.name,
    coords: r.coords
  }));

  localStorage.setItem('fircrest_explorer_pois', JSON.stringify(cleanPois));
  localStorage.setItem('fircrest_explorer_routes', JSON.stringify(cleanRoutes));
}

function loadSavedData() {
  try {
    const poisStr = localStorage.getItem('fircrest_explorer_pois');
    const routesStr = localStorage.getItem('fircrest_explorer_routes');

    if (poisStr) {
      const loadedPois = JSON.parse(poisStr);
      loadedPois.forEach(p => {
        state.poiPoints.push(p);
        plotPoiMarkerOnMap(p);
      });
    }

    if (routesStr) {
      const loadedRoutes = JSON.parse(routesStr);
      loadedRoutes.forEach(r => {
        state.routes.push(r);
        plotRouteOnMap(r);
      });
    }

    renderPoisAndRoutesList();
  } catch (err) {
    console.warn("Failed loading saved demo local storage profiles: ", err);
  }
}
