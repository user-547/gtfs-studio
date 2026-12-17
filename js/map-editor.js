/**
 * map-editor.js
 * Mapas interativos com Leaflet, Leaflet-Geoman e MapLibre GL (OpenFreeMap vetorial)
 */

const MapEditor = (() => {
  const BUS_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M8 6v6"/><path d="M15 6v6"/><path d="M2 12h19.6"/><path d="M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.4-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3"/><circle cx="7" cy="18" r="2"/><path d="M9 18h5"/><circle cx="16" cy="18" r="2"/></svg>`;

  function hasWebGLSupport() {
    try {
      const c = document.createElement('canvas');
      return Boolean(window.WebGLRenderingContext && (c.getContext('webgl') || c.getContext('experimental-webgl')));
    } catch (_) {
      return false;
    }
  }

  function createBaseLayers() {
    const canUseVector = Boolean(
      hasWebGLSupport() &&
      typeof window.maplibregl !== 'undefined' &&
      typeof L.maplibreGL === 'function'
    );

    const osmLight = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxNativeZoom: 19,
      maxZoom: 21,
      className: 'tile-light-gray'
    });

    const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxNativeZoom: 19,
      maxZoom: 21
    });

    const satellite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      attribution: '&copy; Esri',
      maxNativeZoom: 19,
      maxZoom: 21
    });

    let vectorLight = null;
    if (canUseVector) {
      try {
        vectorLight = L.maplibreGL({
          style: 'https://tiles.openfreemap.org/styles/positron',
          attribution: '&copy; OpenFreeMap &copy; OpenMapTiles &copy; OpenStreetMap',
          interactive: false
        });
      } catch (err) {
        console.warn('Falha ao iniciar OpenFreeMap vetorial, usando OSM Claro:', err);
        vectorLight = null;
      }
    }

    const all = {};
    if (vectorLight) {
      all['Mapa Claro (Vetorial)'] = vectorLight;
    }
    all['OSM Claro (Cinza)'] = osmLight;
    all['OpenStreetMap'] = osm;
    all['Satélite (Esri)'] = satellite;

    return {
      defaultLayer: vectorLight || osmLight,
      vectorLayer: vectorLight,
      all
    };
  }

  function syncVectorCanvas(map) {
    if (!map) return;
    setTimeout(() => {
      map.invalidateSize();
      map.eachLayer((layer) => {
        if (typeof layer.getMaplibreMap === 'function') {
          try {
            const gl = layer.getMaplibreMap();
            if (gl && typeof gl.resize === 'function') gl.resize();
          } catch (_) {}
        }
      });
    }, 80);
  }

  function wireMapResizeEvents(map) {
    map.on('baselayerchange', () => syncVectorCanvas(map));
    map.on('resize', () => {
      map.eachLayer((layer) => {
        if (typeof layer.getMaplibreMap === 'function') {
          try {
            const gl = layer.getMaplibreMap();
            if (gl && typeof gl.resize === 'function') gl.resize();
          } catch (_) {}
        }
      });
    });
  }

  function makeBusStopIcon({ selected = false, seqLabel = '', color = '#001a67' } = {}) {
    const size = selected ? 28 : 22;
    const style = selected ? `background:${color};` : '';
    const badgeHtml = selected && seqLabel
      ? `<span class="bus-pin-seq">${seqLabel}</span>`
      : '';
    return L.divIcon({
      className: 'bus-stop-icon-wrap',
      html: `<div class="bus-pin ${selected ? 'selected' : 'unselected'}" style="${style}">${BUS_SVG}${badgeHtml}</div>`,
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2]
    });
  }

  // ==================== MAPA 1: EDITOR DE VARIACAO (SHAPE + PARADAS) ====================
  let varMap = null;
  let varShapeCasing = null;
  let varShapeLine = null;
  let varEndpointsGroup = null;
  let varStopsGroup = null;
  let varCallbacks = {
    onStopToggle: null,
    onShapeChanged: null
  };

  function initVariationMap(containerId, callbacks = {}) {
    varCallbacks = callbacks;
    if (varMap) {
      syncVectorCanvas(varMap);
      return varMap;
    }

    const base = createBaseLayers();
    varMap = L.map(containerId, {
      center: [-26.9078, -48.6619],
      zoom: 13,
      minZoom: 2,
      maxZoom: 20,
      layers: [base.defaultLayer],
      preferCanvas: false
    });

    wireMapResizeEvents(varMap);
    L.control.layers(base.all, null, { position: 'topright' }).addTo(varMap);
    varMap.pm.setLang('pt_br');

    varEndpointsGroup = L.layerGroup().addTo(varMap);
    varStopsGroup = L.layerGroup().addTo(varMap);

    varMap.on('pm:create', (e) => {
      if (e.shape === 'Line' && e.layer) {
        const latlngs = e.layer.getLatLngs();
        const coords = latlngs.map((ll) => [
          Number(ll.lat.toFixed(6)),
          Number(ll.lng.toFixed(6))
        ]);
        varMap.removeLayer(e.layer);
        varMap.pm.disableDraw();
        if (varCallbacks.onShapeChanged) {
          varCallbacks.onShapeChanged(coords, true);
        }
      }
    });

    syncVectorCanvas(varMap);
    return varMap;
  }

  function renderVariation({
    variation,
    routeColor = '001a67',
    allStops = [],
    showAllStops = true,
    mode = 'stops',
    fitBounds = false
  }) {
    if (!varMap || !variation) return;

    varMap.pm.disableDraw();
    if (varShapeLine) {
      try { varShapeLine.pm.disable(); } catch (_) {}
      varMap.removeLayer(varShapeLine);
      varShapeLine = null;
    }
    if (varShapeCasing) {
      varMap.removeLayer(varShapeCasing);
      varShapeCasing = null;
    }
    varEndpointsGroup.clearLayers();
    varStopsGroup.clearLayers();

    const hexColor = routeColor.startsWith('#') ? routeColor : `#${routeColor}`;
    const shapeCoords = variation.shape || [];

    if (shapeCoords.length >= 2) {
      varShapeCasing = L.polyline(shapeCoords, {
        color: '#ffffff',
        weight: 8,
        opacity: 0.92,
        interactive: false
      }).addTo(varMap);

      varShapeLine = L.polyline(shapeCoords, {
        color: hexColor,
        weight: 5,
        opacity: 0.95
      }).addTo(varMap);

      const startPt = shapeCoords[0];
      const endPt = shapeCoords[shapeCoords.length - 1];
      L.circleMarker(startPt, {
        radius: 6,
        color: '#ffffff',
        weight: 2,
        fillColor: '#15803d',
        fillOpacity: 1
      }).bindTooltip('Início do Shape', { direction: 'top' }).addTo(varEndpointsGroup);

      L.circleMarker(endPt, {
        radius: 6,
        color: '#ffffff',
        weight: 2,
        fillColor: '#c81e1e',
        fillOpacity: 1
      }).bindTooltip('Fim do Shape', { direction: 'top' }).addTo(varEndpointsGroup);

      if (mode === 'edit-shape') {
        varShapeLine.pm.enable({
          allowSelfIntersection: true,
          snappable: false,
          limitMarkersToCount: 250
        });
        const syncEdit = () => {
          const ll = varShapeLine.getLatLngs();
          const updated = ll.map((p) => [Number(p.lat.toFixed(6)), Number(p.lng.toFixed(6))]);
          if (varShapeCasing) varShapeCasing.setLatLngs(updated);
          if (varCallbacks.onShapeChanged) {
            varCallbacks.onShapeChanged(updated, false);
          }
        };
        varShapeLine.on('pm:edit', syncEdit);
        varShapeLine.on('pm:vertexremoved', syncEdit);
      }
    }

    if (mode === 'draw-shape') {
      varMap.pm.enableDraw('Line', {
        snappable: false,
        finishOn: 'dblclick',
        templineStyle: { color: hexColor, weight: 4 },
        hintlineStyle: { color: hexColor, dashArray: [6, 6] }
      });
    }

    const seqMap = new Map();
    (variation.stop_ids || []).forEach((sid, idx) => {
      const key = String(sid);
      if (!seqMap.has(key)) seqMap.set(key, []);
      seqMap.get(key).push(idx + 1);
    });

    const stopsInteractive = (mode === 'stops');
    const boundsPts = [...shapeCoords];

    for (const stop of allStops) {
      const sid = String(stop.stop_id);
      const seqList = seqMap.get(sid);
      const isSelected = Boolean(seqList && seqList.length);

      if (!isSelected && !showAllStops) continue;
      if (isSelected) boundsPts.push([stop.stop_lat, stop.stop_lon]);

      const icon = makeBusStopIcon({
        selected: isSelected,
        seqLabel: isSelected ? seqList.join(',') : '',
        color: hexColor
      });

      const marker = L.marker([stop.stop_lat, stop.stop_lon], {
        icon,
        zIndexOffset: isSelected ? 600 : 100,
        interactive: stopsInteractive
      });

      const tooltipText = isSelected
        ? `<strong>#${seqList.join(', #')} • ${stop.stop_name}</strong><br><small>ID: ${stop.stop_id} • Clique para remover (Shift+Clique para repetir)</small>`
        : `<strong>${stop.stop_name}</strong><br><small>ID: ${stop.stop_id} • Clique para adicionar à viagem</small>`;

      marker.bindTooltip(tooltipText, { direction: 'top', offset: [0, -10] });

      if (stopsInteractive) {
        marker.on('click', (ev) => {
          if (varCallbacks.onStopToggle) {
            varCallbacks.onStopToggle(sid, Boolean(ev.originalEvent?.shiftKey));
          }
        });
      }

      marker.addTo(varStopsGroup);
    }

    if (fitBounds && boundsPts.length >= 2) {
      varMap.fitBounds(boundsPts, { padding: [36, 36], maxZoom: 16 });
    } else if (fitBounds && boundsPts.length === 1) {
      varMap.setView(boundsPts[0], 15);
    }
  }

  function focusVariationPoint(lat, lon) {
    if (!varMap) return;
    varMap.setView([lat, lon], Math.max(varMap.getZoom(), 16), { animate: true });
  }

  function invalidateVariationMap() {
    syncVectorCanvas(varMap);
  }

  // ==================== MAPA 2: GESTAO DE PONTOS DE ONIBUS ====================
  let stopsMap = null;
  let stopsLayerGroup = null;
  let stopsAddMode = false;
  let stopsCallbacks = {
    onSelectStop: null,
    onCreateStopAt: null,
    onMoveStop: null
  };

  function initStopsMap(containerId, callbacks = {}) {
    stopsCallbacks = callbacks;
    if (stopsMap) {
      syncVectorCanvas(stopsMap);
      return stopsMap;
    }

    const base = createBaseLayers();
    stopsMap = L.map(containerId, {
      center: [-26.9078, -48.6619],
      zoom: 13,
      minZoom: 2,
      maxZoom: 20,
      layers: [base.defaultLayer]
    });

    wireMapResizeEvents(stopsMap);
    L.control.layers(base.all, null, { position: 'topright' }).addTo(stopsMap);
    stopsLayerGroup = L.layerGroup().addTo(stopsMap);

    stopsMap.on('click', (e) => {
      if (!stopsAddMode) return;
      if (stopsCallbacks.onCreateStopAt) {
        stopsCallbacks.onCreateStopAt(
          Number(e.latlng.lat.toFixed(6)),
          Number(e.latlng.lng.toFixed(6))
        );
      }
    });

    syncVectorCanvas(stopsMap);
    return stopsMap;
  }

  function setStopsAddMode(enabled) {
    stopsAddMode = enabled;
    if (stopsMap) {
      stopsMap.getContainer().style.cursor = enabled ? 'crosshair' : '';
    }
  }

  function renderStopsDirectory({ stops = [], selectedStopId = null, draggable = false, fitBounds = false }) {
    if (!stopsMap) return;
    stopsLayerGroup.clearLayers();
    const pts = [];

    for (const stop of stops) {
      const isSel = String(stop.stop_id) === String(selectedStopId);
      pts.push([stop.stop_lat, stop.stop_lon]);

      const icon = makeBusStopIcon({
        selected: isSel,
        seqLabel: isSel ? stop.stop_id : '',
        color: '#001a67'
      });

      const marker = L.marker([stop.stop_lat, stop.stop_lon], {
        icon,
        draggable,
        zIndexOffset: isSel ? 700 : 100
      });

      marker.bindTooltip(
        `<strong>${stop.stop_name}</strong><br><small>ID: ${stop.stop_id}${draggable ? ' • Arraste para mover' : ''}</small>`,
        { direction: 'top', offset: [0, -10] }
      );

      marker.on('click', () => {
        if (stopsCallbacks.onSelectStop) stopsCallbacks.onSelectStop(stop.stop_id);
      });

      if (draggable) {
        marker.on('dragend', (ev) => {
          const ll = ev.target.getLatLng();
          if (stopsCallbacks.onMoveStop) {
            stopsCallbacks.onMoveStop(
              stop.stop_id,
              Number(ll.lat.toFixed(6)),
              Number(ll.lng.toFixed(6))
            );
          }
        });
      }

      marker.addTo(stopsLayerGroup);
    }

    if (fitBounds && pts.length >= 2) {
      stopsMap.fitBounds(pts, { padding: [30, 30], maxZoom: 15 });
    }
  }

  function focusStopPoint(lat, lon) {
    if (!stopsMap) return;
    stopsMap.setView([lat, lon], 16, { animate: true });
  }

  function invalidateStopsMap() {
    syncVectorCanvas(stopsMap);
  }

  // ==================== MAPA 3: VISUALIZADOR GTFS ====================
  let viewerMap = null;
  let viewerShapeGroup = null;
  let viewerStopsGroup = null;
  let viewerCallbacks = {
    onSelectStop: null
  };

  function initViewerMap(containerId, callbacks = {}) {
    viewerCallbacks = callbacks;
    if (viewerMap) {
      syncVectorCanvas(viewerMap);
      return viewerMap;
    }

    const base = createBaseLayers();
    viewerMap = L.map(containerId, {
      center: [-26.9078, -48.6619],
      zoom: 13,
      minZoom: 2,
      maxZoom: 20,
      layers: [base.defaultLayer]
    });

    wireMapResizeEvents(viewerMap);
    L.control.layers(base.all, null, { position: 'topright' }).addTo(viewerMap);
    viewerShapeGroup = L.layerGroup().addTo(viewerMap);
    viewerStopsGroup = L.layerGroup().addTo(viewerMap);

    syncVectorCanvas(viewerMap);
    return viewerMap;
  }

  function renderViewerMap({
    allStops = [],
    selectedStopId = null,
    selectedTrip = null,
    fitBounds = false
  }) {
    if (!viewerMap) return;
    viewerShapeGroup.clearLayers();
    viewerStopsGroup.clearLayers();

    const stopsMap = new Map(allStops.map((s) => [String(s.stop_id), s]));
    const boundsPts = [];

    if (selectedTrip) {
      const hexColor = `#${String(selectedTrip.route_color || '001a67').replace('#', '')}`;
      const shapeCoords = selectedTrip.shape || [];

      if (shapeCoords.length >= 2) {
        L.polyline(shapeCoords, {
          color: '#ffffff',
          weight: 8,
          opacity: 0.92,
          interactive: false
        }).addTo(viewerShapeGroup);

        L.polyline(shapeCoords, {
          color: hexColor,
          weight: 5,
          opacity: 0.95,
          interactive: false
        }).addTo(viewerShapeGroup);

        L.circleMarker(shapeCoords[0], {
          radius: 6,
          color: '#ffffff',
          weight: 2,
          fillColor: '#15803d',
          fillOpacity: 1
        }).bindTooltip('Início da viagem', { direction: 'top' }).addTo(viewerShapeGroup);

        L.circleMarker(shapeCoords[shapeCoords.length - 1], {
          radius: 6,
          color: '#ffffff',
          weight: 2,
          fillColor: '#c81e1e',
          fillOpacity: 1
        }).bindTooltip('Fim da viagem', { direction: 'top' }).addTo(viewerShapeGroup);

        boundsPts.push(...shapeCoords);
      }

      (selectedTrip.stopTimeline || []).forEach((stItem) => {
        const stop = stopsMap.get(String(stItem.stop_id));
        if (!stop) return;
        boundsPts.push([stop.stop_lat, stop.stop_lon]);

        const isOriginStop = String(stop.stop_id) === String(selectedStopId);
        const icon = makeBusStopIcon({
          selected: true,
          seqLabel: String(stItem.stop_sequence),
          color: isOriginStop ? '#1a378e' : hexColor
        });

        const marker = L.marker([stop.stop_lat, stop.stop_lon], {
          icon,
          zIndexOffset: isOriginStop ? 800 : 600
        });

        marker.bindTooltip(
          `<strong>#${stItem.stop_sequence} (${stItem.time_hhmm}) • ${stop.stop_name}</strong><br><small>ID: ${stop.stop_id}</small>`,
          { direction: 'top', offset: [0, -10] }
        );

        marker.on('click', () => {
          if (viewerCallbacks.onSelectStop) viewerCallbacks.onSelectStop(stop.stop_id);
        });

        marker.addTo(viewerStopsGroup);
      });
    } else {
      for (const stop of allStops) {
        const isSel = String(stop.stop_id) === String(selectedStopId);
        boundsPts.push([stop.stop_lat, stop.stop_lon]);

        const icon = makeBusStopIcon({
          selected: isSel,
          seqLabel: isSel ? stop.stop_id : '',
          color: '#001a67'
        });

        const marker = L.marker([stop.stop_lat, stop.stop_lon], {
          icon,
          zIndexOffset: isSel ? 700 : 100
        });

        marker.bindTooltip(
          `<strong>${stop.stop_name}</strong><br><small>ID: ${stop.stop_id} • Clique para ver horários</small>`,
          { direction: 'top', offset: [0, -10] }
        );

        marker.on('click', () => {
          if (viewerCallbacks.onSelectStop) viewerCallbacks.onSelectStop(stop.stop_id);
        });

        marker.addTo(viewerStopsGroup);
      }
    }

    if (fitBounds && boundsPts.length >= 2) {
      viewerMap.fitBounds(boundsPts, { padding: [34, 34], maxZoom: 16 });
    } else if (fitBounds && boundsPts.length === 1) {
      viewerMap.setView(boundsPts[0], 16);
    }
  }

  function focusViewerPoint(lat, lon) {
    if (!viewerMap) return;
    viewerMap.setView([lat, lon], 16, { animate: true });
  }

  function invalidateViewerMap() {
    syncVectorCanvas(viewerMap);
  }

  return {
    initVariationMap,
    renderVariation,
    focusVariationPoint,
    invalidateVariationMap,
    initStopsMap,
    setStopsAddMode,
    renderStopsDirectory,
    focusStopPoint,
    invalidateStopsMap,
    initViewerMap,
    renderViewerMap,
    focusViewerPoint,
    invalidateViewerMap
  };
})();
