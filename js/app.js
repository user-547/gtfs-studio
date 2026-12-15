/**
 * app.js — Controlador Principal do GTFS Studio
 * Toda edição feita diretamente no painel:
 * - Meus Feeds, Criar GTFS, Importação/Engenharia Reversa (.zip)
 * - Linhas & Variações (atualização em cascata automática por padrão)
 * - Mapa GIS limpo: Selecionar Paradas + botão único dinâmico (Editar Shape / Desenhar Shape) + Excluir Shape
 * - Tabela de Horários Editável sempre ordenada em ordem crescente de partida
 * - Pontos de Ônibus e Configurações do Feed
 */

const App = (() => {
  const state = {
    feeds: [],
    activeFeed: null,
    currentView: 'my-feeds',
    selectedRouteId: null,
    selectedVariationId: null,
    activeVarTab: 'gis', // 'gis' | 'timetable'
    gisMode: 'stops', // 'stops' | 'edit-shape' | 'draw-shape'
    showAllStops: true,
    ttFilterService: 'ALL',
    selectedStopId: null,
    stopsAddMode: false,
    stopsDragMode: false,
    saveTimer: null
  };

  // ==================== HELPERS DE UI ====================

  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function refreshIcons() {
    if (typeof lucide !== 'undefined') lucide.createIcons();
  }

  function showToast(msg, type = 'info') {
    const container = $('toast-container');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s';
      setTimeout(() => el.remove(), 260);
    }, 3400);
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function formatDateBR(iso) {
    if (!iso) return '—';
    try {
      return new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
    } catch {
      return iso;
    }
  }

  function scheduleSave(immediate = false) {
    if (!state.activeFeed) return;
    const ind = $('save-status-indicator');
    if (ind) ind.innerHTML = `<span class="dot-saved" style="background:#f59e0b"></span> Salvando...`;
    clearTimeout(state.saveTimer);
    const doSave = async () => {
      try {
        await FeedStorage.saveFeed(state.activeFeed);
        const idx = state.feeds.findIndex((f) => f.id === state.activeFeed.id);
        if (idx >= 0) state.feeds[idx] = state.activeFeed;
        else state.feeds.unshift(state.activeFeed);
        updateSidebarCounters();
        if (ind) ind.innerHTML = `<span class="dot-saved"></span> Salvo no navegador`;
      } catch (err) {
        console.error(err);
        showToast('Erro ao salvar no navegador: ' + err.message, 'error');
      }
    };
    if (immediate) doSave();
    else state.saveTimer = setTimeout(doSave, 350);
  }

  // ==================== NAVEGAÇÃO ====================

  function switchView(viewId) {
    state.currentView = viewId;
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
    const target = $(`view-${viewId}`);
    if (target) target.classList.add('active');

    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewId);
    });

    if (viewId === 'my-feeds') renderMyFeeds();
    if (viewId === 'create-gtfs') renderCreateGtfsOptions();
    if (viewId === 'feed-overview') renderOverview();
    if (viewId === 'feed-routes') {
      renderRoutesList();
      if (state.selectedRouteId) renderRouteDetail(false);
      MapEditor.invalidateVariationMap();
    }
    if (viewId === 'feed-stops') {
      initStopsView();
    }
    if (viewId === 'feed-config') {
      renderConfigsView();
    }
    refreshIcons();
  }

  function updateSidebarCounters() {
    $('badge-feeds-count').textContent = state.feeds.length;
    if (state.activeFeed) {
      $('active-feed-nav').classList.remove('hidden');
      $('sidebar-btn-export').classList.remove('hidden');
      $('sidebar-active-feed-name').textContent = state.activeFeed.name;
      $('badge-routes-count').textContent = state.activeFeed.routes.length;
      $('badge-stops-count').textContent = state.activeFeed.stops.length;
    } else {
      $('active-feed-nav').classList.add('hidden');
      $('sidebar-btn-export').classList.add('hidden');
    }
  }

  async function openFeed(feedId, targetView = 'feed-routes') {
    const feed = await FeedStorage.getFeed(feedId);
    if (!feed) {
      showToast('Feed não encontrado.', 'error');
      return;
    }
    state.activeFeed = feed;
    state.selectedRouteId = feed.routes[0]?.route_id || null;
    state.selectedVariationId = null;
    state.selectedStopId = null;
    state.ttFilterService = 'ALL';
    if (state.selectedRouteId) {
      const vars = feed.variations.filter((v) => v.route_id === state.selectedRouteId);
      state.selectedVariationId = vars[0]?.id || null;
    }
    updateSidebarCounters();
    switchView(targetView);
  }

  // ==================== VIEW 1: MEUS FEEDS ====================

  function renderMyFeeds() {
    const grid = $('feeds-grid');
    if (!state.feeds.length) {
      grid.innerHTML = `
        <div class="card" style="grid-column: 1 / -1; text-align:center; padding: 48px;">
          <h3>Nenhum feed salvo ainda</h3>
          <p class="muted" style="margin: 8px 0 16px;">Crie um novo feed, restaure o Feed Base ou importe um arquivo GTFS (.zip).</p>
        </div>`;
      return;
    }

    grid.innerHTML = state.feeds.map((f) => {
      const isActive = state.activeFeed?.id === f.id;
      const tripsCount = (f.variations || []).reduce((acc, v) => acc + (v.timetable?.length || 0), 0);
      return `
        <div class="feed-card ${isActive ? 'is-active' : ''}">
          <div class="feed-card-top">
            <div>
              <div class="feed-card-title">${escapeHtml(f.name)}</div>
              <div class="muted" style="font-size:11.5px; margin-top:2px;">
                Versão: <code>${escapeHtml(f.feed_info?.feed_version || '—')}</code>
                ${f.feed_info?.feed_publisher_name ? ' • ' + escapeHtml(f.feed_info.feed_publisher_name) : ''}
              </div>
            </div>
            ${isActive ? '<span class="feed-tag">Aberto</span>' : (f.isDefault ? '<span class="feed-tag">Base</span>' : '')}
          </div>
          <div class="feed-card-desc">${escapeHtml(f.description || 'Sem descrição.')}</div>
          <div class="feed-card-stats">
            <div><div class="feed-stat-val">${f.routes?.length || 0}</div><div class="feed-stat-lbl">Linhas</div></div>
            <div><div class="feed-stat-val">${f.variations?.length || 0}</div><div class="feed-stat-lbl">Variações</div></div>
            <div><div class="feed-stat-val">${f.stops?.length || 0}</div><div class="feed-stat-lbl">Pontos</div></div>
            <div><div class="feed-stat-val">${tripsCount}</div><div class="feed-stat-lbl">Viagens</div></div>
          </div>
          <div class="feed-card-meta">
            <span>Vigência: ${escapeHtml(f.feed_info?.feed_start_date || '—')} a ${escapeHtml(f.feed_info?.feed_end_date || '—')}</span>
            <span>Atualizado: ${formatDateBR(f.updatedAt)}</span>
          </div>
          <div class="feed-card-actions">
            <button class="btn btn-sm btn-primary" data-feed-action="open" data-id="${escapeHtml(f.id)}">
              <i data-lucide="folder-open"></i> Abrir Editor
            </button>
            <button class="btn btn-sm btn-secondary" data-feed-action="export-zip" data-id="${escapeHtml(f.id)}" title="Baixar GTFS (.zip)">
              <i data-lucide="download"></i> .zip
            </button>
            <button class="btn btn-sm btn-ghost" data-feed-action="clone" data-id="${escapeHtml(f.id)}" title="Duplicar feed">
              <i data-lucide="copy"></i>
            </button>
            <button class="btn btn-sm btn-ghost" data-feed-action="rename" data-id="${escapeHtml(f.id)}" title="Renomear feed">
              <i data-lucide="pencil"></i>
            </button>
            <button class="btn btn-sm btn-ghost" data-feed-action="backup-json" data-id="${escapeHtml(f.id)}" title="Exportar backup .json">
              <i data-lucide="file-json"></i>
            </button>
            <button class="btn btn-sm btn-danger-ghost" data-feed-action="delete" data-id="${escapeHtml(f.id)}" title="Excluir feed">
              <i data-lucide="trash-2"></i>
            </button>
          </div>
        </div>
      `;
    }).join('');
    refreshIcons();
  }

  async function handleFeedCardAction(action, feedId) {
    const feed = await FeedStorage.getFeed(feedId);
    if (!feed) return;

    if (action === 'open') {
      await openFeed(feedId, 'feed-routes');
    } else if (action === 'export-zip') {
      await exportFeedAsZip(feed);
    } else if (action === 'backup-json') {
      const blob = new Blob([JSON.stringify(feed, null, 2)], { type: 'application/json' });
      const slug = feed.name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
      downloadBlob(blob, `${slug}_backup.json`);
      showToast('Backup .json baixado!', 'success');
    } else if (action === 'clone') {
      const newName = prompt('Nome para a cópia deste feed:', `${feed.name} (Cópia)`);
      if (!newName || !newName.trim()) return;
      const copy = JSON.parse(JSON.stringify(feed));
      copy.id = GtfsEngine.generateId('feed');
      copy.name = newName.trim();
      copy.isDefault = false;
      copy.createdAt = new Date().toISOString();
      await FeedStorage.saveFeed(copy);
      state.feeds = await FeedStorage.getAllFeeds();
      updateSidebarCounters();
      renderMyFeeds();
      showToast(`Feed "${copy.name}" duplicado com sucesso!`, 'success');
    } else if (action === 'rename') {
      const newName = prompt('Novo nome do feed:', feed.name);
      if (!newName || !newName.trim()) return;
      feed.name = newName.trim();
      await FeedStorage.saveFeed(feed);
      if (state.activeFeed?.id === feed.id) state.activeFeed.name = feed.name;
      state.feeds = await FeedStorage.getAllFeeds();
      updateSidebarCounters();
      renderMyFeeds();
      showToast('Feed renomeado!', 'success');
    } else if (action === 'delete') {
      if (!confirm(`Tem certeza que deseja excluir o feed "${feed.name}"? Esta ação não pode ser desfeita.`)) return;
      await FeedStorage.deleteFeed(feed.id);
      if (state.activeFeed?.id === feed.id) {
        state.activeFeed = null;
        state.selectedRouteId = null;
        state.selectedVariationId = null;
      }
      state.feeds = await FeedStorage.getAllFeeds();
      updateSidebarCounters();
      renderMyFeeds();
      showToast('Feed excluído.', 'info');
    }
  }

  // ==================== VIEW 2: CRIAR GTFS ====================

  function renderCreateGtfsOptions() {
    const sel = $('clone-source-select');
    if (!state.feeds.length) {
      sel.innerHTML = `<option value="">Nenhum feed salvo disponível</option>`;
    } else {
      sel.innerHTML = state.feeds
        .map((f) => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.name)} (${f.routes.length} linhas)</option>`)
        .join('');
    }
    const todayTag = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    if (!$('clone-new-version').value) $('clone-new-version').value = todayTag;
  }

  async function handleCreateFromExisting(e) {
    e.preventDefault();
    const srcId = $('clone-source-select').value;
    const newName = $('clone-new-name').value.trim();
    const newVersion = $('clone-new-version').value.trim();
    const newDesc = $('clone-new-desc').value.trim();
    if (!srcId || !newName) {
      showToast('Selecione um feed de origem e informe um nome.', 'error');
      return;
    }
    const src = await FeedStorage.getFeed(srcId);
    if (!src) return;

    const cloned = JSON.parse(JSON.stringify(src));
    cloned.id = GtfsEngine.generateId('feed');
    cloned.name = newName;
    cloned.description = newDesc || `Criado a partir de "${src.name}".`;
    cloned.isDefault = false;
    cloned.createdAt = new Date().toISOString();
    if (newVersion && cloned.feed_info) cloned.feed_info.feed_version = newVersion;

    await FeedStorage.saveFeed(cloned);
    state.feeds = await FeedStorage.getAllFeeds();
    $('form-create-from-existing').reset();
    showToast(`Novo feed "${cloned.name}" criado a partir da base!`, 'success');
    await openFeed(cloned.id, 'feed-routes');
  }

  async function handleCreateBlank(e) {
    e.preventDefault();
    const name = $('blank-name').value.trim();
    const agencyName = $('blank-agency').value.trim();
    const publisher = $('blank-publisher').value.trim() || agencyName;
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const nextYear = `${new Date().getFullYear() + 1}1231`;

    const blankFeed = {
      id: GtfsEngine.generateId('feed'),
      name,
      description: 'Feed GTFS criado do zero no GTFS Studio.',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      isDefault: false,
      agency: [{
        agency_id: 'AGENCY_MAIN',
        agency_name: agencyName,
        agency_url: 'https://exemplo.gov.br/',
        agency_timezone: 'America/Sao_Paulo',
        agency_lang: 'pt'
      }],
      calendar: [
        { service_id: 'dias_uteis', monday: 1, tuesday: 1, wednesday: 1, thursday: 1, friday: 1, saturday: 0, sunday: 0, start_date: today, end_date: nextYear },
        { service_id: 'sabado', monday: 0, tuesday: 0, wednesday: 0, thursday: 0, friday: 0, saturday: 1, sunday: 0, start_date: today, end_date: nextYear },
        { service_id: 'domingo', monday: 0, tuesday: 0, wednesday: 0, thursday: 0, friday: 0, saturday: 0, sunday: 1, start_date: today, end_date: nextYear }
      ],
      feed_info: {
        feed_publisher_name: publisher,
        feed_publisher_url: 'https://exemplo.gov.br/',
        feed_lang: 'pt',
        feed_start_date: today,
        feed_end_date: nextYear,
        feed_version: today,
        feed_contact_email: '',
        feed_contact_url: ''
      },
      routes: [],
      stops: [],
      variations: []
    };

    await FeedStorage.saveFeed(blankFeed);
    state.feeds = await FeedStorage.getAllFeeds();
    $('form-create-blank').reset();
    showToast(`Feed em branco "${blankFeed.name}" criado!`, 'success');
    await openFeed(blankFeed.id, 'feed-config');
  }

  // ==================== VIEW 3: IMPORTAR / ENGENHARIA REVERSA (.ZIP) ====================

  async function handleGtfsZipFile(file) {
    if (!file) return;
    const prog = $('import-progress');
    const txt = $('import-progress-text');
    prog.classList.remove('hidden');
    txt.textContent = `Analisando ${file.name}...`;
    try {
      const feed = await GtfsEngine.importGtfsZip(file, (step) => {
        txt.textContent = step;
      });
      await FeedStorage.saveFeed(feed);
      state.feeds = await FeedStorage.getAllFeeds();
      prog.classList.add('hidden');
      showToast(`GTFS importado com sucesso! (${feed.routes.length} linhas, ${feed.variations.length} variações)`, 'success');
      await openFeed(feed.id, 'feed-overview');
    } catch (err) {
      prog.classList.add('hidden');
      console.error(err);
      showToast('Erro na importação do GTFS: ' + err.message, 'error');
    }
  }

  // ==================== VIEW 4: VISÃO GERAL & EXPORTAR ====================

  function renderOverview() {
    const f = state.activeFeed;
    if (!f) return;

    $('overview-feed-title').textContent = f.name;
    $('overview-feed-desc').textContent = f.description || '';

    const totalTrips = f.variations.reduce((a, v) => a + (v.timetable?.length || 0), 0);
    const totalShapeKm = f.variations.reduce((a, v) => a + GtfsEngine.polylineLengthMeters(v.shape || []), 0) / 1000;

    $('overview-kpis').innerHTML = `
      <div class="kpi-card"><div class="kpi-label">Linhas (routes.txt)</div><div class="kpi-value">${f.routes.length}</div></div>
      <div class="kpi-card"><div class="kpi-label">Variações / Itinerários</div><div class="kpi-value">${f.variations.length}</div></div>
      <div class="kpi-card"><div class="kpi-label">Pontos de Ônibus</div><div class="kpi-value">${f.stops.length}</div></div>
      <div class="kpi-card"><div class="kpi-label">Viagens (trips.txt)</div><div class="kpi-value">${totalTrips}</div></div>
      <div class="kpi-card"><div class="kpi-label">Extensão Total de Shapes</div><div class="kpi-value">${totalShapeKm.toFixed(1)} km</div></div>
    `;

    const checks = GtfsEngine.validateFeed(f);
    $('validation-report').innerHTML = checks.map((c) => `
      <div class="val-item ${c.level}">
        <i data-lucide="${c.level === 'ok' ? 'check-circle-2' : c.level === 'warn' ? 'alert-triangle' : 'x-circle'}"></i>
        <span>${escapeHtml(c.msg)}</span>
      </div>
    `).join('');

    const fi = f.feed_info || {};
    const ag = f.agency?.[0] || {};
    $('overview-meta').innerHTML = `
      <div class="meta-row"><span>Publicador</span><span>${escapeHtml(fi.feed_publisher_name || '—')}</span></div>
      <div class="meta-row"><span>Operadora Principal</span><span>${escapeHtml(ag.agency_name || '—')}</span></div>
      <div class="meta-row"><span>Versão do Feed</span><span>${escapeHtml(fi.feed_version || '—')}</span></div>
      <div class="meta-row"><span>Início da Vigência</span><span>${escapeHtml(fi.feed_start_date || '—')}</span></div>
      <div class="meta-row"><span>Fim da Vigência</span><span>${escapeHtml(fi.feed_end_date || '—')}</span></div>
      <div class="meta-row"><span>Contato</span><span>${escapeHtml(fi.feed_contact_email || '—')}</span></div>
      <div class="meta-row"><span>Calendários Ativos</span><span>${f.calendar.map((c) => c.service_id).join(', ') || '—'}</span></div>
    `;
    refreshIcons();
  }

  async function exportFeedAsZip(feed) {
    if (!feed) return;
    try {
      showToast('Gerando arquivo GTFS (.zip)...', 'info');
      const blob = await GtfsEngine.exportGtfsZip(feed);
      const now = new Date();
      const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
      const slug = feed.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
      downloadBlob(blob, `gtfs_${slug || 'feed'}_${stamp}.zip`);
      showToast('GTFS (.zip) gerado e baixado com sucesso!', 'success');
    } catch (err) {
      console.error(err);
      showToast('Erro ao gerar GTFS: ' + err.message, 'error');
    }
  }

  // ==================== VIEW 5: LINHAS & VARIAÇÕES ====================

  function getSelectedRoute() {
    return state.activeFeed?.routes.find((r) => r.route_id === state.selectedRouteId) || null;
  }

  function getSelectedVariation() {
    return state.activeFeed?.variations.find((v) => v.id === state.selectedVariationId) || null;
  }

  function variationHasShape(v) {
    return Boolean(v && Array.isArray(v.shape) && v.shape.length >= 2);
  }

  function renderRoutesList() {
    const f = state.activeFeed;
    if (!f) return;
    const q = ($('route-search-input').value || '').trim().toLowerCase();

    const filtered = f.routes.filter((r) =>
      !q ||
      r.route_id.toLowerCase().includes(q) ||
      r.route_short_name.toLowerCase().includes(q) ||
      r.route_long_name.toLowerCase().includes(q)
    );

    const container = $('routes-list');
    if (!filtered.length) {
      container.innerHTML = `<div class="muted" style="padding:16px; text-align:center;">Nenhuma linha encontrada.</div>`;
      return;
    }

    container.innerHTML = filtered.map((r) => {
      const vars = f.variations.filter((v) => v.route_id === r.route_id);
      const trips = vars.reduce((a, v) => a + (v.timetable?.length || 0), 0);
      const active = r.route_id === state.selectedRouteId ? 'active' : '';
      const bg = `#${(r.route_color || '0074ff').replace('#', '')}`;
      const fg = `#${(r.route_text_color || 'FFFFFF').replace('#', '')}`;
      return `
        <div class="route-list-item ${active}" data-route-id="${escapeHtml(r.route_id)}">
          <span class="route-badge" style="background:${bg};color:${fg};">${escapeHtml(r.route_short_name)}</span>
          <div class="route-item-text">
            <div class="route-item-name" title="${escapeHtml(r.route_long_name)}">${escapeHtml(r.route_long_name || r.route_id)}</div>
            <div class="route-item-meta">${vars.length} variação(ões) • ${trips} viagens</div>
          </div>
        </div>
      `;
    }).join('');
  }

  function selectRoute(routeId) {
    state.selectedRouteId = routeId;
    const vars = state.activeFeed.variations.filter((v) => v.route_id === routeId);
    state.selectedVariationId = vars[0]?.id || null;
    state.gisMode = 'stops';
    state.ttFilterService = 'ALL';
    renderRoutesList();
    renderRouteDetail(true);
  }

  function renderRouteDetail(fitMap = false) {
    const route = getSelectedRoute();
    if (!route) {
      $('route-empty-state').classList.remove('hidden');
      $('route-detail-content').classList.add('hidden');
      return;
    }

    $('route-empty-state').classList.add('hidden');
    $('route-detail-content').classList.remove('hidden');

    const bg = `#${(route.route_color || '0074ff').replace('#', '')}`;
    const fg = `#${(route.route_text_color || 'FFFFFF').replace('#', '')}`;
    const badge = $('detail-route-badge');
    badge.textContent = route.route_short_name;
    badge.style.background = bg;
    badge.style.color = fg;

    $('detail-route-name').textContent = route.route_long_name || route.route_short_name;
    $('detail-route-id-pill').textContent = `route_id: ${route.route_id}`;

    const vars = state.activeFeed.variations.filter((v) => v.route_id === route.route_id);
    const totalTrips = vars.reduce((a, v) => a + (v.timetable?.length || 0), 0);
    $('detail-route-stats').textContent = `${vars.length} variação(ões) • ${totalTrips} viagens cadastradas`;

    const tabsEl = $('variations-tabs');
    tabsEl.innerHTML = vars.map((v) => {
      const isActive = v.id === state.selectedVariationId ? 'active' : '';
      return `
        <button class="var-tab ${isActive}" data-var-id="${escapeHtml(v.id)}">
          <span>${escapeHtml(v.name || v.id)}</span>
          <span class="var-tab-meta">${v.stop_ids.length} pts • ${v.timetable.length} hor</span>
        </button>
      `;
    }).join('');

    if (!vars.length) {
      $('variation-empty-state').classList.remove('hidden');
      $('variation-editor').classList.add('hidden');
      return;
    }

    if (!vars.some((v) => v.id === state.selectedVariationId)) {
      state.selectedVariationId = vars[0].id;
    }

    $('variation-empty-state').classList.add('hidden');
    $('variation-editor').classList.remove('hidden');
    renderVariationEditor(fitMap);
  }

  function renderVariationEditor(fitMap = false) {
    const v = getSelectedVariation();
    const route = getSelectedRoute();
    if (!v || !route) return;

    const hasShape = variationHasShape(v);

    // Garante coerência do modo GIS: nunca permite desenhar se já existe shape, nem editar se não existe
    if (hasShape && state.gisMode === 'draw-shape') state.gisMode = 'edit-shape';
    if (!hasShape && state.gisMode === 'edit-shape') state.gisMode = 'draw-shape';

    $('var-tt-count').textContent = v.timetable.length;
    $('var-headsign-input').value = v.headsign || '';

    // Sub-abas GIS vs Timetable
    document.querySelectorAll('.subtab-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.vartab === state.activeVarTab);
    });
    $('vartab-gis').classList.toggle('active', state.activeVarTab === 'gis');
    $('vartab-timetable').classList.toggle('active', state.activeVarTab === 'timetable');

    // Botão dinâmico único de Shape: "Editar Shape" (se existe) ou "Desenhar Shape" (se foi excluído/vazio)
    $('tool-mode-stops').classList.toggle('active', state.gisMode === 'stops');
    const shapeBtn = $('tool-mode-shape');
    if (hasShape) {
      shapeBtn.innerHTML = `<i data-lucide="spline"></i> <span>Editar Shape</span>`;
      shapeBtn.title = 'Arraste, adicione ou remova vértices do shape atual';
      shapeBtn.classList.toggle('active', state.gisMode === 'edit-shape');
    } else {
      shapeBtn.innerHTML = `<i data-lucide="pen-tool"></i> <span>Desenhar Shape</span>`;
      shapeBtn.title = 'Clique no mapa para desenhar o shape desta variação';
      shapeBtn.classList.toggle('active', state.gisMode === 'draw-shape');
    }
    $('btn-delete-shape').classList.toggle('hidden', !hasShape);

    const hintEl = $('gis-mode-hint');
    if (state.gisMode === 'stops') {
      hintEl.textContent = 'Modo Selecionar Paradas: clique nos ícones de ponto de ônibus no mapa na ordem da viagem. (Shift+Clique para repetir um ponto)';
    } else if (state.gisMode === 'edit-shape') {
      hintEl.textContent = 'Modo Editar Shape: arraste vértices, clique nos pontos translúcidos para criar curvas, ou clique com botão direito num vértice para removê-lo.';
    } else {
      hintEl.textContent = 'Modo Desenhar Shape: clique no mapa para traçar o trajeto e dê duplo clique para finalizar.';
    }

    const km = (GtfsEngine.polylineLengthMeters(v.shape || []) / 1000).toFixed(2);
    $('shape-stats-badge').textContent = `${km} km • ${(v.shape || []).length} vértices`;

    if (state.activeVarTab === 'gis') {
      MapEditor.initVariationMap('variation-map', {
        onStopToggle: handleMapStopToggle,
        onShapeChanged: handleMapShapeChanged
      });
      MapEditor.invalidateVariationMap();
      MapEditor.renderVariation({
        variation: v,
        routeColor: route.route_color || '2563eb',
        allStops: state.activeFeed.stops,
        showAllStops: state.showAllStops,
        mode: state.gisMode,
        fitBounds: fitMap
      });
      renderVariationStopsSequence();
    } else {
      renderTimetable();
    }
    refreshIcons();
  }

  function renderVariationStopsSequence() {
    const v = getSelectedVariation();
    if (!v) return;
    const stopsMap = new Map(state.activeFeed.stops.map((s) => [String(s.stop_id), s]));
    $('seq-stops-count').textContent = v.stop_ids.length;

    const listEl = $('var-stops-list');
    if (!v.stop_ids.length) {
      listEl.innerHTML = `<div class="muted" style="padding:18px; text-align:center; font-size:12.5px;">Nenhuma parada selecionada.<br><br>Clique nos ícones de ponto de ônibus no mapa na ordem em que o ônibus passa.</div>`;
      return;
    }

    listEl.innerHTML = v.stop_ids.map((sid, idx) => {
      const stop = stopsMap.get(String(sid));
      const name = stop ? stop.stop_name : `Ponto #${sid} (não encontrado)`;
      return `
        <div class="seq-item">
          <span class="seq-num">${idx + 1}</span>
          <div class="seq-info" data-seq-focus="${idx}">
            <div class="seq-name" title="${escapeHtml(name)}">${escapeHtml(name)}</div>
            <div class="seq-id">ID: ${escapeHtml(sid)}</div>
          </div>
          <div class="seq-btns">
            <button class="seq-btn" data-seq-move="up" data-idx="${idx}" title="Subir" ${idx === 0 ? 'disabled' : ''}>▲</button>
            <button class="seq-btn" data-seq-move="down" data-idx="${idx}" title="Descer" ${idx === v.stop_ids.length - 1 ? 'disabled' : ''}>▼</button>
            <button class="seq-btn del" data-seq-del="${idx}" title="Remover">✕</button>
          </div>
        </div>
      `;
    }).join('');
  }

  function handleMapStopToggle(stopId, forceAppend) {
    const v = getSelectedVariation();
    if (!v) return;
    const sid = String(stopId);
    const existingIdx = v.stop_ids.lastIndexOf(sid);

    if (existingIdx >= 0 && !forceAppend) {
      v.stop_ids.splice(existingIdx, 1);
    } else {
      v.stop_ids.push(sid);
    }
    scheduleSave();
    renderRouteDetail(false);
  }

  function handleMapShapeChanged(newCoords, exitDrawMode) {
    const v = getSelectedVariation();
    if (!v) return;
    v.shape = newCoords;
    if (exitDrawMode) {
      state.gisMode = 'edit-shape';
      showToast(`Shape desenhado com ${newCoords.length} vértices!`, 'success');
    }
    scheduleSave();
    const km = (GtfsEngine.polylineLengthMeters(v.shape || []) / 1000).toFixed(2);
    $('shape-stats-badge').textContent = `${km} km • ${v.shape.length} vértices`;
    if (exitDrawMode) renderVariationEditor(false);
  }

  // ==================== TIMETABLE EDITÁVEL (SEMPRE EM ORDEM CRESCENTE DE SAÍDA) ====================

  function renderTimetable() {
    const v = getSelectedVariation();
    if (!v) return;

    // Garante sempre ordem crescente pelo horário de saída (departure)
    GtfsEngine.sortTimetable(v.timetable);

    const services = state.activeFeed.calendar.map((c) => c.service_id);
    const filterTabs = $('tt-service-filters');
    const countAll = v.timetable.length;
    const tabsHtml = [
      `<button class="tt-filter-btn ${state.ttFilterService === 'ALL' ? 'active' : ''}" data-tt-svc="ALL">Todos (${countAll})</button>`,
      ...services.map((svc) => {
        const cnt = v.timetable.filter((r) => r.service_id === svc).length;
        return `<button class="tt-filter-btn ${state.ttFilterService === svc ? 'active' : ''}" data-tt-svc="${escapeHtml(svc)}">${escapeHtml(svc)} (${cnt})</button>`;
      })
    ].join('');
    filterTabs.innerHTML = tabsHtml;

    const tbody = $('tt-table-body');
    const rowsIndexed = v.timetable
      .map((row, origIdx) => ({ row, origIdx }))
      .filter(({ row }) => state.ttFilterService === 'ALL' || row.service_id === state.ttFilterService);

    if (!rowsIndexed.length) {
      tbody.innerHTML = `<tr><td colspan="7" class="center muted" style="padding:28px;">Nenhum horário cadastrado neste filtro. Clique em <strong>Adicionar Horário</strong>.</td></tr>`;
      return;
    }

    tbody.innerHTML = rowsIndexed.map(({ row, origIdx }, visualIdx) => {
      const dur = GtfsEngine.calcDurationMinutes(row.departure, row.arrival);
      const durLabel = dur !== null ? `${dur} min` : '—';
      const timeTag = String(row.departure || '').replace(/:/g, '').slice(0, 4);
      const previewTripId = `${v.id}_${row.service_id}_${timeTag}`;
      const svcOptions = services.map((s) =>
        `<option value="${escapeHtml(s)}" ${s === row.service_id ? 'selected' : ''}>${escapeHtml(s)}</option>`
      ).join('');

      return `
        <tr data-tt-idx="${origIdx}">
          <td class="muted">${visualIdx + 1}</td>
          <td><select class="tt-inp-svc">${svcOptions}</select></td>
          <td><input type="time" class="tt-inp-dep" value="${escapeHtml(row.departure.slice(0, 5))}" /></td>
          <td><input type="time" class="tt-inp-arr" value="${escapeHtml(row.arrival.slice(0, 5))}" /></td>
          <td><span class="code-pill tt-dur-cell">${durLabel}</span></td>
          <td><code class="tt-preview-cell">${escapeHtml(previewTripId)}</code></td>
          <td style="text-align:right;">
            <button class="btn btn-xs btn-ghost tt-btn-dup" title="Duplicar linha">⧉</button>
            <button class="btn btn-xs btn-danger-ghost tt-btn-del" title="Excluir horário">✕</button>
          </td>
        </tr>
      `;
    }).join('');
  }

  // ==================== MODAIS: LINHA (CASCATA PADRÃO) & VARIAÇÃO ====================

  function openModal(modalId) {
    $('modal-backdrop').classList.remove('hidden');
    document.querySelectorAll('.modal').forEach((m) => m.classList.add('hidden'));
    $(modalId).classList.remove('hidden');
    refreshIcons();
  }

  function closeModals() {
    $('modal-backdrop').classList.add('hidden');
    document.querySelectorAll('.modal').forEach((m) => m.classList.add('hidden'));
  }

  function openRouteModal(route = null) {
    const agSel = $('mr-agency-id');
    agSel.innerHTML = state.activeFeed.agency
      .map((a) => `<option value="${escapeHtml(a.agency_id)}">${escapeHtml(a.agency_name || a.agency_id)}</option>`)
      .join('');

    if (route) {
      $('modal-route-title').textContent = `Editar / Renomear Linha ${route.route_short_name}`;
      $('mr-original-id').value = route.route_id;
      $('mr-route-id').value = route.route_id;
      $('mr-short-name').value = route.route_short_name;
      $('mr-long-name').value = route.route_long_name;
      $('mr-agency-id').value = route.agency_id;
      const c = (route.route_color || '0074ff').replace('#', '');
      const tc = (route.route_text_color || 'FFFFFF').replace('#', '');
      $('mr-color').value = `#${c.padEnd(6, '0').slice(0, 6)}`;
      $('mr-color-hex').value = c;
      $('mr-text-color').value = `#${tc.padEnd(6, 'F').slice(0, 6)}`;
      $('mr-text-color-hex').value = tc;
      $('mr-cascade-info').classList.remove('hidden');
    } else {
      $('modal-route-title').textContent = 'Criar Nova Linha';
      $('mr-original-id').value = '';
      $('mr-route-id').value = '';
      $('mr-short-name').value = '';
      $('mr-long-name').value = '';
      $('mr-color').value = '#0074ff';
      $('mr-color-hex').value = '0074ff';
      $('mr-text-color').value = '#ffffff';
      $('mr-text-color-hex').value = 'FFFFFF';
      $('mr-cascade-info').classList.add('hidden');
    }
    openModal('modal-route');
  }

  function handleSaveRouteModal(e) {
    e.preventDefault();
    const f = state.activeFeed;
    const origId = $('mr-original-id').value.trim();
    const newId = $('mr-route-id').value.trim();
    const shortName = $('mr-short-name').value.trim();
    const longName = $('mr-long-name').value.trim();
    const agencyId = $('mr-agency-id').value;
    const color = $('mr-color-hex').value.replace('#', '').trim() || '0074ff';
    const textColor = $('mr-text-color-hex').value.replace('#', '').trim() || 'FFFFFF';

    if (!newId) return;

    if (origId) {
      if (newId !== origId && f.routes.some((r) => r.route_id === newId)) {
        showToast(`Já existe uma linha com route_id "${newId}".`, 'error');
        return;
      }
      const route = f.routes.find((r) => r.route_id === origId);
      if (!route) return;
      route.route_id = newId;
      route.route_short_name = shortName;
      route.route_long_name = longName;
      route.agency_id = agencyId;
      route.route_color = color;
      route.route_text_color = textColor;

      // Atualização em cascata sempre ativa por padrão
      let updatedVars = 0;
      if (newId !== origId) {
        f.variations.forEach((v) => {
          if (v.route_id === origId) {
            v.route_id = newId;
            const oldVarId = v.id;
            if (v.id.startsWith(origId + '-')) {
              v.id = `${newId}-${v.id.slice(origId.length + 1)}`;
            } else {
              v.id = `${newId}-${v.name || 'VAR'}`;
            }
            if (state.selectedVariationId === oldVarId) {
              state.selectedVariationId = v.id;
            }
            updatedVars++;
          }
        });
        state.selectedRouteId = newId;
      }
      scheduleSave(true);
      closeModals();
      renderRoutesList();
      renderRouteDetail(false);
      showToast(
        newId !== origId
          ? `Linha renomeada para "${newId}" e ${updatedVars} variação(ões)/horários atualizados automaticamente!`
          : 'Linha atualizada com sucesso!',
        'success'
      );
    } else {
      if (f.routes.some((r) => r.route_id === newId)) {
        showToast(`Já existe uma linha com route_id "${newId}".`, 'error');
        return;
      }
      f.routes.push({
        route_id: newId,
        agency_id: agencyId,
        route_short_name: shortName,
        route_long_name: longName,
        route_type: '3',
        route_color: color,
        route_text_color: textColor
      });
      const initVarId = `${newId}-IDA`;
      f.variations.push({
        id: initVarId,
        route_id: newId,
        name: 'IDA',
        direction_id: 0,
        headsign: '',
        stop_ids: [],
        shape: [],
        timetable: []
      });
      state.selectedRouteId = newId;
      state.selectedVariationId = initVarId;
      scheduleSave(true);
      closeModals();
      renderRoutesList();
      renderRouteDetail(false);
      showToast(`Linha "${shortName}" criada com variação inicial IDA!`, 'success');
    }
  }

  function openVariationModal(variation = null) {
    const route = getSelectedRoute();
    if (!route) return;
    if (variation) {
      $('modal-variation-title').textContent = `Renomear Variação (${variation.id})`;
      $('mv-original-id').value = variation.id;
      $('mv-name').value = variation.name;
      $('mv-id').value = variation.id;
      $('mv-headsign').value = variation.headsign || '';
    } else {
      $('modal-variation-title').textContent = `Nova Variação para Linha ${route.route_short_name}`;
      $('mv-original-id').value = '';
      $('mv-name').value = 'VOLTA';
      $('mv-id').value = `${route.route_id}-VOLTA`;
      $('mv-headsign').value = '';
    }
    openModal('modal-variation');
  }

  function handleSaveVariationModal(e) {
    e.preventDefault();
    const f = state.activeFeed;
    const route = getSelectedRoute();
    if (!route) return;

    const origId = $('mv-original-id').value.trim();
    const name = $('mv-name').value.trim();
    const newId = $('mv-id').value.trim();
    const dir = GtfsEngine.inferDirectionId(name || newId);
    const headsign = $('mv-headsign').value.trim();

    if (!newId) return;

    if (origId) {
      if (newId !== origId && f.variations.some((v) => v.id === newId)) {
        showToast(`Já existe uma variação/shape com ID "${newId}".`, 'error');
        return;
      }
      const v = f.variations.find((item) => item.id === origId);
      if (!v) return;
      v.id = newId;
      v.name = name || newId;
      v.direction_id = dir;
      v.headsign = headsign;
      state.selectedVariationId = newId;
      showToast('Variação atualizada!', 'success');
    } else {
      if (f.variations.some((v) => v.id === newId)) {
        showToast(`Já existe uma variação/shape com ID "${newId}".`, 'error');
        return;
      }
      f.variations.push({
        id: newId,
        route_id: route.route_id,
        name: name || newId,
        direction_id: dir,
        headsign,
        stop_ids: [],
        shape: [],
        timetable: []
      });
      state.selectedVariationId = newId;
      showToast(`Variação "${newId}" criada!`, 'success');
    }
    scheduleSave(true);
    closeModals();
    renderRoutesList();
    renderRouteDetail(true);
  }

  // ==================== VIEW 6: PONTOS DE ÔNIBUS (STOPS) ====================

  function initStopsView() {
    if (!state.activeFeed) return;
    MapEditor.initStopsMap('stops-map', {
      onSelectStop: selectStopInDirectory,
      onCreateStopAt: handleCreateStopAtMap,
      onMoveStop: handleMoveStopOnMap
    });
    MapEditor.invalidateStopsMap();
    renderStopsDirectoryList();
    MapEditor.renderStopsDirectory({
      stops: state.activeFeed.stops,
      selectedStopId: state.selectedStopId,
      draggable: state.stopsDragMode,
      fitBounds: true
    });
  }

  function renderStopsDirectoryList() {
    const f = state.activeFeed;
    if (!f) return;
    const q = ($('stops-search-input').value || '').trim().toLowerCase();
    const filtered = f.stops.filter((s) =>
      !q || s.stop_id.toLowerCase().includes(q) || s.stop_name.toLowerCase().includes(q)
    );
    const listEl = $('stops-directory-list');
    listEl.innerHTML = filtered.map((s) => `
      <div class="stop-dir-item ${String(s.stop_id) === String(state.selectedStopId) ? 'active' : ''}" data-dir-stop-id="${escapeHtml(s.stop_id)}">
        <span class="stop-id-tag">${escapeHtml(s.stop_id)}</span>
        <div class="route-item-text">
          <div class="route-item-name" title="${escapeHtml(s.stop_name)}">${escapeHtml(s.stop_name)}</div>
          <div class="route-item-meta">${s.stop_lat.toFixed(5)}, ${s.stop_lon.toFixed(5)}</div>
        </div>
      </div>
    `).join('');
  }

  function selectStopInDirectory(stopId) {
    const stop = state.activeFeed.stops.find((s) => String(s.stop_id) === String(stopId));
    if (!stop) return;
    state.selectedStopId = stop.stop_id;
    renderStopsDirectoryList();
    MapEditor.renderStopsDirectory({
      stops: state.activeFeed.stops,
      selectedStopId: state.selectedStopId,
      draggable: state.stopsDragMode,
      fitBounds: false
    });
    MapEditor.focusStopPoint(stop.stop_lat, stop.stop_lon);

    $('stop-inspector-card').classList.remove('hidden');
    $('edit-stop-original-id').value = stop.stop_id;
    $('edit-stop-id').value = stop.stop_id;
    $('edit-stop-name').value = stop.stop_name;
    $('edit-stop-lat').value = stop.stop_lat;
    $('edit-stop-lon').value = stop.stop_lon;

    const routesMap = new Map(state.activeFeed.routes.map((r) => [r.route_id, r]));
    const matchingRouteIds = new Set();
    state.activeFeed.variations.forEach((v) => {
      if (v.stop_ids.includes(String(stop.stop_id))) matchingRouteIds.add(v.route_id);
    });
    const usageEl = $('edit-stop-usage');
    if (!matchingRouteIds.size) {
      usageEl.innerHTML = `<span class="muted" style="font-size:11.5px;">Nenhuma linha vinculada</span>`;
    } else {
      usageEl.innerHTML = Array.from(matchingRouteIds).map((rid) => {
        const r = routesMap.get(rid);
        const bg = `#${(r?.route_color || '64748b').replace('#', '')}`;
        const fg = `#${(r?.route_text_color || 'FFFFFF').replace('#', '')}`;
        return `<span class="usage-chip" style="background:${bg};color:${fg};">${escapeHtml(r?.route_short_name || rid)}</span>`;
      }).join('');
    }
    refreshIcons();
  }

  function handleCreateStopAtMap(lat, lon) {
    const f = state.activeFeed;
    let maxNum = 0;
    f.stops.forEach((s) => {
      const n = parseInt(s.stop_id, 10);
      if (!isNaN(n) && n > maxNum) maxNum = n;
    });
    const newId = String(maxNum + 1);
    const newStop = {
      stop_id: newId,
      stop_name: `Novo Ponto #${newId}`,
      stop_lat: lat,
      stop_lon: lon
    };
    f.stops.push(newStop);
    state.stopsAddMode = false;
    MapEditor.setStopsAddMode(false);
    $('btn-stops-add-mode').classList.remove('btn-secondary');
    $('btn-stops-add-mode').classList.add('btn-primary');
    scheduleSave(true);
    selectStopInDirectory(newId);
    showToast(`Ponto #${newId} criado! Edite o nome no painel à direita.`, 'success');
  }

  function handleMoveStopOnMap(stopId, newLat, newLon) {
    const stop = state.activeFeed.stops.find((s) => String(s.stop_id) === String(stopId));
    if (!stop) return;
    stop.stop_lat = newLat;
    stop.stop_lon = newLon;
    if (String(state.selectedStopId) === String(stopId)) {
      $('edit-stop-lat').value = newLat;
      $('edit-stop-lon').value = newLon;
    }
    scheduleSave();
    showToast(`Ponto #${stopId} movido! Todas as viagens vinculadas foram atualizadas.`, 'success');
  }

  function handleSaveStopInspector(e) {
    e.preventDefault();
    const f = state.activeFeed;
    const origId = $('edit-stop-original-id').value.trim();
    const newId = $('edit-stop-id').value.trim();
    const newName = $('edit-stop-name').value.trim();
    const newLat = Number(parseFloat($('edit-stop-lat').value).toFixed(6));
    const newLon = Number(parseFloat($('edit-stop-lon').value).toFixed(6));

    const stop = f.stops.find((s) => String(s.stop_id) === origId);
    if (!stop) return;

    if (newId !== origId) {
      if (f.stops.some((s) => String(s.stop_id) === newId)) {
        showToast(`Já existe um ponto com ID "${newId}".`, 'error');
        return;
      }
      f.variations.forEach((v) => {
        v.stop_ids = v.stop_ids.map((sid) => (String(sid) === origId ? newId : sid));
      });
      stop.stop_id = newId;
      state.selectedStopId = newId;
    }
    stop.stop_name = newName;
    stop.stop_lat = newLat;
    stop.stop_lon = newLon;

    scheduleSave(true);
    selectStopInDirectory(stop.stop_id);
    showToast('Ponto de ônibus atualizado!', 'success');
  }

  function handleDeleteStop() {
    const f = state.activeFeed;
    const sid = $('edit-stop-original-id').value.trim();
    if (!sid) return;
    if (!confirm(`Excluir o ponto #${sid}? Ele também será removido das variações que o utilizam.`)) return;

    f.stops = f.stops.filter((s) => String(s.stop_id) !== sid);
    f.variations.forEach((v) => {
      v.stop_ids = v.stop_ids.filter((id) => String(id) !== sid);
    });
    state.selectedStopId = null;
    $('stop-inspector-card').classList.add('hidden');
    scheduleSave(true);
    renderStopsDirectoryList();
    MapEditor.renderStopsDirectory({
      stops: f.stops,
      selectedStopId: null,
      draggable: state.stopsDragMode,
      fitBounds: false
    });
    showToast(`Ponto #${sid} excluído.`, 'info');
  }

  // ==================== VIEW 7: CONFIGURAÇÕES DO FEED ====================

  function renderConfigsView() {
    const f = state.activeFeed;
    if (!f) return;
    const fi = f.feed_info || {};
    $('cfg-feed-publisher-name').value = fi.feed_publisher_name || '';
    $('cfg-feed-publisher-url').value = fi.feed_publisher_url || '';
    $('cfg-feed-lang').value = fi.feed_lang || 'pt';
    $('cfg-feed-start-date').value = fi.feed_start_date || '';
    $('cfg-feed-end-date').value = fi.feed_end_date || '';
    $('cfg-feed-version').value = fi.feed_version || '';
    $('cfg-feed-contact-email').value = fi.feed_contact_email || '';
    $('cfg-feed-contact-url').value = fi.feed_contact_url || '';

    $('cfg-agency-tbody').innerHTML = f.agency.map((a, idx) => `
      <tr data-ag-idx="${idx}">
        <td><input type="text" class="ag-id" value="${escapeHtml(a.agency_id)}" /></td>
        <td><input type="text" class="ag-name" value="${escapeHtml(a.agency_name)}" /></td>
        <td><input type="text" class="ag-url" value="${escapeHtml(a.agency_url)}" /></td>
        <td><input type="text" class="ag-tz" value="${escapeHtml(a.agency_timezone)}" /></td>
        <td><input type="text" class="ag-lang" value="${escapeHtml(a.agency_lang)}" /></td>
        <td><button class="btn btn-xs btn-danger-ghost ag-del" data-idx="${idx}">✕</button></td>
      </tr>
    `).join('');

    $('cfg-calendar-tbody').innerHTML = f.calendar.map((c, idx) => `
      <tr data-cal-idx="${idx}">
        <td><input type="text" class="cal-id" value="${escapeHtml(c.service_id)}" /></td>
        ${['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((day) => `
          <td class="center"><input type="checkbox" class="cal-${day}" ${c[day] ? 'checked' : ''} /></td>
        `).join('')}
        <td><input type="text" class="cal-start" value="${escapeHtml(c.start_date)}" placeholder="YYYYMMDD" /></td>
        <td><input type="text" class="cal-end" value="${escapeHtml(c.end_date)}" placeholder="YYYYMMDD" /></td>
        <td><button class="btn btn-xs btn-danger-ghost cal-del" data-idx="${idx}">✕</button></td>
      </tr>
    `).join('');
  }

  function saveAllConfigsFromDom() {
    const f = state.activeFeed;
    if (!f) return;

    f.feed_info = {
      feed_publisher_name: $('cfg-feed-publisher-name').value.trim(),
      feed_publisher_url: $('cfg-feed-publisher-url').value.trim(),
      feed_lang: $('cfg-feed-lang').value.trim() || 'pt',
      feed_start_date: $('cfg-feed-start-date').value.trim(),
      feed_end_date: $('cfg-feed-end-date').value.trim(),
      feed_version: $('cfg-feed-version').value.trim(),
      feed_contact_email: $('cfg-feed-contact-email').value.trim(),
      feed_contact_url: $('cfg-feed-contact-url').value.trim()
    };

    const newAgencies = [];
    document.querySelectorAll('#cfg-agency-tbody tr').forEach((tr) => {
      newAgencies.push({
        agency_id: tr.querySelector('.ag-id').value.trim() || 'AGENCY_MAIN',
        agency_name: tr.querySelector('.ag-name').value.trim(),
        agency_url: tr.querySelector('.ag-url').value.trim(),
        agency_timezone: tr.querySelector('.ag-tz').value.trim() || 'America/Sao_Paulo',
        agency_lang: tr.querySelector('.ag-lang').value.trim() || 'pt'
      });
    });
    if (newAgencies.length) f.agency = newAgencies;

    const newCalendars = [];
    document.querySelectorAll('#cfg-calendar-tbody tr').forEach((tr) => {
      const sid = tr.querySelector('.cal-id').value.trim();
      if (!sid) return;
      newCalendars.push({
        service_id: sid,
        monday: tr.querySelector('.cal-monday').checked ? 1 : 0,
        tuesday: tr.querySelector('.cal-tuesday').checked ? 1 : 0,
        wednesday: tr.querySelector('.cal-wednesday').checked ? 1 : 0,
        thursday: tr.querySelector('.cal-thursday').checked ? 1 : 0,
        friday: tr.querySelector('.cal-friday').checked ? 1 : 0,
        saturday: tr.querySelector('.cal-saturday').checked ? 1 : 0,
        sunday: tr.querySelector('.cal-sunday').checked ? 1 : 0,
        start_date: tr.querySelector('.cal-start').value.trim(),
        end_date: tr.querySelector('.cal-end').value.trim()
      });
    });
    if (newCalendars.length) f.calendar = newCalendars;

    scheduleSave(true);
    showToast('Configurações do feed salvas!', 'success');
  }

  // ==================== EVENT LISTENERS ====================

  function bindEvents() {
    // Sidebar & goto buttons
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });
    document.body.addEventListener('click', (e) => {
      const gotoBtn = e.target.closest('[data-goto]');
      if (gotoBtn) switchView(gotoBtn.dataset.goto);
    });

    // Export & overview
    $('sidebar-btn-export').addEventListener('click', () => exportFeedAsZip(state.activeFeed));
    $('btn-overview-export-zip').addEventListener('click', () => exportFeedAsZip(state.activeFeed));
    $('btn-overview-backup-json').addEventListener('click', () => {
      if (state.activeFeed) handleFeedCardAction('backup-json', state.activeFeed.id);
    });
    $('btn-revalidate').addEventListener('click', renderOverview);

    // Meus Feeds actions
    $('feeds-grid').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-feed-action]');
      if (!btn) return;
      handleFeedCardAction(btn.dataset.feedAction, btn.dataset.id);
    });

    $('btn-restore-default-feed').addEventListener('click', async () => {
      try {
        state.feeds = await FeedStorage.ensureDefaultFeedLoaded(true);
        updateSidebarCounters();
        renderMyFeeds();
        showToast('Feed Base de Itajaí restaurado com sucesso!', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    $('btn-import-json-backup').addEventListener('click', () => $('input-json-backup').click());
    $('input-json-backup').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const feed = JSON.parse(text);
        if (!feed.routes || !feed.stops || !feed.variations) throw new Error('Arquivo JSON inválido.');
        feed.id = GtfsEngine.generateId('feed');
        await FeedStorage.saveFeed(feed);
        state.feeds = await FeedStorage.getAllFeeds();
        updateSidebarCounters();
        renderMyFeeds();
        showToast(`Backup "${feed.name}" restaurado em Meus Feeds!`, 'success');
      } catch (err) {
        showToast('Erro ao carregar backup JSON: ' + err.message, 'error');
      }
      e.target.value = '';
    });

    // Criar GTFS
    $('form-create-from-existing').addEventListener('submit', handleCreateFromExisting);
    $('form-create-blank').addEventListener('submit', handleCreateBlank);

    // Importar GTFS (.zip)
    const dropzone = $('zip-dropzone');
    const zipInput = $('input-gtfs-zip');
    $('btn-select-zip').addEventListener('click', (e) => { e.stopPropagation(); zipInput.click(); });
    dropzone.addEventListener('click', () => zipInput.click());
    dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('dragover'); });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      const file = e.dataTransfer.files?.[0];
      if (file) handleGtfsZipFile(file);
    });
    zipInput.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (file) handleGtfsZipFile(file);
      e.target.value = '';
    });

    // Linhas & Variações
    $('route-search-input').addEventListener('input', renderRoutesList);
    $('routes-list').addEventListener('click', (e) => {
      const item = e.target.closest('.route-list-item');
      if (item) selectRoute(item.dataset.routeId);
    });

    $('btn-new-route').addEventListener('click', () => openRouteModal(null));
    $('btn-edit-route').addEventListener('click', () => {
      const r = getSelectedRoute();
      if (r) openRouteModal(r);
    });
    $('btn-delete-route').addEventListener('click', () => {
      const r = getSelectedRoute();
      if (!r) return;
      if (!confirm(`Excluir a linha "${r.route_short_name} - ${r.route_long_name}" e todas as suas variações/horários?`)) return;
      state.activeFeed.routes = state.activeFeed.routes.filter((x) => x.route_id !== r.route_id);
      state.activeFeed.variations = state.activeFeed.variations.filter((v) => v.route_id !== r.route_id);
      state.selectedRouteId = state.activeFeed.routes[0]?.route_id || null;
      state.selectedVariationId = null;
      scheduleSave(true);
      renderRoutesList();
      renderRouteDetail(true);
      showToast('Linha excluída.', 'info');
    });

    // Variações Tabs & CRUD
    $('variations-tabs').addEventListener('click', (e) => {
      const tab = e.target.closest('.var-tab');
      if (!tab) return;
      state.selectedVariationId = tab.dataset.varId;
      state.gisMode = 'stops';
      state.ttFilterService = 'ALL';
      renderRouteDetail(true);
    });

    $('btn-new-variation').addEventListener('click', () => openVariationModal(null));
    $('btn-rename-variation').addEventListener('click', () => {
      const v = getSelectedVariation();
      if (v) openVariationModal(v);
    });
    $('btn-duplicate-variation').addEventListener('click', () => {
      const v = getSelectedVariation();
      const r = getSelectedRoute();
      if (!v || !r) return;
      const newSuffix = prompt('Nome da nova variação duplicada (ex: IDA-UNIVALI, VOLTA-SHOPPING):', `${v.name}-COPIA`);
      if (!newSuffix || !newSuffix.trim()) return;
      const newName = newSuffix.trim().toUpperCase();
      const newId = `${r.route_id}-${newName}`;
      if (state.activeFeed.variations.some((x) => x.id === newId)) {
        showToast(`Já existe uma variação com ID "${newId}".`, 'error');
        return;
      }
      const copy = JSON.parse(JSON.stringify(v));
      copy.id = newId;
      copy.name = newName;
      copy.direction_id = GtfsEngine.inferDirectionId(newName);
      state.activeFeed.variations.push(copy);
      state.selectedVariationId = newId;
      scheduleSave(true);
      renderRoutesList();
      renderRouteDetail(true);
      showToast(`Variação "${newId}" duplicada com sucesso!`, 'success');
    });
    $('btn-delete-variation').addEventListener('click', () => {
      const v = getSelectedVariation();
      if (!v) return;
      if (!confirm(`Excluir a variação "${v.id}" e todos os seus horários?`)) return;
      state.activeFeed.variations = state.activeFeed.variations.filter((x) => x.id !== v.id);
      state.selectedVariationId = null;
      scheduleSave(true);
      renderRoutesList();
      renderRouteDetail(true);
      showToast('Variação excluída.', 'info');
    });

    // Sub-abas da Variação (GIS vs Timetable)
    document.querySelectorAll('.subtab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeVarTab = btn.dataset.vartab;
        renderVariationEditor(false);
      });
    });

    // Metadados inline da variação (apenas Headsign)
    $('var-headsign-input').addEventListener('input', (e) => {
      const v = getSelectedVariation();
      if (!v) return;
      v.headsign = e.target.value;
      scheduleSave();
    });
    $('btn-auto-headsign').addEventListener('click', () => {
      const v = getSelectedVariation();
      if (!v || !v.stop_ids.length) return;
      const lastSid = v.stop_ids[v.stop_ids.length - 1];
      const stop = state.activeFeed.stops.find((s) => String(s.stop_id) === String(lastSid));
      if (!stop) return;
      v.headsign = GtfsEngine.cleanStopHeadsign(stop.stop_name);
      $('var-headsign-input').value = v.headsign;
      scheduleSave();
      showToast(`Letreiro preenchido: "${v.headsign}"`, 'success');
    });

    // Ferramentas GIS (somente Selecionar Paradas + Editar/Desenhar Shape + Excluir Shape)
    $('tool-mode-stops').addEventListener('click', () => {
      state.gisMode = 'stops';
      renderVariationEditor(false);
    });

    $('tool-mode-shape').addEventListener('click', () => {
      const v = getSelectedVariation();
      if (!v) return;
      state.gisMode = variationHasShape(v) ? 'edit-shape' : 'draw-shape';
      renderVariationEditor(false);
    });

    $('btn-delete-shape').addEventListener('click', () => {
      const v = getSelectedVariation();
      if (!v || !variationHasShape(v)) return;
      if (!confirm('Excluir o shape atual desta variação? Depois você poderá clicar em "Desenhar Shape" para traçar um novo.')) return;
      v.shape = [];
      state.gisMode = 'stops';
      scheduleSave(true);
      renderVariationEditor(false);
      showToast('Shape excluído! Agora você pode clicar em "Desenhar Shape".', 'info');
    });

    $('chk-show-all-stops').addEventListener('change', (e) => {
      state.showAllStops = e.target.checked;
      renderVariationEditor(false);
    });

    // Sequência de paradas (lista lateral direita)
    $('var-stops-list').addEventListener('click', (e) => {
      const v = getSelectedVariation();
      if (!v) return;
      const moveBtn = e.target.closest('[data-seq-move]');
      if (moveBtn) {
        const idx = parseInt(moveBtn.dataset.idx, 10);
        const dir = moveBtn.dataset.seqMove;
        const swap = dir === 'up' ? idx - 1 : idx + 1;
        if (swap >= 0 && swap < v.stop_ids.length) {
          [v.stop_ids[idx], v.stop_ids[swap]] = [v.stop_ids[swap], v.stop_ids[idx]];
          scheduleSave();
          renderRouteDetail(false);
        }
        return;
      }
      const delBtn = e.target.closest('[data-seq-del]');
      if (delBtn) {
        const idx = parseInt(delBtn.dataset.seqDel, 10);
        v.stop_ids.splice(idx, 1);
        scheduleSave();
        renderRouteDetail(false);
        return;
      }
      const focusEl = e.target.closest('[data-seq-focus]');
      if (focusEl) {
        const idx = parseInt(focusEl.dataset.seqFocus, 10);
        const stop = state.activeFeed.stops.find((s) => String(s.stop_id) === String(v.stop_ids[idx]));
        if (stop) MapEditor.focusVariationPoint(stop.stop_lat, stop.stop_lon);
      }
    });

    $('btn-reverse-stops').addEventListener('click', () => {
      const v = getSelectedVariation();
      if (!v?.stop_ids.length) return;
      v.stop_ids.reverse();
      scheduleSave();
      renderRouteDetail(false);
      showToast('Ordem das paradas invertida!', 'success');
    });

    $('btn-clear-stops').addEventListener('click', () => {
      const v = getSelectedVariation();
      if (!v?.stop_ids.length) return;
      if (!confirm('Remover todas as paradas desta variação?')) return;
      v.stop_ids = [];
      scheduleSave();
      renderRouteDetail(false);
    });

    // Timetable events (sempre ordenados por partida crescente)
    $('tt-service-filters').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-tt-svc]');
      if (!btn) return;
      state.ttFilterService = btn.dataset.ttSvc;
      renderTimetable();
    });

    $('btn-tt-add-row').addEventListener('click', () => {
      const v = getSelectedVariation();
      if (!v) return;
      const defaultSvc = state.ttFilterService !== 'ALL'
        ? state.ttFilterService
        : (state.activeFeed.calendar[0]?.service_id || 'dias_uteis');
      const svcRows = v.timetable.filter((r) => r.service_id === defaultSvc);
      const last = svcRows.length ? svcRows[svcRows.length - 1] : v.timetable[v.timetable.length - 1];
      let dep = '06:00', arr = '06:40';
      if (last) {
        const dur = GtfsEngine.calcDurationMinutes(last.departure, last.arrival) || 40;
        const nextStart = (GtfsEngine.timeToSeconds(last.departure) || 21600) + 1800;
        dep = GtfsEngine.secondsToHHMM(nextStart);
        arr = GtfsEngine.secondsToHHMM(nextStart + dur * 60);
      }
      v.timetable.push({ service_id: defaultSvc, departure: dep, arrival: arr });
      GtfsEngine.sortTimetable(v.timetable);
      scheduleSave();
      renderRouteDetail(false);
    });

    $('tt-table-body').addEventListener('change', (e) => {
      const tr = e.target.closest('tr[data-tt-idx]');
      const v = getSelectedVariation();
      if (!tr || !v) return;
      const idx = parseInt(tr.dataset.ttIdx, 10);
      const row = v.timetable[idx];
      if (!row) return;

      row.service_id = tr.querySelector('.tt-inp-svc').value;
      row.departure = tr.querySelector('.tt-inp-dep').value;
      row.arrival = tr.querySelector('.tt-inp-arr').value;

      GtfsEngine.sortTimetable(v.timetable);
      scheduleSave();
      renderTimetable();
    });

    $('tt-table-body').addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-tt-idx]');
      const v = getSelectedVariation();
      if (!tr || !v) return;
      const idx = parseInt(tr.dataset.ttIdx, 10);
      if (e.target.closest('.tt-btn-del')) {
        v.timetable.splice(idx, 1);
        scheduleSave();
        renderRouteDetail(false);
      } else if (e.target.closest('.tt-btn-dup')) {
        v.timetable.splice(idx + 1, 0, { ...v.timetable[idx] });
        GtfsEngine.sortTimetable(v.timetable);
        scheduleSave();
        renderRouteDetail(false);
      }
    });

    // Modais
    document.querySelectorAll('.modal-close').forEach((b) => b.addEventListener('click', closeModals));
    $('modal-backdrop').addEventListener('click', (e) => {
      if (e.target === $('modal-backdrop')) closeModals();
    });
    $('form-modal-route').addEventListener('submit', handleSaveRouteModal);
    $('form-modal-variation').addEventListener('submit', handleSaveVariationModal);

    // Sincronizar color pickers
    $('mr-color').addEventListener('input', (e) => { $('mr-color-hex').value = e.target.value.replace('#', ''); });
    $('mr-color-hex').addEventListener('input', (e) => {
      const hex = e.target.value.replace('#', '');
      if (/^[0-9a-fA-F]{6}$/.test(hex)) $('mr-color').value = `#${hex}`;
    });
    $('mr-text-color').addEventListener('input', (e) => { $('mr-text-color-hex').value = e.target.value.replace('#', '').toUpperCase(); });
    $('mr-text-color-hex').addEventListener('input', (e) => {
      const hex = e.target.value.replace('#', '');
      if (/^[0-9a-fA-F]{6}$/.test(hex)) $('mr-text-color').value = `#${hex}`;
    });

    // Auto-preencher route_short_name e variation ID
    $('mr-route-id').addEventListener('input', (e) => {
      if (!$('mr-original-id').value) $('mr-short-name').value = e.target.value;
    });
    $('mv-name').addEventListener('input', (e) => {
      const r = getSelectedRoute();
      if (r && !$('mv-original-id').value) {
        const clean = e.target.value.trim().toUpperCase().replace(/\s+/g, '-');
        $('mv-id').value = clean ? `${r.route_id}-${clean}` : r.route_id;
      }
    });

    // Stops View
    $('stops-search-input').addEventListener('input', renderStopsDirectoryList);
    $('stops-directory-list').addEventListener('click', (e) => {
      const item = e.target.closest('[data-dir-stop-id]');
      if (item) selectStopInDirectory(item.dataset.dirStopId);
    });
    $('btn-stops-add-mode').addEventListener('click', () => {
      state.stopsAddMode = !state.stopsAddMode;
      MapEditor.setStopsAddMode(state.stopsAddMode);
      $('btn-stops-add-mode').classList.toggle('btn-secondary', state.stopsAddMode);
      $('btn-stops-add-mode').classList.toggle('btn-primary', !state.stopsAddMode);
      if (state.stopsAddMode) showToast('Clique em qualquer local do mapa para adicionar um novo ponto de ônibus.', 'info');
    });
    $('chk-stops-drag-mode').addEventListener('change', (e) => {
      state.stopsDragMode = e.target.checked;
      MapEditor.renderStopsDirectory({
        stops: state.activeFeed.stops,
        selectedStopId: state.selectedStopId,
        draggable: state.stopsDragMode,
        fitBounds: false
      });
      if (state.stopsDragMode) showToast('Arraste qualquer ícone de ponto de ônibus no mapa para ajustar sua posição.', 'info');
    });
    $('btn-close-stop-inspector').addEventListener('click', () => $('stop-inspector-card').classList.add('hidden'));
    $('form-edit-stop').addEventListener('submit', handleSaveStopInspector);
    $('btn-delete-stop').addEventListener('click', handleDeleteStop);

    // Configs View
    $('btn-save-all-configs').addEventListener('click', saveAllConfigsFromDom);
    $('btn-add-agency').addEventListener('click', () => {
      state.activeFeed.agency.push({
        agency_id: `AGENCY_${state.activeFeed.agency.length + 1}`,
        agency_name: 'Nova Operadora',
        agency_url: 'https://',
        agency_timezone: 'America/Sao_Paulo',
        agency_lang: 'pt'
      });
      renderConfigsView();
    });
    $('btn-add-calendar').addEventListener('click', () => {
      const fi = state.activeFeed.feed_info || {};
      state.activeFeed.calendar.push({
        service_id: `servico_${state.activeFeed.calendar.length + 1}`,
        monday: 1, tuesday: 1, wednesday: 1, thursday: 1, friday: 1, saturday: 0, sunday: 0,
        start_date: fi.feed_start_date || '20260101',
        end_date: fi.feed_end_date || '20261231'
      });
      renderConfigsView();
    });
    $('cfg-agency-tbody').addEventListener('click', (e) => {
      const btn = e.target.closest('.ag-del');
      if (!btn) return;
      if (state.activeFeed.agency.length <= 1) {
        showToast('O feed precisa de pelo menos uma operadora.', 'error');
        return;
      }
      state.activeFeed.agency.splice(parseInt(btn.dataset.idx, 10), 1);
      renderConfigsView();
    });
    $('cfg-calendar-tbody').addEventListener('click', (e) => {
      const btn = e.target.closest('.cal-del');
      if (!btn) return;
      if (state.activeFeed.calendar.length <= 1) {
        showToast('O feed precisa de pelo menos um calendário.', 'error');
        return;
      }
      state.activeFeed.calendar.splice(parseInt(btn.dataset.idx, 10), 1);
      renderConfigsView();
    });
  }

  // ==================== BOOTSTRAP ====================

  async function init() {
    bindEvents();
    state.feeds = await FeedStorage.ensureDefaultFeedLoaded(false);
    updateSidebarCounters();
    renderMyFeeds();
    refreshIcons();
  }

  document.addEventListener('DOMContentLoaded', init);
  return { state };
})();
