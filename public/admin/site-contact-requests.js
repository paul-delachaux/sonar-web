(function (global) {
  var root = null;
  var loading = false;
  var requests = [];

  function authHeaders(extra) {
    var search = global.SonarArticleSearch;
    if (search && typeof search.authHeaders === 'function') {
      return search.authHeaders(extra || { Accept: 'application/json' });
    }
    var headers = Object.assign({}, extra || {});
    var token = global.__SONAR_GH_TOKEN || '';
    if (token) {
      headers.Authorization = 'Bearer ' + token;
      headers['X-Sonar-GitHub'] = token;
      headers['X-Github-Token'] = token;
    }
    return headers;
  }

  function escapeHtml(value) {
    return String(value || '').replace(/[&<>"']/g, function (char) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char];
    });
  }

  function formatDate(value) {
    var date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Date inconnue';
    return date.toLocaleString('fr-FR', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function request(url, options) {
    var config = Object.assign({ cache: 'no-store', headers: authHeaders() }, options || {});
    return fetch(url, config).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (data) {
        if (!response.ok) throw new Error(data.message || 'La requête a échoué (' + response.status + ').');
        return data;
      });
    });
  }

  function categoryLabel(category) {
    return {
      site: 'Remarque sur le site',
      article: 'Remarque sur un article',
      technical: 'Problème technique',
      application: 'Candidature à la rédaction'
    }[category] || 'Autre demande';
  }

  function decisionLabel(status) {
    return status === 'accepted' ? 'Acceptée' : status === 'declined' ? 'Refusée' : 'En attente';
  }

  function setStatus(message, isError) {
    var node = document.getElementById('sonar-contact-requests-status');
    if (!node) return;
    node.textContent = message || '';
    node.className = 'sonar-contact-requests-status' + (isError ? ' is-error' : '');
  }

  function attachmentMarkup(attachments) {
    if (!Array.isArray(attachments) || !attachments.length) return '';
    return '<div class="sonar-contact-request-files">' + attachments.map(function (item) {
      var isImage = String(item.type || '').indexOf('image/') === 0;
      return '<a href="' + escapeHtml(item.url) + '" target="_blank" rel="noopener noreferrer">' +
        (isImage ? '<img src="' + escapeHtml(item.url) + '" alt="Pièce jointe : ' + escapeHtml(item.name) + '">' : '<span class="sonar-contact-request-file-icon">DOC</span>') +
        '<span>' + escapeHtml(item.name) + ' · ' + Math.max(1, Math.round(Number(item.size || 0) / 1024)) + ' Ko</span></a>';
    }).join('') + '</div>';
  }

  function linkMarkup(value, label) {
    var raw = String(value || '').trim();
    if (!raw) return '';
    try {
      var url = new URL(raw);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return '<p><strong>' + label + ' :</strong> ' + escapeHtml(raw) + '</p>';
      return '<p><strong>' + label + ' :</strong> <a href="' + escapeHtml(url.href) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(raw) + '</a></p>';
    } catch (error) {
      return '<p><strong>' + label + ' :</strong> ' + escapeHtml(raw) + '</p>';
    }
  }

  function renderRequests() {
    var list = document.getElementById('sonar-contact-requests-list');
    if (!list) return;
    var categoryFilter = document.getElementById('sonar-contact-filter-category');
    var statusFilter = document.getElementById('sonar-contact-filter-status');
    var sort = document.getElementById('sonar-contact-sort');
    var filtered = requests.filter(function (item) {
      return (!categoryFilter || categoryFilter.value === 'all' || item.category === categoryFilter.value)
        && (!statusFilter || statusFilter.value === 'all' || item.status === statusFilter.value);
    });
    filtered.sort(function (a, b) {
      var delta = new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      return sort && sort.value === 'oldest' ? -delta : delta;
    });
    if (!filtered.length) {
      list.innerHTML = '<p class="sonar-contact-requests-empty">Aucune demande ne correspond aux filtres.</p>';
      return;
    }

    list.innerHTML = filtered.map(function (item) {
      var resolved = item.status !== 'pending';
      var decision = resolved
        ? '<p class="sonar-contact-decision"><strong>Décision : ' + escapeHtml(decisionLabel(item.status)) + '</strong> — ' + escapeHtml(item.response_by || '') +
          (item.responded_at ? ' · ' + escapeHtml(formatDate(item.responded_at)) : '') + '</p>'
        : '';
      var actions = resolved
        ? '<button type="button" class="sonar-contact-reopen" data-contact-reopen="' + escapeHtml(item.id) + '">Remettre en attente</button>'
        : '<button type="button" class="sonar-contact-accept" data-contact-decision="accepted" data-contact-id="' + escapeHtml(item.id) + '">Marquer comme acceptée</button>' +
          '<button type="button" class="sonar-contact-decline" data-contact-decision="declined" data-contact-id="' + escapeHtml(item.id) + '">Marquer comme refusée</button>';
      var adminNote =
        '<div class="sonar-contact-reply"><label for="sonar-contact-note-' + escapeHtml(item.id) + '">Note interne (facultative)</label>' +
        '<textarea id="sonar-contact-note-' + escapeHtml(item.id) + '" rows="4" maxlength="5000" placeholder="Ajoutez une note visible uniquement par les administrateurs…">' +
        escapeHtml(item.admin_note || '') + '</textarea>' +
        '<div class="sonar-contact-decisions">' +
        '<button type="button" class="sonar-contact-mail" data-contact-mailto="' + escapeHtml(item.id) + '">Envoyer un e-mail</button>' +
        '<button type="button" class="sonar-contact-save-note" data-contact-save-note="' + escapeHtml(item.id) + '">Enregistrer la note</button>' +
        actions +
        '</div></div>';

      return '<article class="sonar-contact-request-card">' +
        '<header class="sonar-contact-request-head"><label class="sonar-contact-select"><input type="checkbox" data-contact-select="' + escapeHtml(item.id) + '" aria-label="Sélectionner cette demande"><span></span></label>' +
          '<div class="sonar-contact-request-title"><span class="sonar-contact-category">' + escapeHtml(categoryLabel(item.category)) + '</span>' +
          '<span class="sonar-contact-state ' + escapeHtml(item.status) + '">' + escapeHtml(decisionLabel(item.status)) + '</span><h3>' + escapeHtml(item.subject) + '</h3></div>' +
          '<time datetime="' + escapeHtml(item.created_at) + '">' + escapeHtml(formatDate(item.created_at)) + '</time></header>' +
        '<div class="sonar-contact-request-contact"><strong>' + escapeHtml(item.contact_name) + '</strong> · <a href="mailto:' + escapeHtml(item.contact_email) + '">' + escapeHtml(item.contact_email) + '</a>' +
          (item.contact_phone ? ' · <a href="tel:' + escapeHtml(item.contact_phone) + '">' + escapeHtml(item.contact_phone) + '</a>' : '') + '</div>' +
        (item.article_reference ? '<p><strong>Article :</strong> ' + escapeHtml(item.article_reference) + '</p>' : '') +
        linkMarkup(item.portfolio_url, 'Écrits') +
        '<p class="sonar-contact-request-body">' + escapeHtml(item.body).replace(/\r?\n/g, '<br>') + '</p>' +
        attachmentMarkup(item.attachments) + decision + adminNote +
        '<footer><button type="button" class="sonar-contact-delete" data-contact-delete="' + escapeHtml(item.id) + '">Supprimer la demande</button></footer>' +
      '</article>';
    }).join('');
  }

  function loadRequests() {
    if (loading) return;
    loading = true;
    var list = document.getElementById('sonar-contact-requests-list');
    if (list) list.innerHTML = '<p class="sonar-contact-requests-empty">Chargement des demandes…</p>';
    request('/api/admin/site-contact-requests')
      .then(function (data) {
        requests = Array.isArray(data.requests) ? data.requests : [];
        renderRequests();
        setStatus('');
      })
      .catch(function (error) {
        setStatus(error.message || 'Impossible de charger les demandes.', true);
        if (list) list.innerHTML = '<p class="sonar-contact-requests-empty">Impossible de charger les demandes.</p>';
      })
      .then(function () { loading = false; });
  }

  function noteText(card) {
    var textarea = card && card.querySelector('textarea');
    return textarea ? textarea.value.trim() : '';
  }

  function openEmail(id) {
    var item = requests.find(function (requestItem) { return requestItem.id === id; });
    if (!item || !item.contact_email) {
      setStatus('L’adresse e-mail de cette demande est invalide.', true);
      return;
    }
    var subject = 'Le Sonar — réponse à votre demande : ' + item.subject;
    var message = [
      'Bonjour ' + (item.contact_name || 'lecteur ou lectrice') + ',',
      '',
      'Nous revenons vers vous concernant votre demande « ' + item.subject + ' ».',
      '',
      'L’équipe de la rédaction',
    ].join('\n');
    global.location.href = 'mailto:' + item.contact_email
      + '?subject=' + encodeURIComponent(subject)
      + '&body=' + encodeURIComponent(message);
  }

  function saveNote(id, button) {
    var card = button.closest('.sonar-contact-request-card');
    button.disabled = true;
    setStatus('Enregistrement de la note…');
    request('/api/admin/site-contact-requests', {
      method: 'PATCH',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ id: id, action: 'save_note', note: noteText(card) }),
    }).then(function () {
      setStatus('Note interne enregistrée.');
      loadRequests();
    }).catch(function (error) {
      setStatus(error.message || 'La note n’a pas pu être enregistrée.', true);
      button.disabled = false;
    });
  }

  function saveDecision(id, decision, button) {
    var card = button.closest('.sonar-contact-request-card');
    var action = decision === 'accepted' ? 'marquer la demande comme acceptée' : 'marquer la demande comme refusée';
    if (!global.confirm('Après avoir envoyé le courriel depuis votre messagerie, confirmer que vous souhaitez ' + action + ' ?')) return;
    button.disabled = true;
    setStatus('Enregistrement de la décision…');
    request('/api/admin/site-contact-requests', {
      method: 'PATCH',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ id: id, action: 'decide', decision: decision, note: noteText(card) }),
    }).then(function () {
      setStatus('Décision enregistrée.');
      loadRequests();
    }).catch(function (error) {
      setStatus(error.message || 'La décision n’a pas pu être enregistrée.', true);
      button.disabled = false;
    });
  }

  function reopenRequest(id, button) {
    if (!global.confirm('Remettre cette demande en attente ? Sa note interne sera conservée.')) return;
    button.disabled = true;
    request('/api/admin/site-contact-requests', {
      method: 'PATCH',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ id: id, action: 'reopen' }),
    }).then(function () {
      setStatus('Demande remise en attente.');
      loadRequests();
    }).catch(function (error) {
      setStatus(error.message || 'La demande n’a pas pu être réouverte.', true);
      button.disabled = false;
    });
  }

  function selectedIds() {
    return Array.from(document.querySelectorAll('[data-contact-select]:checked'))
      .map(function (input) { return input.getAttribute('data-contact-select'); })
      .filter(Boolean);
  }

  function deleteRequests(ids) {
    if (!ids.length) {
      setStatus('Sélectionnez au moins une demande.', true);
      return;
    }
    if (!global.confirm('Supprimer définitivement ' + ids.length + ' demande(s) et leurs pièces jointes ?')) return;
    request('/api/admin/site-contact-requests', {
      method: 'DELETE',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ ids: ids }),
    }).then(function (data) {
      setStatus((data.deleted || 0) + ' demande(s) supprimée(s).');
      loadRequests();
    }).catch(function (error) {
      setStatus(error.message || 'Les demandes n’ont pas pu être supprimées.', true);
    });
  }

  function installStyles() {
    if (document.getElementById('sonar-contact-requests-styles')) return;
    var style = document.createElement('style');
    style.id = 'sonar-contact-requests-styles';
    style.textContent =
      '#sonar-site-contact-requests[hidden]{display:none!important}' +
      '#sonar-site-contact-requests{position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,.72);padding:16px;overflow:auto;color:#f8f7ff;font:14px/1.5 Arial,sans-serif}' +
      '.sonar-contact-requests-panel{position:relative;width:min(1050px,100%);min-height:60vh;margin:4vh auto;padding:24px;border:1px solid #47455e;border-radius:12px;background:#090923;box-shadow:0 20px 70px #000}' +
      '.sonar-contact-requests-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;margin-bottom:20px}' +
      '.sonar-contact-requests-head h2{margin:0;color:#fff;font-size:24px}.sonar-contact-requests-head p{margin:0 0 4px;color:#ff9a3c;font-size:11px;font-weight:800;letter-spacing:.1em;text-transform:uppercase}' +
      '.sonar-contact-requests-close,.sonar-contact-requests-refresh,.sonar-contact-delete,.sonar-contact-decisions button,.sonar-contact-bulk-delete{border:1px solid #57556e;border-radius:6px;padding:8px 11px;background:#292742;color:#fff;font-weight:700;cursor:pointer}' +
      '.sonar-contact-requests-close:hover,.sonar-contact-requests-refresh:hover{background:#3a3855}' +
      '.sonar-contact-requests-tools{display:flex;flex-wrap:wrap;align-items:end;gap:10px;margin-bottom:16px}' +
      '.sonar-contact-requests-tools label{display:grid;gap:5px;color:#c9c8d2;font-size:12px;font-weight:700}' +
      '.sonar-contact-requests-tools select{min-width:170px;border:1px solid #55536c;border-radius:6px;padding:8px;background:#10102d;color:#fff}' +
      '.sonar-contact-bulk-delete{margin-left:auto;border-color:#873f48;background:#401d27;color:#ffd9dc}' +
      '.sonar-contact-requests-list{display:grid;gap:14px}' +
      '.sonar-contact-request-card{padding:16px;border:1px solid #38374d;border-radius:9px;background:#12122d}' +
      '.sonar-contact-request-head{display:flex;align-items:flex-start;gap:12px}.sonar-contact-select{padding-top:5px}.sonar-contact-select input{width:17px;height:17px;accent-color:#ff7900}' +
      '.sonar-contact-request-title{flex:1;min-width:0}.sonar-contact-request-title h3{margin:7px 0 0;color:#fff;font-size:17px}' +
      '.sonar-contact-request-head time{color:#aaa9b7;font-size:12px;text-align:right}' +
      '.sonar-contact-category,.sonar-contact-state{display:inline-block;margin-right:6px;border-radius:99px;padding:3px 8px;background:#292742;color:#deddea;font-size:11px;font-weight:700}' +
      '.sonar-contact-state.pending{background:#4b371f;color:#ffd5a1}.sonar-contact-state.accepted{background:#1d4931;color:#b9f4ce}.sonar-contact-state.declined{background:#54292e;color:#ffc3c8}' +
      '.sonar-contact-request-contact{margin:12px 0;color:#d2d1dc}.sonar-contact-request-card a{color:#ffae63}.sonar-contact-request-card>p{margin:8px 0;color:#e3e1eb}' +
      '.sonar-contact-request-body{white-space:normal;overflow-wrap:anywhere;line-height:1.55}' +
      '.sonar-contact-request-files{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}.sonar-contact-request-files a{display:grid;gap:5px;width:min(220px,45%);color:#e2e0eb;font-size:12px;text-decoration:none}' +
      '.sonar-contact-request-files img{width:100%;height:130px;border-radius:5px;background:#07071a;object-fit:contain}.sonar-contact-request-file-icon{display:grid;height:75px;place-items:center;border:1px solid #4b4962;border-radius:5px;background:#1a1933;color:#ff9a3c;font-weight:800}' +
      '.sonar-contact-reply{display:grid;gap:8px;margin-top:14px;padding-top:12px;border-top:1px solid #39374f}.sonar-contact-reply label{font-size:12px;font-weight:700;color:#d5d4df}' +
      '.sonar-contact-reply textarea{box-sizing:border-box;width:100%;border:1px solid #55536c;border-radius:6px;padding:10px;background:#0a0a22;color:#fff;font:inherit;resize:vertical}.sonar-contact-reply textarea::placeholder{color:#9998aa}' +
      '.sonar-contact-decisions{display:flex;flex-wrap:wrap;gap:8px}.sonar-contact-decisions button:disabled{opacity:.55;cursor:wait}.sonar-contact-mail,.sonar-contact-save-note{background:#292742!important}.sonar-contact-accept{background:#1e5938!important;border-color:#2d8051!important}.sonar-contact-decline{background:#632a31!important;border-color:#97444d!important}.sonar-contact-reopen{background:#4b371f!important;border-color:#76572c!important;color:#ffd5a1!important}' +
      '.sonar-contact-delete{margin-top:12px;border-color:#873f48;background:#401d27;color:#ffd9dc}.sonar-contact-requests-empty{color:#aaa9b7;text-align:center;padding:35px 10px}' +
      '.sonar-contact-requests-status{min-height:20px;margin:0 0 10px;color:#b6f2c0}.sonar-contact-requests-status.is-error{color:#ffb5b5}' +
      '@media(max-width:650px){#sonar-site-contact-requests{padding:7px}.sonar-contact-requests-panel{margin:8px auto;padding:14px}.sonar-contact-request-head{flex-wrap:wrap}.sonar-contact-request-head time{width:100%;text-align:left;padding-left:29px}.sonar-contact-requests-tools{align-items:stretch;flex-direction:column}.sonar-contact-requests-tools label,.sonar-contact-requests-tools select{width:100%;box-sizing:border-box}.sonar-contact-bulk-delete{margin:0}.sonar-contact-request-files a{width:calc(50% - 5px)}}';
    document.head.appendChild(style);
  }

  function ensurePanel() {
    if (root) return root;
    root = document.createElement('div');
    root.id = 'sonar-site-contact-requests';
    root.hidden = true;
    root.innerHTML =
      '<section class="sonar-contact-requests-panel" role="dialog" aria-modal="true" aria-labelledby="sonar-contact-requests-title">' +
        '<header class="sonar-contact-requests-head"><div><p>Administration</p><h2 id="sonar-contact-requests-title">Demandes de contact</h2></div><button type="button" class="sonar-contact-requests-close" aria-label="Fermer">Fermer</button></header>' +
        '<p id="sonar-contact-requests-status" class="sonar-contact-requests-status" role="status"></p>' +
        '<div class="sonar-contact-requests-tools">' +
          '<label>Type de demande<select id="sonar-contact-filter-category"><option value="all">Tous les types</option><option value="site">Remarque sur le site</option><option value="article">Remarque sur un article</option><option value="technical">Problème technique</option><option value="application">Candidature</option></select></label>' +
          '<label>Décision<select id="sonar-contact-filter-status"><option value="all">Toutes</option><option value="pending">En attente</option><option value="accepted">Acceptées</option><option value="declined">Refusées</option></select></label>' +
          '<label>Trier par<select id="sonar-contact-sort"><option value="newest">Date : plus récente</option><option value="oldest">Date : plus ancienne</option></select></label>' +
          '<button type="button" class="sonar-contact-bulk-delete" id="sonar-contact-bulk-delete">Supprimer la sélection</button>' +
          '<button type="button" class="sonar-contact-requests-refresh">Actualiser</button>' +
        '</div><div id="sonar-contact-requests-list" class="sonar-contact-requests-list"></div>' +
      '</section>';
    document.body.appendChild(root);
    installStyles();

    root.addEventListener('click', function (event) {
      var target = event.target;
      if (!target || !target.closest) return;
      if (target.closest('.sonar-contact-requests-close')) close();
      if (target.closest('.sonar-contact-requests-refresh')) loadRequests();
      if (target.closest('#sonar-contact-bulk-delete')) deleteRequests(selectedIds());
      var mailto = target.closest('[data-contact-mailto]');
      if (mailto) openEmail(mailto.getAttribute('data-contact-mailto'));
      var note = target.closest('[data-contact-save-note]');
      if (note) saveNote(note.getAttribute('data-contact-save-note'), note);
      var decision = target.closest('[data-contact-decision]');
      if (decision) saveDecision(decision.getAttribute('data-contact-id'), decision.getAttribute('data-contact-decision'), decision);
      var reopen = target.closest('[data-contact-reopen]');
      if (reopen) reopenRequest(reopen.getAttribute('data-contact-reopen'), reopen);
      var remove = target.closest('[data-contact-delete]');
      if (remove) deleteRequests([remove.getAttribute('data-contact-delete')]);
    });
    root.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') close();
    });
    ['sonar-contact-filter-category', 'sonar-contact-filter-status', 'sonar-contact-sort'].forEach(function (id) {
      document.getElementById(id).addEventListener('change', renderRequests);
    });
    return root;
  }

  function open() {
    var role = global.__SONAR_CMS_ROLE;
    if (role !== 'admin' && role !== 'superadmin') return;
    ensurePanel().hidden = false;
    loadRequests();
  }

  function close() {
    if (root) root.hidden = true;
  }

  function addNav(sidebar) {
    var role = global.__SONAR_CMS_ROLE;
    var existing = document.getElementById('cms-site-contact-requests-nav');
    if (role !== 'admin' && role !== 'superadmin') {
      if (existing) existing.remove();
      return;
    }
    if (existing) return;
    var anchor = document.getElementById('cms-feedback-nav')
      || document.getElementById('cms-announcements-nav')
      || document.getElementById('cms-logs-nav');
    var item = document.createElement('button');
    item.type = 'button';
    item.id = 'cms-site-contact-requests-nav';
    item.className = 'cms-moderation-item';
    item.style.paddingLeft = '10px';
    item.textContent = 'Demandes de contact';
    item.addEventListener('click', open);
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(item, anchor.nextSibling);
    else if (sidebar) sidebar.appendChild(item);
  }

  global.SonarAdminContactRequests = { open: open, close: close, addNav: addNav };
})(window);
