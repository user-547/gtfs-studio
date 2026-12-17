/**
 * app.js
 * Controlador principal do GTFS Studio | Prefeitura de Itajai
 */

const App = (() => {
  const state = {
    feeds: [],
    activeFeed: null,
    undoStack: [],
    currentView: 'my-feeds',
    selectedRouteId: null,
    selectedVariationId: null,
    activeVarTab: 'gis', // 'gis' | 'timetable'
    gisMode: 'stops', // 'stops' | 'edit-shape' | 'draw-shape'
    showAllStops: true,
    ttFilterService: 'ALL',
    ttActiveEdit: null,
    ttActiveSvcRawFeed: null,
    valFilter: 'ALL',
    lastValidationItems: [],
    selectedStopId: null,
    stopsAddMode: false,
    stopsDragMode: false,
    hasUnsavedChanges: false,
    autoDraftTimer: null,
    lastDraftAt: null,
    dragStopFromIdx: null,
    // Estado do Visualizador GTFS
    viewerFeed: null,
    viewerIsExternal: false,
    viewerScheduleIndex: null,
    viewerSelectedStopId: null,
    viewerSelectedTripUid: null,
    viewerFilterService: 'ALL',
    viewerFilterRoute: 'ALL'
  };

  const MAX_UNDO_STEPS = 50;
  const AUTO_DRAFT_INTERVAL_MS = 15 * 60 * 1000; // 15 minutos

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
    if (!iso) return '-';
    try {
      return new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
    } catch {
      return iso;
    }
  }

  function gtfsDateToInput(yyyymmdd) {
    const s = String(yyyymmdd || '').trim();
    if (/^\d{8}$/.test(s)) {
      return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
    }
    return '';
  }

  function inputDateToGtfs(isoDate) {
    return String(isoDate || '').replace(/-/g, '').trim();
  }

  function formatGtfsDateBR(yyyymmdd) {
    const s = String(yyyymmdd || '').trim();
    if (/^\d{8}$/.test(s)) {
      return `${s.slice(6, 8)}/${s.slice(4, 6)}/${s.slice(0, 4)}`;
    }
    return s;
  }

  // ==================== UNDO (DESFAZER ACOES) ====================

  function updateUndoButtons() {
    const count = state.undoStack.length;
    const label = count > 0 ? `Desfazer (${count})` : 'Desfazer';
    const btnRouteUndo = $('btn-undo-action');
    const btnStopsUndo = $('btn-undo-stops');
    if (btnRouteUndo) {
      btnRouteUndo.disabled = count === 0;
      btnRouteUndo.innerHTML = `<i data-lucide="undo-2"></i> ${label}`;
    }
    if (btnStopsUndo) {
      btnStopsUndo.disabled = count === 0;
      btnStopsUndo.innerHTML = `<i data-lucide="undo-2"></i> ${count > 0 ? `Desfazer alteração (${count})` : 'Desfazer alteração'}`;
    }
  }

  function pushUndoSnapshot(actionLabel = '') {
    if (!state.activeFeed) return;
    const snapshot = {
      label: actionLabel,
      feedJson: JSON.stringify(state.activeFeed),
      selectedRouteId: state.selectedRouteId,
      selectedVariationId: state.selectedVariationId,
      selectedStopId: state.selectedStopId
    };
    state.undoStack.push(snapshot);
    if (state.undoStack.length > MAX_UNDO_STEPS) {
      state.undoStack.shift();
    }
    updateUndoButtons();
  }

  function pushUndoFromRawFeed(rawFeedJson, actionLabel = '') {
    if (!rawFeedJson) return;
    state.undoStack.push({
      label: actionLabel,
      feedJson: rawFeedJson,
      selectedRouteId: state.selectedRouteId,
      selectedVariationId: state.selectedVariationId,
      selectedStopId: state.selectedStopId
    });
    if (state.undoStack.length > MAX_UNDO_STEPS) {
      state.undoStack.shift();
    }
    updateUndoButtons();
  }

  function performUndo() {
    if (!state.activeFeed || state.undoStack.length === 0) return;
    const prev = state.undoStack.pop();
    state.activeFeed = JSON.parse(prev.feedJson);
    state.selectedRouteId = prev.selectedRouteId;
    state.selectedVariationId = prev.selectedVariationId;
    state.selectedStopId = prev.selectedStopId;
    state.gisMode = 'stops';

    scheduleSave(true);
    updateUndoButtons();

    if (state.currentView === 'feed-routes') {
      renderRoutesList();
      renderRouteDetail(false);
    } else if (state.currentView === 'feed-stops') {
      renderStopsDirectoryList();
      MapEditor.renderStopsDirectory({
        stops: state.activeFeed.stops,
        selectedStopId: state.selectedStopId,
        draggable: state.stopsDragMode,
        fitBounds: false
      });
      if (state.selectedStopId && state.activeFeed.stops.some((s) => String(s.stop_id) === String(state.selectedStopId))) {
        selectStopInDirectory(state.selectedStopId);
      } else {
        $('stop-inspector-card').classList.add('hidden');
      }
    } else if (state.currentView === 'feed-config') {
      renderConfigsView();
    } else if (state.currentView === 'feed-overview') {
      renderOverview();
    }

    refreshIcons();
    showToast(prev.label ? `Desfeito: ${prev.label}` : 'Última alteração desfeita.', 'info');
  }

  // ==================== SALVAMENTO MANUAL E RASCUNHO (15 MIN) ====================

  function updateSaveIndicator() {
    const ind = $('save-status-indicator');
    const btnSave = $('sidebar-btn-save');
    if (!state.activeFeed) return;

    if (state.hasUnsavedChanges) {
      let draftNote = '';
      if (state.lastDraftAt) {
        try {
          const hhmm = new Date(state.lastDraftAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
          draftNote = ` • Rascunho ${hhmm}`;
        } catch (_) {}
      }
      if (ind) {
        ind.classList.add('is-unsaved');
        ind.innerHTML = `<span class="dot-unsaved"></span> Alterações não salvas${draftNote}`;
      }
      if (btnSave) {
        btnSave.disabled = false;
        btnSave.classList.add('has-unsaved');
      }
    } else {
      if (ind) {
        ind.classList.remove('is-unsaved');
        ind.innerHTML = `<span class="dot-saved"></span> Salvo localmente`;
      }
      if (btnSave) {
        btnSave.disabled = true;
        btnSave.classList.remove('has-unsaved');
      }
    }
  }

  function scheduleSave() {
    if (!state.activeFeed) return;
    state.hasUnsavedChanges = true;
    updateSidebarCounters();
    updateSaveIndicator();
  }

  async function saveActiveFeed(silent = false) {
    if (!state.activeFeed) return false;
    flushActiveTimetableEdit();
    try {
      await FeedStorage.saveFeed(state.activeFeed);
      await FeedStorage.deleteDraft(state.activeFeed.id);
      const idx = state.feeds.findIndex((f) => f.id === state.activeFeed.id);
      if (idx >= 0) state.feeds[idx] = JSON.parse(JSON.stringify(state.activeFeed));
      else state.feeds.unshift(JSON.parse(JSON.stringify(state.activeFeed)));
      state.hasUnsavedChanges = false;
      state.lastDraftAt = null;
      updateSidebarCounters();
      updateSaveIndicator();
      if (!silent) showToast(`Alterações salvas em "${state.activeFeed.name}".`, 'success');
      return true;
    } catch (err) {
      console.error(err);
      showToast('Erro ao salvar feed: ' + err.message, 'error');
      return false;
    }
  }

  function startAutoDraftTimer() {
    if (state.autoDraftTimer) clearInterval(state.autoDraftTimer);
    state.autoDraftTimer = setInterval(async () => {
      if (!state.activeFeed || !state.hasUnsavedChanges) return;
      try {
        const rec = await FeedStorage.saveDraft(state.activeFeed.id, state.activeFeed);
        if (rec) {
          state.lastDraftAt = rec.savedAt;
          updateSaveIndicator();
        }
      } catch (err) {
        console.warn('Falha ao gravar rascunho automático:', err);
      }
    }, AUTO_DRAFT_INTERVAL_MS);
  }

  function openSaveAsModal() {
    if (!state.activeFeed) return;
    flushActiveTimetableEdit();
    const todayTag = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    $('sa-name').value = `${state.activeFeed.name}_copia`;
    $('sa-version').value = state.activeFeed.feed_info?.feed_version || todayTag;
    $('sa-desc').value = state.activeFeed.description || '';
    openModal('modal-save-as');
    setTimeout(() => {
      $('sa-name').focus();
      $('sa-name').select();
    }, 30);
  }

  async function handleSaveAsSubmit(e) {
    e.preventDefault();
    if (!state.activeFeed) return;
    flushActiveTimetableEdit();

    const newName = $('sa-name').value.trim();
    const newVersion = $('sa-version').value.trim();
    const newDesc = $('sa-desc').value.trim();
    if (!newName) return;

    const oldId = state.activeFeed.id;
    const copy = JSON.parse(JSON.stringify(state.activeFeed));
    copy.id = GtfsEngine.generateId('feed');
    copy.name = newName;
    copy.description = newDesc || copy.description || '';
    copy.createdAt = new Date().toISOString();
    if (newVersion && copy.feed_info) copy.feed_info.feed_version = newVersion;

    try {
      await FeedStorage.saveFeed(copy);
      await FeedStorage.deleteDraft(oldId);
      state.activeFeed = copy;
      state.feeds = await FeedStorage.getAllFeeds();
      state.hasUnsavedChanges = false;
      state.lastDraftAt = null;
      updateSidebarCounters();
      updateSaveIndicator();
      closeModals();
      if (state.currentView === 'feed-overview') renderOverview();
      if (state.currentView === 'my-feeds') renderMyFeeds();
      showToast(`Salvo como novo feed "${copy.name}". O original permaneceu intacto.`, 'success');
    } catch (err) {
      console.error(err);
      showToast('Erro ao salvar como novo feed: ' + err.message, 'error');
    }
  }

  // ==================== NAVEGACAO ====================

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
    if (viewId === 'gtfs-viewer') initViewerView();
    if (viewId === 'feed-overview') renderOverview();
    if (viewId === 'feed-routes') {
      renderRoutesList();
      if (state.selectedRouteId) renderRouteDetail(false);
      updateUndoButtons();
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
      $('sidebar-save-actions').classList.remove('hidden');
      $('sidebar-btn-export').classList.remove('hidden');
      $('sidebar-active-feed-name').textContent = state.activeFeed.name;
      $('badge-routes-count').textContent = state.activeFeed.routes.length;
      $('badge-stops-count').textContent = state.activeFeed.stops.length;
    } else {
      $('active-feed-nav').classList.add('hidden');
      $('sidebar-save-actions').classList.add('hidden');
      $('sidebar-btn-export').classList.add('hidden');
    }
  }

  async function openFeed(feedId, targetView = 'feed-routes') {
    flushActiveTimetableEdit();

    // Se ja estamos com este mesmo feed aberto, apenas navega para a tela pedida sem descartar edicoes
    if (state.activeFeed && state.activeFeed.id === feedId) {
      switchView(targetView);
      return;
    }

    if (state.activeFeed && state.hasUnsavedChanges) {
      const discard = confirm(
        `Existem alterações não salvas em "${state.activeFeed.name}".

Clique em OK para descartá-las e abrir o outro feed, ou em Cancelar para continuar editando e salvar antes.`
      );
      if (!discard) return;
      await FeedStorage.deleteDraft(state.activeFeed.id);
    }

    const officialFeed = await FeedStorage.getFeed(feedId);
    if (!officialFeed) {
      showToast('Feed não encontrado.', 'error');
      return;
    }

    let feed = officialFeed;
    let recoveredFromDraft = false;
    let draftSavedAt = null;

    try {
      const draft = await FeedStorage.getDraft(feedId);
      if (draft && draft.feed && new Date(draft.savedAt || 0) > new Date(officialFeed.updatedAt || 0)) {
        const recover = confirm(
          `Foi encontrado um rascunho automático de recuperação para "${officialFeed.name}" salvo em ${formatDateBR(draft.savedAt)}.

Clique em OK para recuperar o rascunho ou em Cancelar para abrir a última versão salva manualmente.`
        );
        if (recover) {
          feed = draft.feed;
          recoveredFromDraft = true;
          draftSavedAt = draft.savedAt;
        } else {
          await FeedStorage.deleteDraft(feedId);
        }
      }
    } catch (err) {
      console.warn('Erro ao verificar rascunho de recuperação:', err);
    }

    state.activeFeed = feed;
    state.hasUnsavedChanges = recoveredFromDraft;
    state.lastDraftAt = draftSavedAt;
    state.undoStack = [];
    state.selectedRouteId = feed.routes[0]?.route_id || null;
    state.selectedVariationId = null;
    state.selectedStopId = null;
    state.ttFilterService = 'ALL';
    if (state.selectedRouteId) {
      const vars = feed.variations.filter((v) => v.route_id === state.selectedRouteId);
      state.selectedVariationId = vars[0]?.id || null;
    }
    updateSidebarCounters();
    updateSaveIndicator();
    updateUndoButtons();
    switchView(targetView);

    if (recoveredFromDraft) {
      showToast('Rascunho automático recuperado. Clique em "Salvar" na barra lateral para confirmar.', 'info');
    }
  }

  // ==================== VIEW 1: MEUS FEEDS ====================

  function renderMyFeeds() {
    const grid = $('feeds-grid');
    const headerZipBtn = $('btn-add-feed-zip');
    if (!state.feeds.length) {
      headerZipBtn.classList.add('hidden');
      grid.innerHTML = `
        <div id="feeds-empty-dropzone" class="empty-feeds-box">
          <div class="empty-feeds-icon"><i data-lucide="file-archive"></i></div>
          <h3>Nenhum feed GTFS cadastrado</h3>
          <p class="muted" style="max-width:440px;">
            Adicione um arquivo GTFS (.zip) existente ou arraste o arquivo para esta área. Para iniciar um projeto do zero, utilize <strong>Criar GTFS</strong> no menu lateral.
          </p>
          <div style="margin-top:8px;">
            <button type="button" class="btn btn-primary" id="btn-empty-import-zip">
              <i data-lucide="upload"></i> Adicionar Feed (.zip)
            </button>
          </div>
        </div>`;

      const emptyBtn = $('btn-empty-import-zip');
      if (emptyBtn) emptyBtn.addEventListener('click', () => $('input-gtfs-zip').click());

      const dz = $('feeds-empty-dropzone');
      if (dz) {
        dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
        dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
        dz.addEventListener('drop', (e) => {
          e.preventDefault();
          dz.classList.remove('dragover');
          const file = e.dataTransfer.files?.[0];
          if (file) handleGtfsZipFile(file);
        });
      }
      refreshIcons();
      return;
    }
    headerZipBtn.classList.remove('hidden');

    grid.innerHTML = state.feeds.map((f) => {
      const isActive = state.activeFeed?.id === f.id;
      const tripsCount = (f.variations || []).reduce((acc, v) => acc + (v.timetable?.length || 0), 0);
      return `
        <div class="feed-card ${isActive ? 'is-active' : ''}">
          <div class="feed-card-top">
            <div>
              <div class="feed-card-title">${escapeHtml(f.name)}</div>
              <div class="muted" style="font-size:12px; margin-top:2px;">
                Versão: <code>${escapeHtml(f.feed_info?.feed_version || '-')}</code>
                ${f.feed_info?.feed_publisher_name ? ' • ' + escapeHtml(f.feed_info.feed_publisher_name) : ''}
              </div>
            </div>
            ${isActive ? '<span class="feed-tag">Aberto</span>' : ''}
          </div>
          <div class="feed-card-desc">${escapeHtml(f.description || '')}</div>
          <div class="feed-card-stats">
            <div><div class="feed-stat-val">${f.routes?.length || 0}</div><div class="feed-stat-lbl">Linhas</div></div>
            <div><div class="feed-stat-val">${f.variations?.length || 0}</div><div class="feed-stat-lbl">Variações</div></div>
            <div><div class="feed-stat-val">${f.stops?.length || 0}</div><div class="feed-stat-lbl">Pontos</div></div>
            <div><div class="feed-stat-val">${tripsCount}</div><div class="feed-stat-lbl">Viagens</div></div>
          </div>
          <div class="feed-card-meta">
            <span>Vigência: ${escapeHtml(f.feed_info?.feed_start_date || '-')} a ${escapeHtml(f.feed_info?.feed_end_date || '-')}</span>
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
    } else if (action === 'clone') {
      const newName = prompt('Nome para a cópia deste feed:', `${feed.name}_copia`);
      if (!newName || !newName.trim()) return;
      const copy = JSON.parse(JSON.stringify(feed));
      copy.id = GtfsEngine.generateId('feed');
      copy.name = newName.trim();
      copy.createdAt = new Date().toISOString();
      await FeedStorage.saveFeed(copy);
      state.feeds = await FeedStorage.getAllFeeds();
      updateSidebarCounters();
      renderMyFeeds();
      showToast(`Feed "${copy.name}" duplicado.`, 'success');
    } else if (action === 'rename') {
      const newName = prompt('Novo nome do feed:', feed.name);
      if (!newName || !newName.trim()) return;
      feed.name = newName.trim();
      await FeedStorage.saveFeed(feed);
      if (state.activeFeed?.id === feed.id) state.activeFeed.name = feed.name;
      state.feeds = await FeedStorage.getAllFeeds();
      updateSidebarCounters();
      renderMyFeeds();
      showToast('Feed renomeado.', 'success');
    } else if (action === 'delete') {
      if (!confirm(`Excluir o feed "${feed.name}"? Esta ação não pode ser desfeita.`)) return;
      await FeedStorage.deleteFeed(feed.id);
      if (state.activeFeed?.id === feed.id) {
        state.activeFeed = null;
        state.hasUnsavedChanges = false;
        state.lastDraftAt = null;
        state.undoStack = [];
        state.selectedRouteId = null;
        state.selectedVariationId = null;
      }
      state.feeds = await FeedStorage.getAllFeeds();
      updateSidebarCounters();
      renderMyFeeds();
      showToast('Feed excluído.', 'info');
    }
  }

  async function handleGtfsZipFile(file) {
    if (!file) return;
    const banner = $('zip-import-banner');
    const txt = $('import-progress-text');
    banner.classList.remove('hidden');
    txt.textContent = `Carregando ${file.name}...`;
    try {
      const feed = await GtfsEngine.importGtfsZip(file, (step) => {
        txt.textContent = step;
      });
      await FeedStorage.saveFeed(feed);
      state.feeds = await FeedStorage.getAllFeeds();
      banner.classList.add('hidden');
      updateSidebarCounters();
      showToast(`Feed "${feed.name}" adicionado com sucesso (${feed.routes.length} linhas).`, 'success');
      await openFeed(feed.id, 'feed-routes');
    } catch (err) {
      banner.classList.add('hidden');
      console.error(err);
      showToast('Erro ao ler arquivo GTFS: ' + err.message, 'error');
    }
  }

  // ==================== VIEW 2: CRIAR GTFS ====================

  function renderCreateGtfsOptions() {
    const sel = $('clone-source-select');
    if (!state.feeds.length) {
      sel.innerHTML = `<option value="">Nenhum feed cadastrado em Meus Feeds</option>`;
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
    cloned.description = newDesc || src.description || '';
    cloned.createdAt = new Date().toISOString();
    if (newVersion && cloned.feed_info) cloned.feed_info.feed_version = newVersion;

    await FeedStorage.saveFeed(cloned);
    state.feeds = await FeedStorage.getAllFeeds();
    $('form-create-from-existing').reset();
    showToast(`Novo feed "${cloned.name}" criado.`, 'success');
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
      description: 'Feed GTFS criado no painel.',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      agency: [{
        agency_id: 'AGENCY_MAIN',
        agency_name: agencyName,
        agency_url: 'https://itajai.sc.gov.br/',
        agency_timezone: 'America/Sao_Paulo',
        agency_lang: 'pt'
      }],
      calendar: [
        { service_id: 'dias_uteis', monday: 1, tuesday: 1, wednesday: 1, thursday: 1, friday: 1, saturday: 0, sunday: 0, start_date: today, end_date: nextYear },
        { service_id: 'sabado', monday: 0, tuesday: 0, wednesday: 0, thursday: 0, friday: 0, saturday: 1, sunday: 0, start_date: today, end_date: nextYear },
        { service_id: 'domingo', monday: 0, tuesday: 0, wednesday: 0, thursday: 0, friday: 0, saturday: 0, sunday: 1, start_date: today, end_date: nextYear }
      ],
      calendar_dates: [],
      feed_info: {
        feed_publisher_name: publisher,
        feed_publisher_url: 'https://itajai.sc.gov.br/',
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
    showToast(`Feed "${blankFeed.name}" criado.`, 'success');
    await openFeed(blankFeed.id, 'feed-config');
  }

  // ==================== VIEW 3: VISUALIZAR GTFS ====================

  async function initViewerView() {
    MapEditor.initViewerMap('viewer-map', {
      onSelectStop: handleViewerSelectStop
    });
    MapEditor.invalidateViewerMap();

    const sel = $('viewer-feed-select');
    if (!state.feeds.length) {
      sel.innerHTML = `<option value="">Nenhum feed salvo (abra um .zip)</option>`;
    } else {
      sel.innerHTML = state.feeds
        .map((f) => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.name)}</option>`)
        .join('');
    }

    if (state.viewerFeed && !state.viewerIsExternal) {
      const stillExists = state.feeds.find((f) => f.id === state.viewerFeed.id);
      if (stillExists) {
        sel.value = stillExists.id;
        return;
      }
    }

    if (!state.viewerFeed) {
      const initialId = state.activeFeed?.id || state.feeds[0]?.id;
      if (initialId) {
        sel.value = initialId;
        const f = await FeedStorage.getFeed(initialId);
        if (f) loadFeedIntoViewer(f, false);
      } else {
        renderViewerHome();
      }
    }
  }

  function loadFeedIntoViewer(feed, isExternalZip = false) {
    state.viewerFeed = feed;
    state.viewerIsExternal = isExternalZip;
    state.viewerScheduleIndex = GtfsEngine.buildStopScheduleIndex(feed);
    state.viewerSelectedStopId = null;
    state.viewerSelectedTripUid = null;
    state.viewerFilterService = 'ALL';
    state.viewerFilterRoute = 'ALL';

    $('btn-viewer-save-to-feeds').classList.toggle('hidden', !isExternalZip);

    const totalTrips = (feed.variations || []).reduce((acc, v) => acc + (v.timetable?.length || 0), 0);
    $('viewer-summary-pill').textContent = `${feed.routes.length} linhas • ${feed.stops.length} pontos • ${totalTrips} viagens`;

    if (isExternalZip) {
      const sel = $('viewer-feed-select');
      const opt = document.createElement('option');
      opt.value = '__external__';
      opt.textContent = `${feed.name} (.zip)`;
      const existingExt = sel.querySelector('option[value="__external__"]');
      if (existingExt) existingExt.remove();
      sel.prepend(opt);
      sel.value = '__external__';
    }

    renderViewerHome();
    MapEditor.renderViewerMap({
      allStops: feed.stops,
      selectedStopId: null,
      selectedTrip: null,
      fitBounds: true
    });
  }

  function renderViewerHome() {
    $('viewer-panel-home').classList.remove('hidden');
    $('viewer-panel-stop').classList.add('hidden');
    $('viewer-panel-trip').classList.add('hidden');
    $('viewer-map-hint').textContent = 'Clique em um ponto de ônibus no mapa para consultar os horários previstos.';

    const listEl = $('viewer-stops-list');
    if (!state.viewerFeed) {
      listEl.innerHTML = `<div class="muted" style="padding:20px; text-align:center;">Selecione um feed acima ou abra um arquivo GTFS (.zip).</div>`;
      return;
    }

    const q = ($('viewer-stop-search').value || '').trim().toLowerCase();
    const filtered = state.viewerFeed.stops.filter((s) =>
      !q || s.stop_id.toLowerCase().includes(q) || s.stop_name.toLowerCase().includes(q)
    );

    if (!filtered.length) {
      listEl.innerHTML = `<div class="muted" style="padding:18px; text-align:center;">Nenhum ponto encontrado.</div>`;
      return;
    }

    listEl.innerHTML = filtered.map((s) => {
      const countTrips = state.viewerScheduleIndex?.get(String(s.stop_id))?.length || 0;
      return `
        <div class="stop-dir-item" data-viewer-stop="${escapeHtml(s.stop_id)}">
          <span class="stop-id-tag">${escapeHtml(s.stop_id)}</span>
          <div class="route-item-text">
            <div class="route-item-name" title="${escapeHtml(s.stop_name)}">${escapeHtml(s.stop_name)}</div>
            <div class="route-item-meta">${countTrips} passagem(ns) prevista(s)</div>
          </div>
        </div>
      `;
    }).join('');
  }

  function handleViewerSelectStop(stopId) {
    if (!state.viewerFeed) return;
    const stop = state.viewerFeed.stops.find((s) => String(s.stop_id) === String(stopId));
    if (!stop) return;

    state.viewerSelectedStopId = String(stop.stop_id);
    state.viewerSelectedTripUid = null;
    state.viewerFilterService = 'ALL';
    state.viewerFilterRoute = 'ALL';

    $('viewer-panel-home').classList.add('hidden');
    $('viewer-panel-trip').classList.add('hidden');
    $('viewer-panel-stop').classList.remove('hidden');

    $('viewer-sel-stop-id').textContent = stop.stop_id;
    $('viewer-sel-stop-name').textContent = stop.stop_name;
    $('viewer-sel-stop-coords').textContent = `${stop.stop_lat.toFixed(5)}, ${stop.stop_lon.toFixed(5)}`;
    $('viewer-map-hint').textContent = 'Selecione uma viagem na lista à direita para visualizar o traçado (shape) e todas as paradas.';

    // Preencher filtros de calendario e linhas que passam neste ponto
    const entries = state.viewerScheduleIndex?.get(state.viewerSelectedStopId) || [];
    const services = Array.from(new Set(entries.map((e) => e.trip.service_id)));
    $('viewer-service-filter').innerHTML = [
      `<option value="ALL">Todos os dias (${entries.length})</option>`,
      ...services.map((svc) => `<option value="${escapeHtml(svc)}">${escapeHtml(svc)}</option>`)
    ].join('');

    const routeMap = new Map();
    entries.forEach((e) => routeMap.set(e.trip.route_id, e.trip.route_short_name));
    $('viewer-route-filter').innerHTML = [
      `<option value="ALL">Todas as linhas (${routeMap.size})</option>`,
      ...Array.from(routeMap.entries()).map(([rid, sname]) =>
        `<option value="${escapeHtml(rid)}">Linha ${escapeHtml(sname)}</option>`
      )
    ].join('');

    renderViewerStopTrips();
    MapEditor.renderViewerMap({
      allStops: state.viewerFeed.stops,
      selectedStopId: state.viewerSelectedStopId,
      selectedTrip: null,
      fitBounds: false
    });
    MapEditor.focusViewerPoint(stop.stop_lat, stop.stop_lon);
    refreshIcons();
  }

  function renderViewerStopTrips() {
    const entries = state.viewerScheduleIndex?.get(state.viewerSelectedStopId) || [];
    const filtered = entries.filter((e) => {
      if (state.viewerFilterService !== 'ALL' && e.trip.service_id !== state.viewerFilterService) return false;
      if (state.viewerFilterRoute !== 'ALL' && e.trip.route_id !== state.viewerFilterRoute) return false;
      return true;
    });

    const listEl = $('viewer-stop-trips-list');
    if (!filtered.length) {
      listEl.innerHTML = `<div class="muted" style="padding:20px; text-align:center;">Nenhuma viagem prevista para este filtro.</div>`;
      return;
    }

    listEl.innerHTML = filtered.map((e) => {
      const t = e.trip;
      const bg = `#${String(t.route_color || '001a67').replace('#', '')}`;
      const fg = `#${String(t.route_text_color || 'FFFFFF').replace('#', '')}`;
      return `
        <div class="viewer-trip-row" data-viewer-trip="${escapeHtml(t.uid)}">
          <div class="viewer-time-pill">${escapeHtml(e.atStopHHMM)}</div>
          <span class="route-badge" style="background:${bg};color:${fg};">${escapeHtml(t.route_short_name)}</span>
          <div class="route-item-text">
            <div class="route-item-name" title="${escapeHtml(t.headsign)}">${escapeHtml(t.headsign)}</div>
            <div class="route-item-meta">${escapeHtml(t.variation_name)} • ${escapeHtml(t.service_id)} • Parada #${e.stopSequence}</div>
          </div>
        </div>
      `;
    }).join('');
  }

  function handleViewerSelectTrip(tripUid) {
    const entries = state.viewerScheduleIndex?.get(state.viewerSelectedStopId) || [];
    const found = entries.find((e) => e.trip.uid === tripUid);
    if (!found) return;

    const trip = found.trip;
    state.viewerSelectedTripUid = tripUid;

    $('viewer-panel-home').classList.add('hidden');
    $('viewer-panel-stop').classList.add('hidden');
    $('viewer-panel-trip').classList.remove('hidden');

    const bg = `#${String(trip.route_color || '001a67').replace('#', '')}`;
    const fg = `#${String(trip.route_text_color || 'FFFFFF').replace('#', '')}`;

    $('viewer-trip-header').innerHTML = `
      <div style="display:flex; align-items:center; gap:10px;">
        <span class="route-badge lg" style="background:${bg};color:${fg};">${escapeHtml(trip.route_short_name)}</span>
        <div>
          <div style="font-weight:700; font-size:15px; color:var(--pmi-navy-dark);">${escapeHtml(trip.headsign)}</div>
          <div class="muted" style="font-size:12px;">
            ${escapeHtml(trip.variation_name)} • ${escapeHtml(trip.service_id)} • Saída ${escapeHtml(trip.departure)} / Chegada ${escapeHtml(trip.arrival)}
          </div>
        </div>
      </div>
    `;

    const stopsMap = new Map(state.viewerFeed.stops.map((s) => [String(s.stop_id), s]));
    $('viewer-trip-stops-list').innerHTML = trip.stopTimeline.map((st) => {
      const sObj = stopsMap.get(String(st.stop_id));
      const isOrigin = String(st.stop_id) === String(state.viewerSelectedStopId);
      return `
        <div class="viewer-seq-row ${isOrigin ? 'is-origin-stop' : ''}" data-viewer-focus-stop="${escapeHtml(st.stop_id)}">
          <span class="seq-num">${st.stop_sequence}</span>
          <div class="route-item-text">
            <div class="route-item-name">${escapeHtml(sObj?.stop_name || `Ponto #${st.stop_id}`)}</div>
            <div class="route-item-meta">ID: ${escapeHtml(st.stop_id)}${isOrigin ? ' • Ponto consultado' : ''}</div>
          </div>
          <div style="font-weight:700; color:var(--pmi-navy-dark);">${escapeHtml(st.time_hhmm)}</div>
        </div>
      `;
    }).join('');

    $('viewer-map-hint').textContent = `Exibindo trajeto e ${trip.stopTimeline.length} paradas da linha ${trip.route_short_name} (${trip.variation_name}).`;

    MapEditor.renderViewerMap({
      allStops: state.viewerFeed.stops,
      selectedStopId: state.viewerSelectedStopId,
      selectedTrip: trip,
      fitBounds: true
    });
    refreshIcons();
  }

  // ==================== VIEW 4: VISAO GERAL E EXPORTAR ====================

  function renderValidationList() {
    const items = state.lastValidationItems || [];
    const errCount = items.filter((i) => i.level === 'error').length;
    const warnCount = items.filter((i) => i.level === 'warn').length;

    $('validation-summary-bar').innerHTML = `
      <button class="val-filter-pill ${state.valFilter === 'ALL' ? 'active' : ''}" data-val-filter="ALL">Todos (${items.length})</button>
      <button class="val-filter-pill err ${state.valFilter === 'error' ? 'active' : ''}" data-val-filter="error">Erros (${errCount})</button>
      <button class="val-filter-pill warn ${state.valFilter === 'warn' ? 'active' : ''}" data-val-filter="warn">Avisos (${warnCount})</button>
    `;

    const filtered = items.filter((i) => state.valFilter === 'ALL' || i.level === state.valFilter);
    if (!filtered.length) {
      $('validation-report').innerHTML = `
        <div class="val-item ok">
          <i data-lucide="check-circle-2"></i>
          <span>Nenhum item encontrado neste filtro.</span>
        </div>`;
      refreshIcons();
      return;
    }

    $('validation-report').innerHTML = filtered.map((c) => `
      <div class="val-item ${c.level}">
        <i data-lucide="${c.level === 'ok' ? 'check-circle-2' : c.level === 'warn' ? 'alert-triangle' : 'x-circle'}"></i>
        <div class="val-body">
          <div class="val-top-row">
            ${c.category ? `<span class="val-cat-tag">${escapeHtml(c.category)}</span>` : ''}
            <strong>${escapeHtml(c.msg)}</strong>
          </div>
          ${c.detail ? `<div class="val-detail">${escapeHtml(c.detail)}</div>` : ''}
        </div>
      </div>
    `).join('');
    refreshIcons();
  }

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

    state.lastValidationItems = GtfsEngine.validateFeed(f);
    state.valFilter = 'ALL';
    renderValidationList();

    const fi = f.feed_info || {};
    const ag = f.agency?.[0] || {};
    const feriadosCount = (f.calendar_dates || []).length;
    $('overview-meta').innerHTML = `
      <div class="meta-row"><span>Publicador</span><span>${escapeHtml(fi.feed_publisher_name || '-')}</span></div>
      <div class="meta-row"><span>Operadora Principal</span><span>${escapeHtml(ag.agency_name || '-')}</span></div>
      <div class="meta-row"><span>Versão do Feed</span><span>${escapeHtml(fi.feed_version || '-')}</span></div>
      <div class="meta-row"><span>Início da Vigência</span><span>${escapeHtml(fi.feed_start_date || '-')}</span></div>
      <div class="meta-row"><span>Fim da Vigência</span><span>${escapeHtml(fi.feed_end_date || '-')}</span></div>
      <div class="meta-row"><span>Calendários Regulares</span><span>${f.calendar.map((c) => c.service_id).join(', ') || '-'}</span></div>
      <div class="meta-row"><span>Exceções / Feriados</span><span>${feriadosCount} registro(s)</span></div>
    `;
    refreshIcons();
  }

  async function exportFeedAsZip(feed) {
    if (!feed) return;
    flushActiveTimetableEdit();
    try {
      showToast('Gerando arquivo GTFS (.zip)...', 'info');
      const blob = await GtfsEngine.exportGtfsZip(feed);
      const now = new Date();
      const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
      const slug = feed.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
      downloadBlob(blob, `${slug || 'gtfs'}_${stamp}.zip`);
      showToast('GTFS (.zip) gerado e baixado.', 'success');
    } catch (err) {
      console.error(err);
      showToast('Erro ao gerar GTFS: ' + err.message, 'error');
    }
  }

  // ==================== VIEW 5: LINHAS E VARIACOES ====================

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
      const bg = `#${(r.route_color || '001a67').replace('#', '')}`;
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

    const bg = `#${(route.route_color || '001a67').replace('#', '')}`;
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

    if (hasShape && state.gisMode === 'draw-shape') state.gisMode = 'edit-shape';
    if (!hasShape && state.gisMode === 'edit-shape') state.gisMode = 'draw-shape';

    $('var-tt-count').textContent = v.timetable.length;
    $('var-headsign-input').value = v.headsign || '';

    document.querySelectorAll('.subtab-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.vartab === state.activeVarTab);
    });
    $('vartab-gis').classList.toggle('active', state.activeVarTab === 'gis');
    $('vartab-timetable').classList.toggle('active', state.activeVarTab === 'timetable');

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
        routeColor: route.route_color || '001a67',
        allStops: state.activeFeed.stops,
        showAllStops: state.showAllStops,
        mode: state.gisMode,
        fitBounds: fitMap
      });
      renderVariationStopsSequence();
    } else {
      renderTimetable();
    }
    updateUndoButtons();
    refreshIcons();
  }

  function renderVariationStopsSequence() {
    const v = getSelectedVariation();
    if (!v) return;
    const stopsMap = new Map(state.activeFeed.stops.map((s) => [String(s.stop_id), s]));
    $('seq-stops-count').textContent = v.stop_ids.length;

    const listEl = $('var-stops-list');
    if (!v.stop_ids.length) {
      listEl.innerHTML = `<div class="muted" style="padding:18px; text-align:center; font-size:13px;">Nenhuma parada selecionada.<br><br>Clique nos ícones de ponto de ônibus no mapa na ordem em que o ônibus passa.</div>`;
      return;
    }

    listEl.innerHTML = v.stop_ids.map((sid, idx) => {
      const stop = stopsMap.get(String(sid));
      const name = stop ? stop.stop_name : `Ponto #${sid} (não encontrado)`;
      return `
        <div class="seq-item" draggable="true" data-seq-idx="${idx}">
          <span class="seq-grip" title="Arraste para reordenar">⋮⋮</span>
          <span class="seq-num">${idx + 1}</span>
          <div class="seq-info" data-seq-focus="${idx}">
            <div class="seq-name" title="${escapeHtml(name)}">${escapeHtml(name)}</div>
            <div class="seq-id">ID: ${escapeHtml(sid)}</div>
          </div>
          <button class="seq-btn del" data-seq-del="${idx}" title="Remover parada">✕</button>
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
      pushUndoSnapshot(`Remover parada #${sid}`);
      v.stop_ids.splice(existingIdx, 1);
    } else {
      pushUndoSnapshot(`Adicionar parada #${sid}`);
      v.stop_ids.push(sid);
    }
    scheduleSave();
    renderRouteDetail(false);
  }

  function handleMapShapeChanged(newCoords, exitDrawMode) {
    const v = getSelectedVariation();
    if (!v) return;
    pushUndoSnapshot(exitDrawMode ? 'Desenhar novo shape' : 'Editar vértices do shape');
    v.shape = newCoords;
    if (exitDrawMode) {
      state.gisMode = 'edit-shape';
      showToast(`Shape desenhado com ${newCoords.length} vértices.`, 'success');
    }
    scheduleSave();
    const km = (GtfsEngine.polylineLengthMeters(v.shape || []) / 1000).toFixed(2);
    $('shape-stats-badge').textContent = `${km} km • ${v.shape.length} vértices`;
    if (exitDrawMode) renderVariationEditor(false);
  }

  // ==================== TIMETABLE EDITAVEL ====================

  function updateVariationBadgeCounts() {
    const route = getSelectedRoute();
    const v = getSelectedVariation();
    if (!route) return;
    const vars = state.activeFeed.variations.filter((x) => x.route_id === route.route_id);
    const totalTrips = vars.reduce((a, x) => a + (x.timetable?.length || 0), 0);
    $('detail-route-stats').textContent = `${vars.length} variação(ões) • ${totalTrips} viagens cadastradas`;
    if (v) {
      $('var-tt-count').textContent = v.timetable.length;
      const tab = $('variations-tabs').querySelector(`.var-tab[data-var-id="${CSS.escape(v.id)}"] .var-tab-meta`);
      if (tab) tab.textContent = `${v.stop_ids.length} pts • ${v.timetable.length} hor`;
    }
  }

  function isCompleteTimeString(raw) {
    const s = String(raw || '').trim().replace(/[.,;hH]/g, ':');
    return /^\d{1,2}:\d{2}$/.test(s) || /^\d{3,4}$/.test(s);
  }

  function updateRowDomDerived(tr, v, row) {
    const dur = GtfsEngine.calcDurationMinutes(row.departure, row.arrival);
    const durCell = tr.querySelector('.tt-dur-cell');
    if (durCell) durCell.textContent = dur !== null ? `${dur} min` : '-';
    const timeTag = String(row.departure || '').replace(/:/g, '').slice(0, 4);
    const previewCell = tr.querySelector('.tt-preview-cell');
    if (previewCell) previewCell.textContent = `${v.id}_${row.service_id}_${timeTag}`;
  }

  function isTimetableOutOfOrder(tt) {
    for (let i = 1; i < tt.length; i++) {
      const a = GtfsEngine.timeToSeconds(tt[i - 1].departure);
      const b = GtfsEngine.timeToSeconds(tt[i].departure);
      const va = a === null ? Number.MAX_SAFE_INTEGER : a;
      const vb = b === null ? Number.MAX_SAFE_INTEGER : b;
      if (vb < va) return true;
    }
    return false;
  }

  function updateSortButtonState(v) {
    const btn = $('btn-tt-sort-now');
    if (!btn || !v) return;
    const outOfOrder = isTimetableOutOfOrder(v.timetable || []);
    btn.classList.toggle('needs-sort', outOfOrder);
    const span = btn.querySelector('span');
    if (span) span.textContent = outOfOrder ? 'Ordenar lista' : 'Ordenar';
  }

  function flushActiveTimetableEdit() {
    const active = document.activeElement;
    if (active && active.classList && active.classList.contains('tt-time-input')) {
      active.blur();
    }
  }

  function commitTimeInputEdit(input, tr, v, forceToast = true) {
    if (!input || !tr || !v) return;
    const field = input.classList.contains('tt-inp-dep') ? 'departure' : 'arrival';
    const edit = (state.ttActiveEdit && state.ttActiveEdit.input === input) ? state.ttActiveEdit : null;
    if (edit) state.ttActiveEdit = null;

    let row = edit ? edit.row : null;
    if (!row) {
      const idx = parseInt(tr.dataset.ttIdx, 10);
      row = v.timetable[idx];
    }
    if (!row || v.timetable.indexOf(row) === -1) return;

    const raw = input.value.trim();
    const norm = GtfsEngine.normalizeTimeInput(raw);

    if (norm) {
      input.value = norm;
      input.classList.remove('input-invalid');
      row[field] = norm;
    } else {
      row[field] = raw;
      input.classList.add('input-invalid');
      if (raw && forceToast) {
        showToast('Horário inválido. Use HH:MM (ex: 06:20 ou 0620).', 'error');
      }
    }

    updateRowDomDerived(tr, v, row);
    updateSortButtonState(v);

    if (edit && row[field] !== edit.initialVal) {
      pushUndoFromRawFeed(edit.rawFeed, 'Editar horário');
      scheduleSave(false);
    } else if (!edit && norm) {
      scheduleSave(false);
    }
  }

  function renderTimetable(focusRowObj = null, shouldSort = true) {
    const v = getSelectedVariation();
    if (!v) return;

    if (shouldSort) {
      GtfsEngine.sortTimetable(v.timetable);
    }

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

    updateSortButtonState(v);

    if (!rowsIndexed.length) {
      tbody.innerHTML = `<tr><td colspan="7" class="center muted" style="padding:28px;">Nenhum horário cadastrado neste filtro. Clique em <strong>Adicionar Horário</strong>.</td></tr>`;
      return;
    }

    tbody.innerHTML = rowsIndexed.map(({ row, origIdx }, visualIdx) => {
      const dur = GtfsEngine.calcDurationMinutes(row.departure, row.arrival);
      const durLabel = dur !== null ? `${dur} min` : '-';
      const timeTag = String(row.departure || '').replace(/:/g, '').slice(0, 4);
      const previewTripId = `${v.id}_${row.service_id}_${timeTag}`;
      const svcOptions = services.map((s) =>
        `<option value="${escapeHtml(s)}" ${s === row.service_id ? 'selected' : ''}>${escapeHtml(s)}</option>`
      ).join('');

      const depValid = GtfsEngine.timeToSeconds(row.departure) !== null;
      const arrValid = GtfsEngine.timeToSeconds(row.arrival) !== null;

      return `
        <tr data-tt-idx="${origIdx}">
          <td class="muted">${visualIdx + 1}</td>
          <td><select class="tt-inp-svc">${svcOptions}</select></td>
          <td>
            <input
              type="text"
              inputmode="numeric"
              maxlength="8"
              placeholder="HH:MM"
              class="tt-time-input tt-inp-dep ${depValid ? '' : 'input-invalid'}"
              value="${escapeHtml(String(row.departure || '').slice(0, 5))}"
              autocomplete="off"
            />
          </td>
          <td>
            <input
              type="text"
              inputmode="numeric"
              maxlength="8"
              placeholder="HH:MM"
              class="tt-time-input tt-inp-arr ${arrValid ? '' : 'input-invalid'}"
              value="${escapeHtml(String(row.arrival || '').slice(0, 5))}"
              autocomplete="off"
            />
          </td>
          <td><span class="code-pill tt-dur-cell">${durLabel}</span></td>
          <td><code class="tt-preview-cell">${escapeHtml(previewTripId)}</code></td>
          <td style="text-align:right;">
            <button type="button" class="btn btn-xs btn-ghost tt-btn-dup" title="Duplicar linha">⧉</button>
            <button type="button" class="btn btn-xs btn-danger-ghost tt-btn-del" title="Excluir horário">✕</button>
          </td>
        </tr>
      `;
    }).join('');

    if (focusRowObj) {
      const idx = v.timetable.indexOf(focusRowObj);
      if (idx >= 0) {
        const tr = tbody.querySelector(`tr[data-tt-idx="${idx}"]`);
        const depInp = tr?.querySelector('.tt-inp-dep');
        if (depInp) {
          tr.scrollIntoView({ block: 'nearest' });
          depInp.focus();
          depInp.select();
        }
      }
    }
  }

  // ==================== MODAIS ====================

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
      const c = (route.route_color || '001a67').replace('#', '');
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
      $('mr-color').value = '#001a67';
      $('mr-color-hex').value = '001A67';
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
    const color = $('mr-color-hex').value.replace('#', '').trim() || '001a67';
    const textColor = $('mr-text-color-hex').value.replace('#', '').trim() || 'FFFFFF';

    if (!newId) return;

    if (origId) {
      if (newId !== origId && f.routes.some((r) => r.route_id === newId)) {
        showToast(`Já existe uma linha com route_id "${newId}".`, 'error');
        return;
      }
      const route = f.routes.find((r) => r.route_id === origId);
      if (!route) return;

      pushUndoSnapshot(`Editar linha ${origId}`);
      route.route_id = newId;
      route.route_short_name = shortName;
      route.route_long_name = longName;
      route.agency_id = agencyId;
      route.route_color = color;
      route.route_text_color = textColor;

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
          ? `Linha renomeada para "${newId}" (${updatedVars} variação(ões) atualizadas).`
          : 'Linha atualizada.',
        'success'
      );
    } else {
      if (f.routes.some((r) => r.route_id === newId)) {
        showToast(`Já existe uma linha com route_id "${newId}".`, 'error');
        return;
      }
      pushUndoSnapshot(`Criar linha ${newId}`);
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
      showToast(`Linha "${shortName}" criada.`, 'success');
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
      pushUndoSnapshot(`Renomear variação ${origId}`);
      v.id = newId;
      v.name = name || newId;
      v.direction_id = dir;
      v.headsign = headsign;
      state.selectedVariationId = newId;
      showToast('Variação atualizada.', 'success');
    } else {
      if (f.variations.some((v) => v.id === newId)) {
        showToast(`Já existe uma variação/shape com ID "${newId}".`, 'error');
        return;
      }
      pushUndoSnapshot(`Criar variação ${newId}`);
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
      showToast(`Variação "${newId}" criada.`, 'success');
    }
    scheduleSave(true);
    closeModals();
    renderRoutesList();
    renderRouteDetail(true);
  }

  function openHolidaySwapModal() {
    const f = state.activeFeed;
    if (!f || !f.calendar.length) return;
    const options = f.calendar
      .map((c) => `<option value="${escapeHtml(c.service_id)}">${escapeHtml(c.service_id)}</option>`)
      .join('');
    $('hs-remove-svc').innerHTML = options;
    $('hs-add-svc').innerHTML = `<option value="">(Nenhum, apenas suspender)</option>` + options;

    if (f.calendar.some((c) => c.service_id === 'dias_uteis')) $('hs-remove-svc').value = 'dias_uteis';
    if (f.calendar.some((c) => c.service_id === 'domingo')) $('hs-add-svc').value = 'domingo';

    openModal('modal-holiday-swap');
  }

  function handleHolidaySwapSubmit(e) {
    e.preventDefault();
    const f = state.activeFeed;
    const rawDate = $('hs-date').value;
    const gtfsDate = inputDateToGtfs(rawDate);
    const removeSvc = $('hs-remove-svc').value;
    const addSvc = $('hs-add-svc').value;

    if (!gtfsDate || !removeSvc) return;
    if (removeSvc === addSvc) {
      showToast('Selecione calendários diferentes para suspender e ativar.', 'error');
      return;
    }

    pushUndoSnapshot(`Exceção de feriado ${formatGtfsDateBR(gtfsDate)}`);
    if (!Array.isArray(f.calendar_dates)) f.calendar_dates = [];

    // Remove duplicatas exatas na mesma data/servico antes de inserir
    f.calendar_dates = f.calendar_dates.filter(
      (cd) => !(cd.date === gtfsDate && (cd.service_id === removeSvc || (addSvc && cd.service_id === addSvc)))
    );

    f.calendar_dates.push({
      service_id: removeSvc,
      date: gtfsDate,
      exception_type: 2
    });
    if (addSvc) {
      f.calendar_dates.push({
        service_id: addSvc,
        date: gtfsDate,
        exception_type: 1
      });
    }

    scheduleSave(true);
    closeModals();
    renderConfigsView();
    showToast(`Exceção aplicada para ${formatGtfsDateBR(gtfsDate)}.`, 'success');
  }

  // ==================== VIEW 6: PONTOS DE ONIBUS (STOPS) ====================

  function initStopsView() {
    if (!state.activeFeed) return;
    MapEditor.initStopsMap('stops-map', {
      onSelectStop: selectStopInDirectory,
      onCreateStopAt: handleCreateStopAtMap,
      onMoveStop: handleMoveStopOnMap
    });
    MapEditor.invalidateStopsMap();
    renderStopsDirectoryList();
    updateUndoButtons();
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
      usageEl.innerHTML = `<span class="muted" style="font-size:12px;">Nenhuma linha vinculada</span>`;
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
    pushUndoSnapshot(`Criar ponto #${newId}`);
    const newStop = {
      stop_id: newId,
      stop_name: `Ponto #${newId}`,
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
    showToast(`Ponto #${newId} criado. Edite o nome no painel à direita.`, 'success');
  }

  function handleMoveStopOnMap(stopId, newLat, newLon) {
    const stop = state.activeFeed.stops.find((s) => String(s.stop_id) === String(stopId));
    if (!stop) return;
    pushUndoSnapshot(`Mover ponto #${stopId}`);
    stop.stop_lat = newLat;
    stop.stop_lon = newLon;
    if (String(state.selectedStopId) === String(stopId)) {
      $('edit-stop-lat').value = newLat;
      $('edit-stop-lon').value = newLon;
    }
    scheduleSave();
    showToast(`Posição do ponto #${stopId} atualizada.`, 'success');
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

    if (newId !== origId && f.stops.some((s) => String(s.stop_id) === newId)) {
      showToast(`Já existe um ponto com ID "${newId}".`, 'error');
      return;
    }

    pushUndoSnapshot(`Editar ponto #${origId}`);
    if (newId !== origId) {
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
    showToast('Ponto de ônibus atualizado.', 'success');
  }

  function handleDeleteStop() {
    const f = state.activeFeed;
    const sid = $('edit-stop-original-id').value.trim();
    if (!sid) return;
    if (!confirm(`Excluir o ponto #${sid}? Ele também será removido das variações que o utilizam.`)) return;

    pushUndoSnapshot(`Excluir ponto #${sid}`);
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

  // ==================== VIEW 7: CONFIGURACOES E FERIADOS ====================

  function renderConfigsView() {
    const f = state.activeFeed;
    if (!f) return;
    if (!Array.isArray(f.calendar_dates)) f.calendar_dates = [];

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

    const services = f.calendar.map((c) => c.service_id);
    const cdTbody = $('cfg-caldates-tbody');
    if (!f.calendar_dates.length) {
      cdTbody.innerHTML = `<tr><td colspan="4" class="center muted" style="padding:20px;">Nenhuma exceção ou feriado cadastrado. Clique em <strong>Trocar Grade em Feriado</strong> ou <strong>Adicionar Exceção</strong>.</td></tr>`;
    } else {
      cdTbody.innerHTML = f.calendar_dates.map((cd, idx) => {
        const svcOpts = services.map((s) =>
          `<option value="${escapeHtml(s)}" ${s === cd.service_id ? 'selected' : ''}>${escapeHtml(s)}</option>`
        ).join('');
        return `
          <tr data-cd-idx="${idx}">
            <td><input type="date" class="cd-date" value="${gtfsDateToInput(cd.date)}" /></td>
            <td><select class="cd-svc">${svcOpts}</select></td>
            <td>
              <select class="cd-type">
                <option value="2" ${Number(cd.exception_type) === 2 ? 'selected' : ''}>2 - Remover serviço (não operar nesta data)</option>
                <option value="1" ${Number(cd.exception_type) === 1 ? 'selected' : ''}>1 - Adicionar serviço (operar nesta data)</option>
              </select>
            </td>
            <td><button class="btn btn-xs btn-danger-ghost cd-del" data-idx="${idx}">✕</button></td>
          </tr>
        `;
      }).join('');
    }
  }

  function saveAllConfigsFromDom() {
    const f = state.activeFeed;
    if (!f) return;

    pushUndoSnapshot('Salvar configurações do feed');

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

    const newCalDates = [];
    document.querySelectorAll('#cfg-caldates-tbody tr[data-cd-idx]').forEach((tr) => {
      const dt = inputDateToGtfs(tr.querySelector('.cd-date').value);
      const svc = tr.querySelector('.cd-svc').value.trim();
      const etype = parseInt(tr.querySelector('.cd-type').value, 10) === 1 ? 1 : 2;
      if (dt && svc) {
        newCalDates.push({ service_id: svc, date: dt, exception_type: etype });
      }
    });
    f.calendar_dates = newCalDates;

    saveActiveFeed(true).then((ok) => {
      renderConfigsView();
      if (ok) showToast('Configurações e feriados salvos.', 'success');
    });
  }

  // ==================== EVENT LISTENERS ====================

  function bindEvents() {
    // Atalhos globais: Ctrl+S (Salvar) e Ctrl+Z (Desfazer)
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        if (state.activeFeed) {
          e.preventDefault();
          saveActiveFeed();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        const tag = (e.target?.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
        if (state.activeFeed && state.undoStack.length > 0) {
          e.preventDefault();
          performUndo();
        }
      }
    });

    // Aviso ao fechar ou recarregar a aba com alteracoes nao salvas
    window.addEventListener('beforeunload', (e) => {
      if (state.activeFeed && state.hasUnsavedChanges) {
        e.preventDefault();
        e.returnValue = '';
      }
    });

    $('sidebar-btn-save').addEventListener('click', () => saveActiveFeed());
    $('sidebar-btn-save-as').addEventListener('click', openSaveAsModal);
    $('form-modal-save-as').addEventListener('submit', handleSaveAsSubmit);

    $('btn-undo-action').addEventListener('click', performUndo);
    $('btn-undo-stops').addEventListener('click', performUndo);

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
    $('btn-revalidate').addEventListener('click', renderOverview);
    $('validation-summary-bar').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-val-filter]');
      if (!btn) return;
      state.valFilter = btn.dataset.valFilter;
      renderValidationList();
    });
    $('btn-copy-validation').addEventListener('click', async () => {
      const items = state.lastValidationItems || [];
      const text = items.map((i) => `[${i.level.toUpperCase()}][${i.category || 'Geral'}] ${i.msg}${i.detail ? ' | ' + i.detail : ''}`).join('\n');
      try {
        await navigator.clipboard.writeText(text || 'Sem itens.');
        showToast('Relatório copiado para a área de transferência.', 'success');
      } catch {
        showToast('Não foi possível copiar automaticamente.', 'error');
      }
    });

    // Meus Feeds actions & Adicionar Feed (.zip)
    $('feeds-grid').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-feed-action]');
      if (!btn) return;
      handleFeedCardAction(btn.dataset.feedAction, btn.dataset.id);
    });

    $('btn-add-feed-zip').addEventListener('click', () => $('input-gtfs-zip').click());
    $('input-gtfs-zip').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (file) handleGtfsZipFile(file);
      e.target.value = '';
    });

    // Criar GTFS
    $('form-create-from-existing').addEventListener('submit', handleCreateFromExisting);
    $('form-create-blank').addEventListener('submit', handleCreateBlank);

    // Visualizar GTFS
    $('viewer-feed-select').addEventListener('change', async (e) => {
      const val = e.target.value;
      if (!val || val === '__external__') return;
      const f = await FeedStorage.getFeed(val);
      if (f) loadFeedIntoViewer(f, false);
    });

    $('btn-viewer-upload-zip').addEventListener('click', () => $('input-viewer-zip').click());
    $('input-viewer-zip').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        showToast(`Carregando ${file.name} no visualizador...`, 'info');
        const feed = await GtfsEngine.importGtfsZip(file);
        loadFeedIntoViewer(feed, true);
        showToast('GTFS carregado para visualização.', 'success');
      } catch (err) {
        showToast('Erro ao abrir GTFS: ' + err.message, 'error');
      }
      e.target.value = '';
    });

    $('btn-viewer-save-to-feeds').addEventListener('click', async () => {
      if (!state.viewerFeed) return;
      const copy = JSON.parse(JSON.stringify(state.viewerFeed));
      copy.id = GtfsEngine.generateId('feed');
      await FeedStorage.saveFeed(copy);
      state.feeds = await FeedStorage.getAllFeeds();
      state.viewerIsExternal = false;
      updateSidebarCounters();
      await initViewerView();
      $('viewer-feed-select').value = copy.id;
      $('btn-viewer-save-to-feeds').classList.add('hidden');
      showToast(`Feed "${copy.name}" salvo em Meus Feeds.`, 'success');
    });

    $('viewer-stop-search').addEventListener('input', renderViewerHome);
    $('viewer-stops-list').addEventListener('click', (e) => {
      const item = e.target.closest('[data-viewer-stop]');
      if (item) handleViewerSelectStop(item.dataset.viewerStop);
    });
    $('btn-viewer-back-stops').addEventListener('click', () => {
      state.viewerSelectedStopId = null;
      state.viewerSelectedTripUid = null;
      renderViewerHome();
      if (state.viewerFeed) {
        MapEditor.renderViewerMap({
          allStops: state.viewerFeed.stops,
          selectedStopId: null,
          selectedTrip: null,
          fitBounds: false
        });
      }
    });
    $('viewer-service-filter').addEventListener('change', (e) => {
      state.viewerFilterService = e.target.value;
      renderViewerStopTrips();
    });
    $('viewer-route-filter').addEventListener('change', (e) => {
      state.viewerFilterRoute = e.target.value;
      renderViewerStopTrips();
    });
    $('viewer-stop-trips-list').addEventListener('click', (e) => {
      const row = e.target.closest('[data-viewer-trip]');
      if (row) handleViewerSelectTrip(row.dataset.viewerTrip);
    });
    $('btn-viewer-back-to-stop').addEventListener('click', () => {
      if (state.viewerSelectedStopId) {
        handleViewerSelectStop(state.viewerSelectedStopId);
      } else {
        renderViewerHome();
      }
    });
    $('viewer-trip-stops-list').addEventListener('click', (e) => {
      const row = e.target.closest('[data-viewer-focus-stop]');
      if (!row || !state.viewerFeed) return;
      const stop = state.viewerFeed.stops.find((s) => String(s.stop_id) === String(row.dataset.viewerFocusStop));
      if (stop) MapEditor.focusViewerPoint(stop.stop_lat, stop.stop_lon);
    });

    // Linhas & Variacoes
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
      if (!confirm(`Excluir a linha "${r.route_short_name} - ${r.route_long_name}" e todas as suas variações?`)) return;
      pushUndoSnapshot(`Excluir linha ${r.route_short_name}`);
      state.activeFeed.routes = state.activeFeed.routes.filter((x) => x.route_id !== r.route_id);
      state.activeFeed.variations = state.activeFeed.variations.filter((v) => v.route_id !== r.route_id);
      state.selectedRouteId = state.activeFeed.routes[0]?.route_id || null;
      state.selectedVariationId = null;
      scheduleSave(true);
      renderRoutesList();
      renderRouteDetail(true);
      showToast('Linha excluída.', 'info');
    });

    // Variacoes Tabs & CRUD
    $('variations-tabs').addEventListener('click', (e) => {
      const tab = e.target.closest('.var-tab');
      if (!tab) return;
      flushActiveTimetableEdit();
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
      pushUndoSnapshot(`Duplicar variação ${v.id}`);
      const copy = JSON.parse(JSON.stringify(v));
      copy.id = newId;
      copy.name = newName;
      copy.direction_id = GtfsEngine.inferDirectionId(newName);
      state.activeFeed.variations.push(copy);
      state.selectedVariationId = newId;
      scheduleSave(true);
      renderRoutesList();
      renderRouteDetail(true);
      showToast(`Variação "${newId}" duplicada.`, 'success');
    });
    $('btn-delete-variation').addEventListener('click', () => {
      const v = getSelectedVariation();
      if (!v) return;
      if (!confirm(`Excluir a variação "${v.id}" e todos os seus horários?`)) return;
      pushUndoSnapshot(`Excluir variação ${v.id}`);
      state.activeFeed.variations = state.activeFeed.variations.filter((x) => x.id !== v.id);
      state.selectedVariationId = null;
      scheduleSave(true);
      renderRoutesList();
      renderRouteDetail(true);
      showToast('Variação excluída.', 'info');
    });

    // Sub-abas da Variacao (GIS vs Timetable)
    document.querySelectorAll('.subtab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        flushActiveTimetableEdit();
        state.activeVarTab = btn.dataset.vartab;
        renderVariationEditor(false);
      });
    });

    // Headsign inline
    $('var-headsign-input').addEventListener('focus', () => {
      $('var-headsign-input').dataset.prevVal = $('var-headsign-input').value;
    });
    $('var-headsign-input').addEventListener('change', (e) => {
      const v = getSelectedVariation();
      if (!v) return;
      const prev = e.target.dataset.prevVal ?? '';
      if (prev !== e.target.value) {
        const tempCurrent = e.target.value;
        v.headsign = prev;
        pushUndoSnapshot('Alterar letreiro');
        v.headsign = tempCurrent;
        scheduleSave();
      }
    });

    // Ferramentas GIS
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
      pushUndoSnapshot(`Excluir shape de ${v.id}`);
      v.shape = [];
      state.gisMode = 'stops';
      scheduleSave(true);
      renderVariationEditor(false);
      showToast('Shape excluído. Clique em "Desenhar Shape" para traçar um novo.', 'info');
    });

    $('chk-show-all-stops').addEventListener('change', (e) => {
      state.showAllStops = e.target.checked;
      renderVariationEditor(false);
    });

    // Sequencia de paradas: Drag & Drop + Remover + Focar no mapa
    const seqListEl = $('var-stops-list');

    seqListEl.addEventListener('dragstart', (e) => {
      const item = e.target.closest('.seq-item[data-seq-idx]');
      if (!item) return;
      state.dragStopFromIdx = parseInt(item.dataset.seqIdx, 10);
      item.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(state.dragStopFromIdx));
    });

    seqListEl.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const item = e.target.closest('.seq-item[data-seq-idx]');
      seqListEl.querySelectorAll('.seq-item').forEach((el) => {
        el.classList.remove('drag-over-top', 'drag-over-bottom');
      });
      if (!item) return;
      const rect = item.getBoundingClientRect();
      const isTop = e.clientY < rect.top + rect.height / 2;
      item.classList.add(isTop ? 'drag-over-top' : 'drag-over-bottom');
    });

    seqListEl.addEventListener('dragleave', (e) => {
      const item = e.target.closest('.seq-item[data-seq-idx]');
      if (item) item.classList.remove('drag-over-top', 'drag-over-bottom');
    });

    seqListEl.addEventListener('dragend', () => {
      state.dragStopFromIdx = null;
      seqListEl.querySelectorAll('.seq-item').forEach((el) => {
        el.classList.remove('dragging', 'drag-over-top', 'drag-over-bottom');
      });
    });

    seqListEl.addEventListener('drop', (e) => {
      e.preventDefault();
      const v = getSelectedVariation();
      const targetItem = e.target.closest('.seq-item[data-seq-idx]');
      const fromIdx = state.dragStopFromIdx;
      seqListEl.querySelectorAll('.seq-item').forEach((el) => {
        el.classList.remove('dragging', 'drag-over-top', 'drag-over-bottom');
      });
      if (!v || fromIdx === null || !targetItem) return;

      const toIdxRaw = parseInt(targetItem.dataset.seqIdx, 10);
      const rect = targetItem.getBoundingClientRect();
      const insertAfter = e.clientY >= rect.top + rect.height / 2;
      let insertIdx = insertAfter ? toIdxRaw + 1 : toIdxRaw;
      if (fromIdx < insertIdx) insertIdx -= 1;

      if (insertIdx === fromIdx || insertIdx < 0 || insertIdx >= v.stop_ids.length) return;

      pushUndoSnapshot('Reordenar paradas');
      const [moved] = v.stop_ids.splice(fromIdx, 1);
      v.stop_ids.splice(insertIdx, 0, moved);
      state.dragStopFromIdx = null;
      scheduleSave();
      renderRouteDetail(false);
    });

    seqListEl.addEventListener('click', (e) => {
      const v = getSelectedVariation();
      if (!v) return;
      const delBtn = e.target.closest('[data-seq-del]');
      if (delBtn) {
        const idx = parseInt(delBtn.dataset.seqDel, 10);
        pushUndoSnapshot(`Remover parada #${v.stop_ids[idx]}`);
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
      pushUndoSnapshot('Inverter ordem das paradas');
      v.stop_ids.reverse();
      scheduleSave();
      renderRouteDetail(false);
      showToast('Ordem das paradas invertida.', 'success');
    });

    $('btn-clear-stops').addEventListener('click', () => {
      const v = getSelectedVariation();
      if (!v?.stop_ids.length) return;
      if (!confirm('Remover todas as paradas desta variação?')) return;
      pushUndoSnapshot('Limpar paradas da variação');
      v.stop_ids = [];
      scheduleSave();
      renderRouteDetail(false);
    });

    // Timetable events (digitacao livre, sem perder foco)
    $('tt-service-filters').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-tt-svc]');
      if (!btn) return;
      flushActiveTimetableEdit();
      state.ttFilterService = btn.dataset.ttSvc;
      renderTimetable(null, true);
    });

    $('btn-tt-sort-now').addEventListener('click', () => {
      flushActiveTimetableEdit();
      renderTimetable(null, true);
      showToast('Horários ordenados por saída.', 'info');
    });

    $('btn-tt-add-row').addEventListener('click', () => {
      flushActiveTimetableEdit();
      const v = getSelectedVariation();
      if (!v) return;
      const defaultSvc = state.ttFilterService !== 'ALL'
        ? state.ttFilterService
        : (state.activeFeed.calendar[0]?.service_id || 'dias_uteis');
      const svcRows = v.timetable.filter((r) => r.service_id === defaultSvc);
      const last = svcRows.length ? svcRows[svcRows.length - 1] : v.timetable[v.timetable.length - 1];
      const maxSec = 29 * 3600 + 59 * 60;
      let dep = '06:00', arr = '06:30';
      if (last) {
        const lastDepSec = GtfsEngine.timeToSeconds(last.departure);
        const dur = GtfsEngine.calcDurationMinutes(last.departure, last.arrival);
        const durMin = (dur !== null && dur > 0 && dur <= 360) ? dur : 30;
        if (lastDepSec !== null) {
          const nextDepSec = Math.min(lastDepSec + 1800, maxSec);
          dep = GtfsEngine.secondsToHHMM(nextDepSec);
          arr = GtfsEngine.secondsToHHMM(Math.min(nextDepSec + durMin * 60, maxSec));
        }
      }
      pushUndoSnapshot('Adicionar horário');
      const newRow = { service_id: defaultSvc, departure: dep, arrival: arr };
      v.timetable.push(newRow);
      scheduleSave(false);
      updateVariationBadgeCounts();
      renderTimetable(newRow, false);
    });

    const ttBody = $('tt-table-body');

    ttBody.addEventListener('mousedown', (e) => {
      const input = e.target;
      if (!input.classList || !input.classList.contains('tt-time-input')) return;
      if (document.activeElement !== input) {
        input.dataset.selectOnMouseUp = '1';
      }
    });

    ttBody.addEventListener('mouseup', (e) => {
      const input = e.target;
      if (!input.classList || !input.classList.contains('tt-time-input')) return;
      if (input.dataset.selectOnMouseUp === '1') {
        delete input.dataset.selectOnMouseUp;
        if (input.selectionStart === input.selectionEnd) {
          e.preventDefault();
          input.select();
        }
      }
    });

    ttBody.addEventListener('focusin', (e) => {
      const target = e.target;
      const tr = target.closest('tr[data-tt-idx]');
      const v = getSelectedVariation();
      if (!tr || !v) return;
      const idx = parseInt(tr.dataset.ttIdx, 10);
      const row = v.timetable[idx];
      if (!row) return;

      if (target.classList.contains('tt-time-input')) {
        const field = target.classList.contains('tt-inp-dep') ? 'departure' : 'arrival';
        state.ttActiveEdit = {
          input: target,
          row,
          field,
          rawFeed: JSON.stringify(state.activeFeed),
          initialVal: row[field]
        };
        if (target.dataset.selectOnMouseUp !== '1') {
          target.select();
        }
      } else if (target.classList.contains('tt-inp-svc')) {
        state.ttActiveSvcRawFeed = JSON.stringify(state.activeFeed);
      }
    });

    ttBody.addEventListener('input', (e) => {
      const input = e.target;
      if (!input.classList || !input.classList.contains('tt-time-input')) return;
      const tr = input.closest('tr[data-tt-idx]');
      const v = getSelectedVariation();
      if (!tr || !v) return;
      const idx = parseInt(tr.dataset.ttIdx, 10);
      const row = v.timetable[idx];
      if (!row) return;

      const field = input.classList.contains('tt-inp-dep') ? 'departure' : 'arrival';
      const rawVal = input.value;
      const sanitized = rawVal.replace(/[^\d:.,;hH]/g, '');
      if (rawVal !== sanitized) {
        const pos = Math.max(0, (input.selectionStart || sanitized.length) - (rawVal.length - sanitized.length));
        input.value = sanitized;
        try { input.setSelectionRange(pos, pos); } catch (_) {}
      }

      input.classList.remove('input-invalid');

      if (isCompleteTimeString(sanitized)) {
        const norm = GtfsEngine.normalizeTimeInput(sanitized);
        if (norm) {
          row[field] = norm;
          updateRowDomDerived(tr, v, row);
          updateSortButtonState(v);
          scheduleSave(false);
        } else {
          input.classList.add('input-invalid');
        }
      }
    });

    ttBody.addEventListener('change', (e) => {
      if (!e.target.classList.contains('tt-inp-svc')) return;
      const tr = e.target.closest('tr[data-tt-idx]');
      const v = getSelectedVariation();
      if (!tr || !v) return;
      const idx = parseInt(tr.dataset.ttIdx, 10);
      const row = v.timetable[idx];
      if (!row) return;
      if (row.service_id !== e.target.value) {
        if (state.ttActiveSvcRawFeed) {
          pushUndoFromRawFeed(state.ttActiveSvcRawFeed, 'Alterar calendário do horário');
        }
        row.service_id = e.target.value;
        state.ttActiveSvcRawFeed = JSON.stringify(state.activeFeed);
        updateRowDomDerived(tr, v, row);
        scheduleSave(false);
      }
    });

    ttBody.addEventListener('keydown', (e) => {
      const input = e.target;
      if (!input.classList || !input.classList.contains('tt-time-input')) return;
      const tr = input.closest('tr[data-tt-idx]');

      if (e.key === 'Escape') {
        e.preventDefault();
        if (state.ttActiveEdit && state.ttActiveEdit.input === input) {
          input.value = state.ttActiveEdit.initialVal || '';
          input.classList.remove('input-invalid');
          const { row, field, initialVal } = state.ttActiveEdit;
          row[field] = initialVal;
          state.ttActiveEdit = null;
          const v = getSelectedVariation();
          if (tr && v) updateRowDomDerived(tr, v, row);
        }
        input.blur();
        return;
      }

      if (e.key === 'Enter') {
        e.preventDefault();
        if (!tr) {
          input.blur();
          return;
        }
        if (input.classList.contains('tt-inp-dep')) {
          const arrInp = tr.querySelector('.tt-inp-arr');
          if (arrInp) arrInp.focus();
          else input.blur();
        } else {
          const nextRow = tr.nextElementSibling;
          const nextDep = nextRow?.querySelector('.tt-inp-dep');
          if (nextDep) nextDep.focus();
          else input.blur();
        }
      }
    });

    ttBody.addEventListener('focusout', (e) => {
      const input = e.target;
      if (!input.classList || !input.classList.contains('tt-time-input')) return;
      delete input.dataset.selectOnMouseUp;
      const tr = input.closest('tr[data-tt-idx]');
      const v = getSelectedVariation();
      commitTimeInputEdit(input, tr, v, true);
    });

    ttBody.addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-tt-idx]');
      const v = getSelectedVariation();
      if (!tr || !v) return;
      const idx = parseInt(tr.dataset.ttIdx, 10);
      const row = v.timetable[idx];
      if (!row) return;

      if (e.target.closest('.tt-btn-del')) {
        state.ttActiveEdit = null;
        pushUndoSnapshot('Excluir horário');
        v.timetable.splice(idx, 1);
        scheduleSave(false);
        updateVariationBadgeCounts();
        renderTimetable(null, false);
      } else if (e.target.closest('.tt-btn-dup')) {
        flushActiveTimetableEdit();
        pushUndoSnapshot('Duplicar horário');
        const copy = { ...row };
        v.timetable.splice(idx + 1, 0, copy);
        scheduleSave(false);
        updateVariationBadgeCounts();
        renderTimetable(copy, false);
      }
    });

    // Modais
    document.querySelectorAll('.modal-close').forEach((b) => b.addEventListener('click', closeModals));
    $('modal-backdrop').addEventListener('click', (e) => {
      if (e.target === $('modal-backdrop')) closeModals();
    });
    $('form-modal-route').addEventListener('submit', handleSaveRouteModal);
    $('form-modal-variation').addEventListener('submit', handleSaveVariationModal);
    $('form-holiday-swap').addEventListener('submit', handleHolidaySwapSubmit);

    // Color pickers
    $('mr-color').addEventListener('input', (e) => { $('mr-color-hex').value = e.target.value.replace('#', '').toUpperCase(); });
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
      if (state.stopsAddMode) showToast('Clique no mapa para adicionar um novo ponto de ônibus.', 'info');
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

    // Configs & Calendar Dates View
    $('btn-save-all-configs').addEventListener('click', saveAllConfigsFromDom);
    $('btn-add-agency').addEventListener('click', () => {
      pushUndoSnapshot('Adicionar operadora');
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
      pushUndoSnapshot('Adicionar calendário');
      const fi = state.activeFeed.feed_info || {};
      state.activeFeed.calendar.push({
        service_id: `servico_${state.activeFeed.calendar.length + 1}`,
        monday: 1, tuesday: 1, wednesday: 1, thursday: 1, friday: 1, saturday: 0, sunday: 0,
        start_date: fi.feed_start_date || '20260101',
        end_date: fi.feed_end_date || '20261231'
      });
      renderConfigsView();
    });
    $('btn-add-cal-date').addEventListener('click', () => {
      pushUndoSnapshot('Adicionar exceção de feriado');
      if (!Array.isArray(state.activeFeed.calendar_dates)) state.activeFeed.calendar_dates = [];
      const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const defaultSvc = state.activeFeed.calendar[0]?.service_id || 'dias_uteis';
      state.activeFeed.calendar_dates.push({
        service_id: defaultSvc,
        date: today,
        exception_type: 2
      });
      renderConfigsView();
    });
    $('btn-holiday-swap').addEventListener('click', openHolidaySwapModal);

    $('cfg-agency-tbody').addEventListener('click', (e) => {
      const btn = e.target.closest('.ag-del');
      if (!btn) return;
      if (state.activeFeed.agency.length <= 1) {
        showToast('O feed precisa de pelo menos uma operadora.', 'error');
        return;
      }
      pushUndoSnapshot('Remover operadora');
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
      pushUndoSnapshot('Remover calendário');
      state.activeFeed.calendar.splice(parseInt(btn.dataset.idx, 10), 1);
      renderConfigsView();
    });
    $('cfg-caldates-tbody').addEventListener('click', (e) => {
      const btn = e.target.closest('.cd-del');
      if (!btn) return;
      pushUndoSnapshot('Remover exceção de feriado');
      state.activeFeed.calendar_dates.splice(parseInt(btn.dataset.idx, 10), 1);
      renderConfigsView();
    });
  }

  // ==================== BOOTSTRAP ====================

  async function init() {
    bindEvents();
    startAutoDraftTimer();
    state.feeds = await FeedStorage.getAllFeeds();
    updateSidebarCounters();
    renderMyFeeds();
    refreshIcons();
  }

  document.addEventListener('DOMContentLoaded', init);
  return { state };
})();
