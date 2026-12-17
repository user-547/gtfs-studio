/**
 * gtfs-engine.js
 * Leitura e geracao de GTFS (.zip), normalizacao de horarios,
 * duracao padrao, sugestao de retorno pelo outro sentido,
 * calendar_dates.txt e pre-verificacao detalhada de erros.
 */

const GtfsEngine = (() => {
  // ==================== UTILITARIOS DE TEMPO ====================

  function timeToSeconds(str) {
    if (!str) return null;
    const clean = String(str).trim();
    const m = clean.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    if (!m) return null;
    const h = parseInt(m[1], 10);
    const min = parseInt(m[2], 10);
    const s = m[3] ? parseInt(m[3], 10) : 0;
    if (h < 0 || h > 29 || min < 0 || min > 59 || s < 0 || s > 59) return null;
    return h * 3600 + min * 60 + s;
  }

  function normalizeTimeInput(raw) {
    if (raw === null || raw === undefined) return null;
    const clean = String(raw).trim().replace(/[^\d:]/g, '');
    if (!clean) return null;

    let h = 0;
    let m = 0;

    if (clean.includes(':')) {
      const parts = clean.split(':');
      if (parts.length < 2) return null;
      const hs = parts[0];
      const ms = parts[1];
      if (hs === '' || ms === '') return null;
      h = parseInt(hs, 10);
      m = parseInt(ms.slice(0, 2), 10);
    } else {
      const d = clean;
      if (d.length === 1 || d.length === 2) {
        h = parseInt(d, 10);
        m = 0;
      } else if (d.length === 3) {
        h = parseInt(d.slice(0, 1), 10);
        m = parseInt(d.slice(1, 3), 10);
      } else if (d.length >= 4) {
        h = parseInt(d.slice(0, 2), 10);
        m = parseInt(d.slice(2, 4), 10);
      }
    }

    if (isNaN(h) || isNaN(m) || h < 0 || h > 29 || m < 0 || m > 59) {
      return null;
    }
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  function secondsToGtfsTime(totalSec) {
    const sec = Math.max(0, Math.round(totalSec));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function secondsToHHMM(totalSec) {
    const sec = Math.max(0, Math.round(totalSec));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  function calcDurationMinutes(dep, arr) {
    const s1 = timeToSeconds(dep);
    let s2 = timeToSeconds(arr);
    if (s1 === null || s2 === null) return null;
    if (s2 < s1) s2 += 86400;
    return Math.round((s2 - s1) / 60);
  }

  function addMinutesToTime(dep, minutes) {
    const s1 = timeToSeconds(dep);
    const m = Number(minutes);
    if (s1 === null || isNaN(m) || m <= 0) return null;
    return secondsToHHMM(s1 + Math.round(m) * 60);
  }

  function sortTimetable(timetable) {
    if (!Array.isArray(timetable)) return [];
    timetable.sort((a, b) => {
      const depA = timeToSeconds(a.departure);
      const depB = timeToSeconds(b.departure);
      const valA = depA === null ? Number.MAX_SAFE_INTEGER : depA;
      const valB = depB === null ? Number.MAX_SAFE_INTEGER : depB;
      if (valA !== valB) return valA - valB;

      const arrA = timeToSeconds(a.arrival) ?? Number.MAX_SAFE_INTEGER;
      const arrB = timeToSeconds(b.arrival) ?? Number.MAX_SAFE_INTEGER;
      if (arrA !== arrB) return arrA - arrB;

      return String(a.service_id || '').localeCompare(String(b.service_id || ''));
    });
    return timetable;
  }

  function inferDirectionId(labelOrId) {
    const up = String(labelOrId || '').toUpperCase();
    return up.includes('VOLTA') ? 1 : 0;
  }

  function inferDefaultDuration(variation) {
    if (variation && variation.default_duration && Number(variation.default_duration) > 0) {
      return Math.round(Number(variation.default_duration));
    }
    const counts = new Map();
    for (const r of (variation?.timetable || [])) {
      const d = calcDurationMinutes(r.departure, r.arrival);
      if (d !== null && d > 0 && d <= 360) {
        counts.set(d, (counts.get(d) || 0) + 1);
      }
    }
    if (!counts.size) return 20;
    let bestDur = 20;
    let bestCnt = -1;
    for (const [dur, cnt] of counts.entries()) {
      if (cnt > bestCnt) {
        bestCnt = cnt;
        bestDur = dur;
      }
    }
    return bestDur;
  }

  function findOppositeVariation(feed, variation) {
    if (!feed || !variation) return null;
    const sameRoute = (feed.variations || []).filter(
      (x) => x.route_id === variation.route_id && x.id !== variation.id
    );
    if (!sameRoute.length) return null;

    if (variation.linked_origin_id === '__NONE__') return null;
    if (variation.linked_origin_id) {
      const explicit = sameRoute.find((x) => x.id === variation.linked_origin_id);
      if (explicit) return explicit;
    }

    const nameUp = String(variation.name || variation.id || '').toUpperCase();
    const isVolta = nameUp.includes('VOLTA');
    const isIda = nameUp.includes('IDA');

    // Tenta casar sufixo identico (ex: IDA-MANHA <-> VOLTA-MANHA)
    if (isVolta) {
      const expected = nameUp.replace('VOLTA', 'IDA');
      const exact = sameRoute.find((x) => String(x.name || '').toUpperCase() === expected);
      if (exact) return exact;
      const anyIda = sameRoute.find((x) => String(x.name || '').toUpperCase() === 'IDA')
        || sameRoute.find((x) => String(x.name || '').toUpperCase().includes('IDA'));
      if (anyIda) return anyIda;
    } else if (isIda) {
      const expected = nameUp.replace('IDA', 'VOLTA');
      const exact = sameRoute.find((x) => String(x.name || '').toUpperCase() === expected);
      if (exact) return exact;
      const anyVolta = sameRoute.find((x) => String(x.name || '').toUpperCase() === 'VOLTA')
        || sameRoute.find((x) => String(x.name || '').toUpperCase().includes('VOLTA'));
      if (anyVolta) return anyVolta;
    }

    const oppDir = (variation.direction_id ?? inferDirectionId(nameUp)) === 0 ? 1 : 0;
    const byDir = sameRoute.find((x) => (x.direction_id ?? inferDirectionId(x.name || x.id)) === oppDir);
    return byDir || sameRoute[0];
  }

  function suggestNextDepartureFromOpposite(currentVar, oppVar, serviceId) {
    if (!oppVar || !Array.isArray(oppVar.timetable)) return null;
    const oppArrivals = oppVar.timetable
      .filter((r) => r.service_id === serviceId)
      .map((r) => ({ arrSec: timeToSeconds(r.arrival), arrStr: r.arrival, depStr: r.departure }))
      .filter((x) => x.arrSec !== null)
      .sort((a, b) => a.arrSec - b.arrSec);

    if (!oppArrivals.length) return null;

    const currentDeps = (currentVar.timetable || [])
      .filter((r) => r.service_id === serviceId)
      .map((r) => timeToSeconds(r.departure))
      .filter((s) => s !== null);

    const usedIdx = new Set();
    for (const item of oppArrivals) {
      // Procura se ja existe uma partida no sentido atual proxima dessa chegada (-2 a +15 min)
      let matched = -1;
      for (let i = 0; i < currentDeps.length; i++) {
        if (usedIdx.has(i)) continue;
        const diffMin = (currentDeps[i] - item.arrSec) / 60;
        if (diffMin >= -2 && diffMin <= 15) {
          matched = i;
          break;
        }
      }
      if (matched >= 0) {
        usedIdx.add(matched);
      } else {
        return {
          departure: secondsToHHMM(item.arrSec),
          sourceDep: item.depStr,
          sourceArr: item.arrStr,
          sourceVarId: oppVar.id
        };
      }
    }
    return null;
  }

  // ==================== DISTANCIA E GEOMETRIA ====================

  function haversineMeters(lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function polylineLengthMeters(coords) {
    if (!coords || coords.length < 2) return 0;
    let total = 0;
    for (let i = 0; i < coords.length - 1; i++) {
      total += haversineMeters(coords[i][0], coords[i][1], coords[i + 1][0], coords[i + 1][1]);
    }
    return total;
  }

  function calcVariationDistanceMeters(variation, stopsMap) {
    if (variation?.shape && variation.shape.length >= 2) {
      return polylineLengthMeters(variation.shape);
    }
    const ids = variation?.stop_ids || [];
    let total = 0;
    for (let i = 0; i < ids.length - 1; i++) {
      const a = stopsMap.get(String(ids[i]));
      const b = stopsMap.get(String(ids[i + 1]));
      if (a && b) total += haversineMeters(a.stop_lat, a.stop_lon, b.stop_lat, b.stop_lon);
    }
    return total;
  }

  function pointToPolylineMeters(lat, lon, coords) {
    if (!coords || coords.length < 2) return Infinity;
    let best = Infinity;
    for (let i = 0; i < coords.length - 1; i++) {
      const [lat1, lon1] = coords[i];
      const [lat2, lon2] = coords[i + 1];
      const cosLat = Math.cos(((lat1 + lat2) / 2) * Math.PI / 180);
      const dx = (lon2 - lon1) * cosLat;
      const dy = lat2 - lat1;
      const lenSq = dx * dx + dy * dy;
      let t = 0;
      if (lenSq > 0) {
        t = ((lon - lon1) * cosLat * dx + (lat - lat1) * dy) / lenSq;
        t = Math.max(0, Math.min(1, t));
      }
      const pLat = lat1 + t * (lat2 - lat1);
      const pLon = lon1 + t * (lon2 - lon1);
      const d = haversineMeters(lat, lon, pLat, pLon);
      if (d < best) best = d;
    }
    return best;
  }

  function cleanStopHeadsign(stopName) {
    if (!stopName) return 'Destino';
    const base = String(stopName).split('-')[0].trim();
    return base
      .toLowerCase()
      .replace(/(^|\s|\.)([a-zà-ú])/g, (m, p1, p2) => p1 + p2.toUpperCase());
  }

  function generateId(prefix = 'feed') {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  // ==================== CSV HELPER ====================

  function parseCsvText(text) {
    if (!text) return [];
    const res = Papa.parse(text.trim(), {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h) => h.trim().replace(/^\uFEFF/, '')
    });
    return res.data || [];
  }

  function toCsvText(headers, rows) {
    return Papa.unparse({
      fields: headers,
      data: rows.map((r) => headers.map((h) => (r[h] !== undefined && r[h] !== null ? String(r[h]) : '')))
    }, { newline: '\n' });
  }

  // ==================== LEITURA DE GTFS (.ZIP) ====================

  async function importGtfsZip(file, onProgress = () => {}) {
    onProgress('Descompactando arquivo .zip...');
    const zip = await JSZip.loadAsync(file);

    async function readTxt(filename) {
      let entry = zip.file(filename);
      if (!entry) {
        const matches = zip.file(new RegExp(`(^|/)${filename}$`, 'i'));
        if (matches && matches.length > 0) entry = matches[0];
      }
      if (!entry) return null;
      return await entry.async('string');
    }

    onProgress('Lendo agency.txt, calendar.txt, calendar_dates.txt e feed_info.txt...');
    const agencyRows = parseCsvText(await readTxt('agency.txt'));
    const calendarRows = parseCsvText(await readTxt('calendar.txt'));
    const calendarDatesRows = parseCsvText(await readTxt('calendar_dates.txt'));
    const feedInfoRows = parseCsvText(await readTxt('feed_info.txt'));
    const routesRows = parseCsvText(await readTxt('routes.txt'));
    const stopsRows = parseCsvText(await readTxt('stops.txt'));

    onProgress('Lendo trips.txt, shapes.txt e stop_times.txt...');
    const tripsRows = parseCsvText(await readTxt('trips.txt'));
    const shapesRows = parseCsvText(await readTxt('shapes.txt'));
    const stopTimesRows = parseCsvText(await readTxt('stop_times.txt'));

    if (!routesRows.length && !stopsRows.length) {
      throw new Error('Arquivo .zip nao parece ser um GTFS valido (routes.txt ou stops.txt nao encontrados).');
    }

    onProgress('Carregando geometrias de shapes...');
    const shapesMap = new Map();
    for (const r of shapesRows) {
      const sid = String(r.shape_id || '').trim();
      if (!sid) continue;
      if (!shapesMap.has(sid)) shapesMap.set(sid, []);
      shapesMap.get(sid).push({
        seq: parseInt(r.shape_pt_sequence, 10) || 0,
        lat: Number(parseFloat(r.shape_pt_lat).toFixed(6)),
        lon: Number(parseFloat(r.shape_pt_lon).toFixed(6))
      });
    }
    const shapesCoordsMap = new Map();
    for (const [sid, pts] of shapesMap.entries()) {
      pts.sort((a, b) => a.seq - b.seq);
      shapesCoordsMap.set(sid, pts.map((p) => [p.lat, p.lon]));
    }

    onProgress('Agrupando itinerarios e horarios...');
    const stByTrip = new Map();
    for (const r of stopTimesRows) {
      const tid = String(r.trip_id || '').trim();
      if (!tid) continue;
      if (!stByTrip.has(tid)) stByTrip.set(tid, []);
      stByTrip.get(tid).push({
        seq: parseInt(r.stop_sequence, 10) || 0,
        stop_id: String(r.stop_id || '').trim(),
        arr: String(r.arrival_time || '').trim(),
        dep: String(r.departure_time || '').trim()
      });
    }

    const variationMap = new Map();
    const usedVarIds = new Set();

    for (const t of tripsRows) {
      const tid = String(t.trip_id || '').trim();
      const routeId = String(t.route_id || '').trim();
      const serviceId = String(t.service_id || '').trim();
      const shapeId = String(t.shape_id || '').trim();
      const dirId = parseInt(t.direction_id, 10) || 0;
      const headsign = String(t.trip_headsign || '').trim();

      const stList = stByTrip.get(tid) || [];
      stList.sort((a, b) => a.seq - b.seq);
      const stopIds = stList.map((s) => s.stop_id);
      const seqSig = stopIds.join('|');

      const groupKey = `${routeId}::${shapeId || 'NOSHAPE'}::${dirId}::${seqSig}`;
      if (!variationMap.has(groupKey)) {
        let baseId = shapeId || `${routeId}-${dirId === 0 ? 'IDA' : 'VOLTA'}`;
        let finalId = baseId;
        let suffix = 2;
        while (usedVarIds.has(finalId)) {
          finalId = `${baseId}-V${suffix++}`;
        }
        usedVarIds.add(finalId);

        let label = finalId;
        if (finalId.startsWith(routeId + '-')) {
          label = finalId.slice(routeId.length + 1);
        }

        variationMap.set(groupKey, {
          id: finalId,
          route_id: routeId,
          name: label,
          direction_id: dirId,
          headsign,
          stop_ids: stopIds,
          shape: shapesCoordsMap.get(shapeId) ? JSON.parse(JSON.stringify(shapesCoordsMap.get(shapeId))) : [],
          timetable: []
        });
      }

      const dep = stList.length ? stList[0].dep.slice(0, 5) : '00:00';
      const arr = stList.length ? stList[stList.length - 1].arr.slice(0, 5) : dep;
      variationMap.get(groupKey).timetable.push({
        service_id: serviceId,
        departure: dep,
        arrival: arr
      });
    }

    const variations = Array.from(variationMap.values());
    variations.forEach((v) => {
      sortTimetable(v.timetable);
      v.default_duration = inferDefaultDuration(v);
    });
    variations.sort((a, b) => a.route_id.localeCompare(b.route_id) || a.id.localeCompare(b.id));

    const agency = agencyRows.length
      ? agencyRows.map((r) => ({
          agency_id: r.agency_id || 'AGENCY_MAIN',
          agency_name: r.agency_name || '',
          agency_url: r.agency_url || '',
          agency_timezone: r.agency_timezone || 'America/Sao_Paulo',
          agency_lang: r.agency_lang || 'pt'
        }))
      : [{ agency_id: 'AGENCY_MAIN', agency_name: 'Operadora', agency_url: 'https://itajai.sc.gov.br/', agency_timezone: 'America/Sao_Paulo', agency_lang: 'pt' }];

    const calendar = calendarRows.map((r) => ({
      service_id: r.service_id || 'dias_uteis',
      monday: parseInt(r.monday, 10) ? 1 : 0,
      tuesday: parseInt(r.tuesday, 10) ? 1 : 0,
      wednesday: parseInt(r.wednesday, 10) ? 1 : 0,
      thursday: parseInt(r.thursday, 10) ? 1 : 0,
      friday: parseInt(r.friday, 10) ? 1 : 0,
      saturday: parseInt(r.saturday, 10) ? 1 : 0,
      sunday: parseInt(r.sunday, 10) ? 1 : 0,
      start_date: r.start_date || '20260101',
      end_date: r.end_date || '20261231'
    }));

    const calendar_dates = calendarDatesRows
      .map((r) => ({
        service_id: String(r.service_id || '').trim(),
        date: String(r.date || '').trim(),
        exception_type: parseInt(r.exception_type, 10) === 1 ? 1 : 2
      }))
      .filter((cd) => cd.service_id && cd.date);

    const fi = feedInfoRows[0] || {};
    const feed_info = {
      feed_publisher_name: fi.feed_publisher_name || '',
      feed_publisher_url: fi.feed_publisher_url || '',
      feed_lang: fi.feed_lang || 'pt',
      feed_start_date: fi.feed_start_date || (calendar[0]?.start_date || ''),
      feed_end_date: fi.feed_end_date || (calendar[0]?.end_date || ''),
      feed_version: fi.feed_version || new Date().toISOString().slice(0, 10).replace(/-/g, ''),
      feed_contact_email: fi.feed_contact_email || '',
      feed_contact_url: fi.feed_contact_url || ''
    };

    const routes = routesRows.map((r) => ({
      route_id: String(r.route_id || '').trim(),
      agency_id: String(r.agency_id || agency[0].agency_id).trim(),
      route_short_name: String(r.route_short_name || r.route_id || '').trim(),
      route_long_name: String(r.route_long_name || '').trim(),
      route_type: String(r.route_type || '3').trim(),
      route_color: String(r.route_color || '001a67').replace('#', '').trim(),
      route_text_color: String(r.route_text_color || 'FFFFFF').replace('#', '').trim()
    }));

    const stops = stopsRows.map((r) => ({
      stop_id: String(r.stop_id || '').trim(),
      stop_name: String(r.stop_name || '').trim(),
      stop_lat: Number(parseFloat(r.stop_lat).toFixed(6)),
      stop_lon: Number(parseFloat(r.stop_lon).toFixed(6))
    })).filter((s) => s.stop_id && !isNaN(s.stop_lat) && !isNaN(s.stop_lon));

    const cleanFileName = file.name.replace(/\.zip$/i, '');
    const nowIso = new Date().toISOString();

    return {
      id: generateId('feed'),
      name: cleanFileName,
      description: `${routes.length} linhas, ${variations.length} variações, ${stops.length} pontos de ônibus.`,
      createdAt: nowIso,
      updatedAt: nowIso,
      agency,
      calendar,
      calendar_dates,
      feed_info,
      routes,
      stops,
      variations
    };
  }

  // ==================== EXPORTACAO PARA GTFS (.ZIP) ====================

  async function exportGtfsZip(feed) {
    const zip = new JSZip();

    const stopsMap = new Map(feed.stops.map((s) => [String(s.stop_id), s]));

    zip.file('agency.txt', toCsvText(['agency_id', 'agency_name', 'agency_url', 'agency_timezone', 'agency_lang'], feed.agency));
    zip.file('calendar.txt', toCsvText(['service_id', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'start_date', 'end_date'], feed.calendar));

    const calDates = (feed.calendar_dates || [])
      .filter((cd) => cd.service_id && cd.date)
      .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.service_id).localeCompare(String(b.service_id)));
    if (calDates.length > 0) {
      zip.file('calendar_dates.txt', toCsvText(['service_id', 'date', 'exception_type'], calDates));
    }

    zip.file('feed_info.txt', toCsvText(['feed_publisher_name', 'feed_publisher_url', 'feed_lang', 'feed_start_date', 'feed_end_date', 'feed_version', 'feed_contact_email', 'feed_contact_url'], [feed.feed_info]));

    const cleanRoutes = feed.routes.map((r) => ({
      route_id: r.route_id,
      agency_id: r.agency_id,
      route_short_name: r.route_short_name,
      route_long_name: r.route_long_name,
      route_type: r.route_type || '3',
      route_color: String(r.route_color || '001a67').replace('#', ''),
      route_text_color: String(r.route_text_color || 'FFFFFF').replace('#', '')
    }));
    zip.file('routes.txt', toCsvText(['route_id', 'agency_id', 'route_short_name', 'route_long_name', 'route_type', 'route_color', 'route_text_color'], cleanRoutes));

    const cleanStops = feed.stops.map((s) => ({
      stop_id: s.stop_id,
      stop_name: s.stop_name,
      stop_lat: s.stop_lat,
      stop_lon: s.stop_lon
    }));
    zip.file('stops.txt', toCsvText(['stop_id', 'stop_name', 'stop_lat', 'stop_lon'], cleanStops));

    const tripsOut = [];
    const stopTimesOut = [];
    const shapesOut = [];
    const usedTripIds = new Set();

    for (const v of feed.variations) {
      const validStops = (v.stop_ids || []).filter((sid) => stopsMap.has(String(sid)));

      if (v.shape && v.shape.length >= 2) {
        v.shape.forEach((pt, idx) => {
          shapesOut.push({
            shape_id: v.id,
            shape_pt_lat: pt[0],
            shape_pt_lon: pt[1],
            shape_pt_sequence: idx + 1
          });
        });
      }

      if (validStops.length === 0) continue;

      const cumDist = [0];
      let totalDist = 0;
      for (let i = 0; i < validStops.length - 1; i++) {
        const sA = stopsMap.get(String(validStops[i]));
        const sB = stopsMap.get(String(validStops[i + 1]));
        totalDist += haversineMeters(sA.stop_lat, sA.stop_lon, sB.stop_lat, sB.stop_lon);
        cumDist.push(totalDist);
      }

      const lastStop = stopsMap.get(String(validStops[validStops.length - 1]));
      const headsign = (v.headsign && v.headsign.trim()) ? v.headsign.trim() : cleanStopHeadsign(lastStop?.stop_name);
      const dirId = v.direction_id !== undefined && v.direction_id !== null
        ? v.direction_id
        : inferDirectionId(v.name || v.id);

      const orderedTT = sortTimetable([...(v.timetable || [])]);

      for (const row of orderedTT) {
        const tStart = timeToSeconds(row.departure);
        let tEnd = timeToSeconds(row.arrival);
        if (tStart === null || tEnd === null) continue;
        if (tEnd < tStart) tEnd += 86400;
        const duration = tEnd - tStart;

        const timeTag = String(row.departure).replace(/:/g, '').slice(0, 4);
        let tripId = `${v.id}_${row.service_id}_${timeTag}`;
        let dupCounter = 2;
        while (usedTripIds.has(tripId)) {
          tripId = `${v.id}_${row.service_id}_${timeTag}_${dupCounter++}`;
        }
        usedTripIds.add(tripId);

        tripsOut.push({
          route_id: v.route_id,
          service_id: row.service_id,
          trip_id: tripId,
          shape_id: (v.shape && v.shape.length >= 2) ? v.id : '',
          trip_headsign: headsign,
          direction_id: dirId
        });

        validStops.forEach((sid, idx) => {
          const prop = totalDist > 0
            ? cumDist[idx] / totalDist
            : (validStops.length > 1 ? idx / (validStops.length - 1) : 0);
          const arrSec = tStart + duration * prop;
          const timeStr = secondsToGtfsTime(arrSec);
          stopTimesOut.push({
            trip_id: tripId,
            arrival_time: timeStr,
            departure_time: timeStr,
            stop_id: sid,
            stop_sequence: idx + 1
          });
        });
      }
    }

    zip.file('trips.txt', toCsvText(['route_id', 'service_id', 'trip_id', 'shape_id', 'trip_headsign', 'direction_id'], tripsOut));
    zip.file('stop_times.txt', toCsvText(['trip_id', 'arrival_time', 'departure_time', 'stop_id', 'stop_sequence'], stopTimesOut));
    zip.file('shapes.txt', toCsvText(['shape_id', 'shape_pt_lat', 'shape_pt_lon', 'shape_pt_sequence'], shapesOut));

    return await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  }

  // ==================== INDICE DE VIAGENS PARA O VISUALIZADOR ====================

  function buildStopScheduleIndex(feed) {
    const stopsMap = new Map(feed.stops.map((s) => [String(s.stop_id), s]));
    const routesMap = new Map(feed.routes.map((r) => [String(r.route_id), r]));
    const byStop = new Map();

    for (const v of (feed.variations || [])) {
      const validStops = (v.stop_ids || []).map(String).filter((sid) => stopsMap.has(sid));
      if (!validStops.length) continue;

      const cumDist = [0];
      let totalDist = 0;
      for (let i = 0; i < validStops.length - 1; i++) {
        const sA = stopsMap.get(validStops[i]);
        const sB = stopsMap.get(validStops[i + 1]);
        totalDist += haversineMeters(sA.stop_lat, sA.stop_lon, sB.stop_lat, sB.stop_lon);
        cumDist.push(totalDist);
      }

      const route = routesMap.get(String(v.route_id)) || {
        route_id: v.route_id,
        route_short_name: v.route_id,
        route_long_name: '',
        route_color: '001a67',
        route_text_color: 'FFFFFF'
      };
      const lastStop = stopsMap.get(validStops[validStops.length - 1]);
      const headsign = (v.headsign && v.headsign.trim()) ? v.headsign.trim() : cleanStopHeadsign(lastStop?.stop_name);
      const orderedTT = sortTimetable([...(v.timetable || [])]);

      orderedTT.forEach((row, ttIdx) => {
        const tStart = timeToSeconds(row.departure);
        let tEnd = timeToSeconds(row.arrival);
        if (tStart === null || tEnd === null) return;
        if (tEnd < tStart) tEnd += 86400;
        const duration = tEnd - tStart;

        const stopTimeline = validStops.map((sid, idx) => {
          const prop = totalDist > 0
            ? cumDist[idx] / totalDist
            : (validStops.length > 1 ? idx / (validStops.length - 1) : 0);
          const sec = tStart + duration * prop;
          return {
            stop_id: sid,
            stop_sequence: idx + 1,
            time_sec: sec,
            time_hhmm: secondsToHHMM(sec)
          };
        });

        const tripRecord = {
          uid: `${v.id}__${row.service_id}__${row.departure}__${ttIdx}`,
          variation_id: v.id,
          variation_name: v.name || v.id,
          route_id: route.route_id,
          route_short_name: route.route_short_name,
          route_long_name: route.route_long_name,
          route_color: route.route_color || '001a67',
          route_text_color: route.route_text_color || 'FFFFFF',
          service_id: row.service_id,
          headsign,
          departure: row.departure,
          arrival: row.arrival,
          shape: v.shape || [],
          stopTimeline
        };

        stopTimeline.forEach((stItem) => {
          if (!byStop.has(stItem.stop_id)) byStop.set(stItem.stop_id, []);
          byStop.get(stItem.stop_id).push({
            atStopSec: stItem.time_sec,
            atStopHHMM: stItem.time_hhmm,
            stopSequence: stItem.stop_sequence,
            trip: tripRecord
          });
        });
      });
    }

    for (const list of byStop.values()) {
      list.sort((a, b) => a.atStopSec - b.atStopSec);
    }

    return byStop;
  }

  // ==================== PRE-VERIFICACAO DETALHADA DO FEED ====================

  function validateFeed(feed) {
    const items = [];
    const add = (level, category, msg, detail = '') => items.push({ level, category, msg, detail });

    const todayStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const isValidDate = (d) => /^\d{8}$/.test(String(d || '').trim());

    // 1. Configuracoes e Operadoras
    if (!feed.agency?.length) {
      add('error', 'Configuração', 'Nenhuma operadora cadastrada em agency.txt.');
    } else {
      const seenAg = new Set();
      for (const a of feed.agency) {
        if (!a.agency_name?.trim()) add('error', 'Configuração', `Operadora "${a.agency_id}" sem agency_name.`);
        if (!a.agency_url?.trim()) add('warn', 'Configuração', `Operadora "${a.agency_id}" sem agency_url.`);
        if (seenAg.has(a.agency_id)) add('error', 'Duplicidade', `agency_id duplicado: "${a.agency_id}".`);
        seenAg.add(a.agency_id);
      }
    }

    const fi = feed.feed_info || {};
    if (!fi.feed_publisher_name?.trim()) add('warn', 'Configuração', 'Campo feed_publisher_name vazio em feed_info.txt.');
    if (!isValidDate(fi.feed_start_date) || !isValidDate(fi.feed_end_date)) {
      add('warn', 'Vigência', 'Datas de feed_info.txt ausentes ou fora do formato YYYYMMDD.');
    } else {
      if (fi.feed_start_date > fi.feed_end_date) {
        add('error', 'Vigência', `feed_start_date (${fi.feed_start_date}) é posterior a feed_end_date (${fi.feed_end_date}).`);
      }
      if (fi.feed_end_date < todayStr) {
        add('warn', 'Vigência', `Feed expirado em ${fi.feed_end_date}. Atualize a vigência antes de publicar.`);
      }
    }

    // 2. Calendarios e Feriados
    const serviceIds = new Set();
    if (!feed.calendar?.length) {
      add('error', 'Calendário', 'Nenhum calendário cadastrado em calendar.txt.');
    } else {
      for (const c of feed.calendar) {
        if (serviceIds.has(c.service_id)) {
          add('error', 'Duplicidade', `service_id duplicado em calendar.txt: "${c.service_id}".`);
        }
        serviceIds.add(c.service_id);
        const daysSum = c.monday + c.tuesday + c.wednesday + c.thursday + c.friday + c.saturday + c.sunday;
        if (daysSum === 0) {
          add('warn', 'Calendário', `Calendário "${c.service_id}" não possui nenhum dia da semana ativo.`);
        }
        if (!isValidDate(c.start_date) || !isValidDate(c.end_date)) {
          add('error', 'Calendário', `Datas inválidas no calendário "${c.service_id}" (${c.start_date} a ${c.end_date}).`);
        } else if (c.start_date > c.end_date) {
          add('error', 'Calendário', `Data inicial maior que final no calendário "${c.service_id}".`);
        }
      }
    }

    const seenCalDates = new Set();
    for (const cd of (feed.calendar_dates || [])) {
      if (!serviceIds.has(cd.service_id)) {
        add('error', 'Feriados', `Exceção na data ${cd.date} referencia service_id inexistente "${cd.service_id}".`);
      }
      if (!isValidDate(cd.date)) {
        add('error', 'Feriados', `Data inválida em calendar_dates.txt: "${cd.date}".`);
      }
      const key = `${cd.date}::${cd.service_id}`;
      if (seenCalDates.has(key)) {
        add('error', 'Duplicidade', `Exceção duplicada em calendar_dates.txt para ${cd.date} / "${cd.service_id}".`);
      }
      seenCalDates.add(key);
    }

    // 3. Linhas (routes.txt)
    const routeIds = new Set();
    const routesMap = new Map();
    if (!feed.routes?.length) {
      add('error', 'Linha', 'Nenhuma linha cadastrada em routes.txt.');
    } else {
      for (const r of feed.routes) {
        if (routeIds.has(r.route_id)) {
          add('error', 'Duplicidade', `route_id duplicado: "${r.route_id}".`);
        }
        routeIds.add(r.route_id);
        routesMap.set(r.route_id, r);
        if (!r.route_short_name?.trim() && !r.route_long_name?.trim()) {
          add('error', 'Linha', `Linha "${r.route_id}" sem nome curto nem nome completo.`);
        }
        const hex = String(r.route_color || '').replace('#', '');
        if (hex && !/^[0-9a-fA-F]{6}$/.test(hex)) {
          add('warn', 'Linha', `Linha "${r.route_id}" com cor hexadecimal inválida: "${r.route_color}".`);
        }
      }
    }

    const routesWithVar = new Set((feed.variations || []).map((v) => v.route_id));
    const orphanRoutes = (feed.routes || []).filter((r) => !routesWithVar.has(r.route_id));
    if (orphanRoutes.length) {
      add(
        'warn',
        'Linha',
        `${orphanRoutes.length} linha(s) sem nenhuma variação cadastrada.`,
        orphanRoutes.map((r) => r.route_short_name || r.route_id).join(', ')
      );
    }

    // 4. Pontos de Onibus (stops.txt) e duplicidade espacial (< 3 m)
    const stopIds = new Set();
    const stopsMap = new Map();
    if (!feed.stops?.length) {
      add('error', 'Parada', 'Nenhum ponto de ônibus cadastrado em stops.txt.');
    } else {
      for (const s of feed.stops) {
        const sid = String(s.stop_id);
        if (stopIds.has(sid)) {
          add('error', 'Duplicidade', `stop_id duplicado: "${sid}".`);
        }
        stopIds.add(sid);
        stopsMap.set(sid, s);
        if (!s.stop_name?.trim()) {
          add('warn', 'Parada', `Ponto #${sid} sem stop_name preenchido.`);
        }
        if (
          isNaN(s.stop_lat) || isNaN(s.stop_lon) ||
          Math.abs(s.stop_lat) > 90 || Math.abs(s.stop_lon) > 180 ||
          (s.stop_lat === 0 && s.stop_lon === 0)
        ) {
          add('error', 'Parada', `Coordenadas inválidas no ponto #${sid} (${s.stop_lat}, ${s.stop_lon}).`);
        }
      }

      // Paradas fisicamente sobrepostas (< 3 m)
      const nearPairs = [];
      const stopsArr = feed.stops;
      for (let i = 0; i < stopsArr.length; i++) {
        for (let j = i + 1; j < stopsArr.length; j++) {
          const a = stopsArr[i];
          const b = stopsArr[j];
          if (Math.abs(a.stop_lat - b.stop_lat) > 0.00005 || Math.abs(a.stop_lon - b.stop_lon) > 0.00005) continue;
          const dist = haversineMeters(a.stop_lat, a.stop_lon, b.stop_lat, b.stop_lon);
          if (dist < 3) {
            nearPairs.push(`#${a.stop_id} (${a.stop_name}) e #${b.stop_id} (${b.stop_name}) a ${dist.toFixed(1)}m`);
          }
        }
      }
      if (nearPairs.length) {
        add(
          'warn',
          'Duplicidade',
          `${nearPairs.length} par(es) de pontos muito próximos (< 3m).`,
          nearPairs.slice(0, 12).join('; ') + (nearPairs.length > 12 ? ` ... (+${nearPairs.length - 12})` : '')
        );
      }
    }

    // 5. Variacoes, shapes, paradas, duplicidades de horario e velocidade media
    const usedStops = new Set();
    const seenVarIds = new Set();

    for (const v of (feed.variations || [])) {
      const rObj = routesMap.get(v.route_id);
      const vLabel = rObj ? `${rObj.route_short_name} / ${v.id}` : v.id;

      if (seenVarIds.has(v.id)) {
        add('error', 'Duplicidade', `ID de variação/shape duplicado: "${v.id}".`);
      }
      seenVarIds.add(v.id);

      if (!routeIds.has(v.route_id)) {
        add('error', 'Variação', `Variação "${v.id}" aponta para route_id inexistente "${v.route_id}".`);
      }

      const hasShape = Boolean(v.shape && v.shape.length >= 2);
      if (!hasShape) {
        add('warn', 'Shape', `Variação "${vLabel}" está sem traçado de shape desenhado.`);
      }

      const sids = (v.stop_ids || []).map(String);
      if (sids.length < 2) {
        add('error', 'Parada', `Variação "${vLabel}" possui menos de 2 paradas (${sids.length}).`);
      }

      const missingRefs = [];
      const consecDups = [];
      const farStops = [];

      sids.forEach((sid, idx) => {
        if (!stopIds.has(sid)) {
          missingRefs.push(`#${sid}`);
        } else {
          usedStops.add(sid);
          const stopObj = stopsMap.get(sid);
          if (hasShape && stopObj) {
            const distToShape = pointToPolylineMeters(stopObj.stop_lat, stopObj.stop_lon, v.shape);
            if (distToShape > 150) {
              farStops.push(`#${sid} (${Math.round(distToShape)}m)`);
            }
          }
        }
        if (idx > 0 && sid === sids[idx - 1]) {
          consecDups.push(`#${sid} (posições ${idx} e ${idx + 1})`);
        }
      });

      if (missingRefs.length) {
        add('error', 'Parada', `Variação "${vLabel}" referencia ponto(s) excluído(s).`, missingRefs.join(', '));
      }
      if (consecDups.length) {
        add('warn', 'Duplicidade', `Variação "${vLabel}" tem parada repetida consecutivamente.`, consecDups.join(', '));
      }
      if (farStops.length) {
        add('warn', 'Shape', `Variação "${vLabel}" tem ${farStops.length} parada(s) a mais de 150m do shape.`, farStops.slice(0, 10).join(', ') + (farStops.length > 10 ? ` ... (+${farStops.length - 10})` : ''));
      }

      const tt = v.timetable || [];
      if (!tt.length) {
        add('warn', 'Horário', `Variação "${vLabel}" não possui nenhum horário cadastrado.`);
        continue;
      }

      const distMeters = calcVariationDistanceMeters(v, stopsMap);
      const distKm = distMeters / 1000;
      const seenTrips = new Map();

      for (const row of tt) {
        const svc = row.service_id;
        if (!serviceIds.has(svc)) {
          add('error', 'Calendário', `Variação "${vLabel}" (${row.departure}) usa service_id inexistente "${svc}".`);
        }

        const tDep = timeToSeconds(row.departure);
        const tArr = timeToSeconds(row.arrival);
        if (tDep === null || tArr === null) {
          add('error', 'Horário', `Horário inválido em "${vLabel}" (${svc}): partida="${row.departure}", chegada="${row.arrival}".`);
          continue;
        }

        const tripKey = `${svc}::${row.departure}`;
        seenTrips.set(tripKey, (seenTrips.get(tripKey) || 0) + 1);

        let durSec = tArr - tDep;
        if (durSec < 0) durSec += 86400;
        const durMin = durSec / 60;

        if (durSec === 0) {
          add('error', 'Horário', `Duração zero em "${vLabel}" (${svc} ${row.departure} -> ${row.arrival}).`);
          continue;
        }
        if (durMin > 240) {
          add('warn', 'Horário', `Duração acima de 4h (${Math.round(durMin)} min) em "${vLabel}" (${svc} ${row.departure} -> ${row.arrival}). Verifique se chegada não está invertida.`);
        }

        if (distKm >= 0.3) {
          const speedKmh = distKm / (durSec / 3600);
          if (speedKmh > 120) {
            add(
              'error',
              'Velocidade',
              `Velocidade irreal (${speedKmh.toFixed(1)} km/h) em "${vLabel}"`,
              `${svc} | ${row.departure} -> ${row.arrival} (${distKm.toFixed(2)} km em ${Math.round(durMin)} min).`
            );
          } else if (speedKmh > 80) {
            add(
              'warn',
              'Velocidade',
              `Velocidade alta (${speedKmh.toFixed(1)} km/h) em "${vLabel}"`,
              `${svc} | ${row.departure} -> ${row.arrival} (${distKm.toFixed(2)} km em ${Math.round(durMin)} min).`
            );
          } else if (speedKmh < 5) {
            add(
              'warn',
              'Velocidade',
              `Velocidade muito baixa (${speedKmh.toFixed(1)} km/h) em "${vLabel}"`,
              `${svc} | ${row.departure} -> ${row.arrival} (${distKm.toFixed(2)} km em ${Math.round(durMin)} min).`
            );
          }
        }
      }

      const dupTripLabels = [];
      for (const [k, cnt] of seenTrips.entries()) {
        if (cnt > 1) {
          const [svc, dep] = k.split('::');
          dupTripLabels.push(`${svc} ${dep} (${cnt}x)`);
        }
      }
      if (dupTripLabels.length) {
        add('warn', 'Duplicidade', `Variação "${vLabel}" possui horário(s) de partida duplicado(s).`, dupTripLabels.join(', '));
      }
    }

    // Pontos orfaos (listando ate 15)
    const unusedStops = (feed.stops || []).filter((s) => !usedStops.has(String(s.stop_id)));
    if (unusedStops.length > 0) {
      add(
        'warn',
        'Parada',
        `${unusedStops.length} ponto(s) de ônibus não são usados por nenhuma linha.`,
        unusedStops.slice(0, 15).map((s) => `#${s.stop_id} (${s.stop_name})`).join(', ') +
          (unusedStops.length > 15 ? ` ... (+${unusedStops.length - 15})` : '')
      );
    }

    // Ordenar: erros primeiro, depois avisos, depois ok
    const rank = { error: 0, warn: 1, ok: 2 };
    items.sort((a, b) => rank[a.level] - rank[b.level]);

    if (!items.length) {
      add('ok', 'Geral', 'Nenhum erro ou aviso encontrado. O GTFS está consistente para exportação.');
    }

    return items;
  }

  return {
    timeToSeconds,
    normalizeTimeInput,
    secondsToGtfsTime,
    secondsToHHMM,
    calcDurationMinutes,
    addMinutesToTime,
    sortTimetable,
    inferDirectionId,
    inferDefaultDuration,
    findOppositeVariation,
    suggestNextDepartureFromOpposite,
    haversineMeters,
    polylineLengthMeters,
    calcVariationDistanceMeters,
    cleanStopHeadsign,
    generateId,
    importGtfsZip,
    exportGtfsZip,
    buildStopScheduleIndex,
    validateFeed
  };
})();
