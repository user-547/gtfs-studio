/**
 * gtfs-engine.js
 * Leitura e geracao de arquivos GTFS (.zip), ordenacao de horarios,
 * suporte a calendar_dates.txt, calculo de passagem nos pontos e validacao.
 */

const GtfsEngine = (() => {
  // ==================== UTILITARIOS DE TEMPO E DISTANCIA ====================

  function timeToSeconds(str) {
    if (!str) return null;
    const clean = String(str).trim();
    const parts = clean.split(':').map(Number);
    if (parts.length < 2 || parts.some(isNaN)) return null;
    const h = parts[0];
    const m = parts[1];
    const s = parts[2] || 0;
    return h * 3600 + m * 60 + s;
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
    variations.forEach((v) => sortTimetable(v.timetable));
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

    // 1. agency.txt
    const agencyHeaders = ['agency_id', 'agency_name', 'agency_url', 'agency_timezone', 'agency_lang'];
    zip.file('agency.txt', toCsvText(agencyHeaders, feed.agency));

    // 2. calendar.txt
    const calHeaders = ['service_id', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'start_date', 'end_date'];
    zip.file('calendar.txt', toCsvText(calHeaders, feed.calendar));

    // 3. calendar_dates.txt (quando houver excecoes/feriados cadastrados)
    const calDates = (feed.calendar_dates || [])
      .filter((cd) => cd.service_id && cd.date)
      .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.service_id).localeCompare(String(b.service_id)));
    if (calDates.length > 0) {
      zip.file('calendar_dates.txt', toCsvText(['service_id', 'date', 'exception_type'], calDates));
    }

    // 4. feed_info.txt
    const fiHeaders = ['feed_publisher_name', 'feed_publisher_url', 'feed_lang', 'feed_start_date', 'feed_end_date', 'feed_version', 'feed_contact_email', 'feed_contact_url'];
    zip.file('feed_info.txt', toCsvText(fiHeaders, [feed.feed_info]));

    // 5. routes.txt
    const routeHeaders = ['route_id', 'agency_id', 'route_short_name', 'route_long_name', 'route_type', 'route_color', 'route_text_color'];
    const cleanRoutes = feed.routes.map((r) => ({
      ...r,
      route_color: String(r.route_color || '001a67').replace('#', ''),
      route_text_color: String(r.route_text_color || 'FFFFFF').replace('#', '')
    }));
    zip.file('routes.txt', toCsvText(routeHeaders, cleanRoutes));

    // 6. stops.txt
    const stopHeaders = ['stop_id', 'stop_name', 'stop_lat', 'stop_lon'];
    zip.file('stops.txt', toCsvText(stopHeaders, feed.stops));

    // 7. trips.txt, stop_times.txt, shapes.txt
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

  // ==================== CALCULO DE VIAGENS PARA O VISUALIZADOR ====================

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

  // ==================== VERIFICACAO DO FEED ====================

  function validateFeed(feed) {
    const items = [];
    const routeIds = new Set(feed.routes.map((r) => r.route_id));
    const stopIds = new Set(feed.stops.map((s) => s.stop_id));
    const serviceIds = new Set(feed.calendar.map((c) => c.service_id));

    if (!feed.agency.length) items.push({ level: 'error', msg: 'Nenhuma empresa operadora cadastrada em agency.txt.' });
    if (!feed.calendar.length) items.push({ level: 'error', msg: 'Nenhum calendário de serviço cadastrado em calendar.txt.' });
    if (!feed.routes.length) items.push({ level: 'error', msg: 'Nenhuma linha cadastrada.' });
    if (!feed.stops.length) items.push({ level: 'error', msg: 'Nenhum ponto de ônibus cadastrado.' });

    const routesWithVar = new Set(feed.variations.map((v) => v.route_id));
    const orphanRoutes = feed.routes.filter((r) => !routesWithVar.has(r.route_id));
    if (orphanRoutes.length) {
      items.push({ level: 'warn', msg: `${orphanRoutes.length} linha(s) sem variações: ${orphanRoutes.map((r) => r.route_short_name).join(', ')}.` });
    }

    let missingShape = 0;
    let missingStops = 0;
    let missingTT = 0;
    let invalidServiceRefs = 0;
    let missingStopRefs = 0;
    const usedStops = new Set();

    for (const v of feed.variations) {
      if (!routeIds.has(v.route_id)) {
        items.push({ level: 'error', msg: `Variação "${v.id}" aponta para linha inexistente "${v.route_id}".` });
      }
      if (!v.shape || v.shape.length < 2) missingShape++;
      if (!v.stop_ids || v.stop_ids.length < 2) missingStops++;
      if (!v.timetable || v.timetable.length === 0) missingTT++;
      for (const sid of (v.stop_ids || [])) {
        if (!stopIds.has(String(sid))) missingStopRefs++;
        else usedStops.add(String(sid));
      }
      for (const row of (v.timetable || [])) {
        if (!serviceIds.has(row.service_id)) invalidServiceRefs++;
      }
    }

    for (const cd of (feed.calendar_dates || [])) {
      if (!serviceIds.has(cd.service_id)) {
        items.push({ level: 'error', msg: `Exceção de feriado na data ${cd.date} usa service_id inexistente "${cd.service_id}".` });
      }
    }

    if (missingShape) items.push({ level: 'warn', msg: `${missingShape} variação(ões) sem traçado de shape desenhado.` });
    if (missingStops) items.push({ level: 'error', msg: `${missingStops} variação(ões) com menos de 2 pontos de ônibus selecionados.` });
    if (missingTT) items.push({ level: 'warn', msg: `${missingTT} variação(ões) sem nenhum horário na tabela.` });
    if (missingStopRefs) items.push({ level: 'error', msg: `${missingStopRefs} referência(s) a pontos de ônibus excluídos nas variações.` });
    if (invalidServiceRefs) items.push({ level: 'error', msg: `${invalidServiceRefs} horário(s) usando service_id que não existe em calendar.txt.` });

    const unusedStops = feed.stops.length - usedStops.size;
    if (unusedStops > 0) {
      items.push({ level: 'warn', msg: `${unusedStops} ponto(s) de ônibus cadastrados não estão vinculados a nenhuma linha.` });
    }

    if (!items.length) {
      items.push({ level: 'ok', msg: 'Nenhum erro estrutural encontrado. O GTFS está pronto para exportação.' });
    } else if (!items.some((i) => i.level === 'error')) {
      items.unshift({ level: 'ok', msg: 'Sem erros críticos. Verifique apenas os avisos abaixo.' });
    }

    return items;
  }

  return {
    timeToSeconds,
    secondsToGtfsTime,
    secondsToHHMM,
    calcDurationMinutes,
    sortTimetable,
    inferDirectionId,
    haversineMeters,
    polylineLengthMeters,
    cleanStopHeadsign,
    generateId,
    importGtfsZip,
    exportGtfsZip,
    buildStopScheduleIndex,
    validateFeed
  };
})();
