/**
 * map-editor.js — Editor GIS Online com Leaflet + Leaflet-Geoman
 * - Ícones SVG customizados de Ponto de Ônibus (numerados na sequência da variação)
 * - Edição de vértices de shapes (arrastar, inserir, excluir vértices) via Leaflet-Geoman
 * - Desenho livre de shapes do zero
 * - Seleção visual de paradas sobrepostas ao shape
 * - Mapa dedicado de gestão de Pontos de Ônibus (criar, arrastar, inspecionar)
 */

const MapEditor = (() => {
  const BUS_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M8 6v6"/><path d="M15 6v6"/><path d="M2 12h19.6"/><path d="M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.4-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3"/><circle cx="7" cy="18" r="2"/><path d="M9 18h5"/><circle cx="16" cy="18" r="2"/></svg>`;

  function createBaseLayers() {
    const cartoLight = L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
      attribution: '&copy; OpenStreetMap &copy; CARTO',
      maxZoom: 20
    });
    const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 19
    });
    const satellite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      attribution: '&copy; Esri',
      maxZoom: 19
    });
    return {
      defaultLayer: cartoLight,
      all: {
        'Mapa Claro (Carto)': cartoLight,
        'OpenStreetMap': osm,
        'Satélite (Esri)': satellite
      }
    };
  }

  function makeBusStopIcon({ selected = false, seqLabel = '', color = '#2563eb' } = {}) {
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

  // ==================== MAPA 1: EDITOR DE VARIAÇÃO (SHAPE + PARADAS) ====================
  let varMap = null;
  let varShapeCasing = null;
  let varShapeLine = null;
  let varEndpointsGroup = null;
  let varStopsGroup = null;
  let varCurrentMode = 'stops'; // 'stops' | 'edit-shape' | 'draw-shape'
  let varCallbacks = {
    onStopToggle: null,
    onShapeChanged: null
  };

  function initVariationMap(containerId, callbacks = {}) {
    varCallbacks = callbacks;
    if (varMap) {
      setTimeout(() => varMap.invalidateSize(), 60);
      return varMap;
    }

    const base = createBaseLayers();
    varMap = L.map(containerId, {
      center: [-26.9078, -48.6619],
      zoom: 13,
      layers: [base.defaultLayer],
      preferCanvas: false
    });

    L.control.layers(base.all, null, { position: 'topright' }).addTo(varMap);
    varMap.pm.setLang('pt_br');

    varEndpointsGroup = L.layerGroup().addTo(varMap);
    varStopsGroup = L.layerGroup().addTo(varMap);

    // Quando o usuário terminar de desenhar um shape livre do zero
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

    return varMap;
  }

  function renderVariation({
    variation,
    routeColor = '2563eb',
    allStops = [],
    showAllStops = true,
    mode = 'stops',
    fitBounds = false
  }) {
    if (!varMap || !variation) return;
    varCurrentMode = mode;

    // Limpar modos ativos do Geoman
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

    // 1. Renderizar Shape
    if (shapeCoords.length >= 2) {
      varShapeCasing = L.polyline(shapeCoords, {
        color: '#ffffff',
        weight: 8,
        opacity: 0.9,
        interactive: false
      }).addTo(varMap);

      varShapeLine = L.polyline(shapeCoords, {
        color: hexColor,
        weight: 5,
        opacity: 0.95
      }).addTo(varMap);

      // Marcadores de Início e Fim do Shape
      const startPt = shapeCoords[0];
      const endPt = shapeCoords[shapeCoords.length - 1];
      L.circleMarker(startPt, {
        radius: 6,
        color: '#ffffff',
        weight: 2,
        fillColor: '#16a34a',
        fillOpacity: 1
      }).bindTooltip('Início do Shape', { direction: 'top' }).addTo(varEndpointsGroup);

      L.circleMarker(endPt, {
        radius: 6,
        color: '#ffffff',
        weight: 2,
        fillColor: '#dc2626',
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

    // 2. Mapear quais paradas fazem parte da variação (suporta múltiplas passagens no mesmo ponto)
    const seqMap = new Map();
    (variation.stop_ids || []).forEach((sid, idx) => {
      const key = String(sid);
      if (!seqMap.has(key)) seqMap.set(key, []);
      seqMap.get(key).push(idx + 1);
    });

    // 3. Plotar pontos de ônibus com ícones de ponto de ônibus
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
        ? `<strong>#${seqList.join(', #')} • ${stop.stop_name}</strong><br><small>ID: ${stop.stop_id} • Clique p/ remover (Shift+Clique p/ repetir)</small>`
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
    if (varMap) setTimeout(() => varMap.invalidateSize(), 60);
  }

  // ==================== MAPA 2: GESTÃO GLOBAL DE PONTOS DE ÔNIBUS ====================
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
      setTimeout(() => stopsMap.invalidateSize(), 60);
      return stopsMap;
    }

    const base = createBaseLayers();
    stopsMap = L.map(containerId, {
      center: [-26.9078, -48.6619],
      zoom: 13,
      layers: [base.defaultLayer]
    });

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
        color: '#2563eb'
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
    if (stopsMap) setTimeout(() => stopsMap.invalidateSize(), 60);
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
    invalidateStopsMap
  };
})();
