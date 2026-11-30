/**
 * Initialise Decap avec les collections Catégories et les champs
 * Configuration Catégories générés depuis src/data/domains.json.
 */
(function (global) {
  var HARDCODED_FILTERS = {
    articles_politique: true,
    articles_culture: true,
    articles_societe: true,
    articles_technologie: true
  };

  function domainCollectionName(slug) {
    return 'articles_' + String(slug || '').replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '');
  }

  function fieldSafe(slug) {
    return String(slug || '').replace(/[^a-z0-9]+/gi, '_');
  }

  function makeArticlesCollection(domain) {
    var slug = domain.slug;
    return {
      name: domainCollectionName(slug),
      label: domain.label || slug,
      folder: 'src/content/articles',
      filter: { field: 'category', value: slug },
      create: false,
      fields: [
        { label: 'Titre', name: 'title', widget: 'string' },
        { label: 'Visible sur le site ?', name: 'isVisible', widget: 'boolean', default: true, required: false }
      ]
    };
  }

  function makeCategoryBlock(domain) {
    var slug = domain.slug;
    var nested = Boolean(domain.parent);
    var labelSource = nested
      ? (domain.shortLabel || String(domain.label || '').split(' — ').slice(1).join(' — ') || domain.label)
      : (domain.label || slug);
    var label = String(labelSource || slug).toLocaleUpperCase('fr-FR');
    return [
      { label: label, name: 'sep_' + fieldSafe(slug), widget: 'separator', required: false, collapsed: true, nested: nested },
      {
        label: 'Articles mis en avant et leur apparence',
        name: slug + '_featuredArticles',
        widget: 'domain-featured-editor',
        domain_slug: slug,
        required: false,
        hint: 'Choisis jusqu’à trois articles ; leur style reste associé à chaque emplacement.'
      }
    ];
  }

  function patchHomepageFields(file) {
    if (!file || !Array.isArray(file.fields)) return;
    var legacyNames = {
      sep_article_une: true,
      heroArticle: true,
      sep_sidebar_long: true,
      sidebarLongArticle: true,
      sidebarSmallArticleCount: true,
      sidebarSmallArticles: true,
      sep_sidebar_mid: true,
      bottomArticleCount: true,
      bottomArticles: true,
      bottomArticlesStyles: true,
      sep_sidebar_left: true,
      asymLeftArticles: true,
      asymLeftStyles: true,
      sep_giant_article: true,
      asymRightArticle: true,
      asymRightStyle: true
    };
    var fields = [];
    var inserted = false;
    file.fields.forEach(function (field) {
      if (!field || !legacyNames[field.name]) {
        fields.push(field);
        return;
      }
      if (inserted) return;
      fields.push({
        label: 'Articles et mise en page de l’accueil',
        name: 'homepage_featuredArticles',
        widget: 'homepage-featured-editor',
        required: false
      });
      inserted = true;
    });
    if (!inserted) {
      fields.push({
        label: 'Articles et mise en page de l’accueil',
        name: 'homepage_featuredArticles',
        widget: 'homepage-featured-editor',
        required: false
      });
    }
    file.fields = fields;
  }

  function patchConfig(config, domains) {
    var list = Array.isArray(domains) ? domains.filter(function (d) { return d && d.slug; }) : [];
    config.collections = (config.collections || []).filter(function (col) {
      return !HARDCODED_FILTERS[col && col.name];
    });

    // The dedicated video collection already uses the generated articles_video name.
    var generated = list
      .filter(function (domain) { return domain.slug !== 'video'; })
      .map(makeArticlesCollection);
    var insertAt = 0;
    config.collections.forEach(function (col, index) {
      if (col && (col.name === 'articles' || col.name === 'breves' || col.name === 'revues_musicales')) insertAt = index + 1;
    });
    generated.forEach(function (col, i) {
      config.collections.splice(insertAt + i, 0, col);
    });

    config.collections.forEach(function (col) {
      if (!col || col.name !== 'settings' || !Array.isArray(col.files)) return;
      col.files.forEach(function (file) {
        if (file && file.name === 'categories') {
          file.fields = list.reduce(function (fields, domain) {
            return fields.concat(makeCategoryBlock(domain));
          }, []);
        }
        if (file && file.name === 'homepage') patchHomepageFields(file);
      });
    });

    return config;
  }

  function readGithubSession() {
    var token = global.__SONAR_GH_TOKEN || '';
    var login = global.__SONAR_GH_LOGIN || '';
    var search = global.SonarArticleSearch;
    if (search) {
      if (!token && typeof search.githubToken === 'function') token = search.githubToken() || '';
      if (!login && typeof search.githubLogin === 'function') login = search.githubLogin() || '';
    }
    var keys = ['decap-cms-user', 'netlify-cms-user', 'decap-cms.user', 'netlify-cms.user'];
    for (var i = 0; i < keys.length; i++) {
      try {
        var raw = global.localStorage.getItem(keys[i]);
        if (!raw) continue;
        var data = JSON.parse(raw);
        if (!data) continue;
        if (!token) token = data.token || data.access_token || data.accessToken || '';
        if (!login) login = String(data.login || (data.user && data.user.login) || '').toLowerCase();
      } catch (e) {}
    }
    if (token) global.__SONAR_GH_TOKEN = token;
    if (login) global.__SONAR_GH_LOGIN = login;
    return { token: token, login: login };
  }

  function githubToken() {
    return readGithubSession().token || '';
  }

  function parseDomainsFile(data) {
    if (!data) return { domains: [], subdomains: [] };
    if (Array.isArray(data.domains) || Array.isArray(data.subdomains)) {
      return {
        domains: Array.isArray(data.domains) ? data.domains : [],
        subdomains: Array.isArray(data.subdomains) ? data.subdomains : []
      };
    }
    if (Array.isArray(data)) return { domains: data, subdomains: [] };
    return { domains: [], subdomains: [] };
  }

  function flattenDomains(file) {
    var mains = (file && file.domains) || [];
    var subs = (file && file.subdomains) || [];
    var out = [];
    var used = Object.create(null);
    mains.forEach(function (d) {
      if (!d || !d.slug) return;
      out.push(d);
      used[d.slug] = true;
      subs.forEach(function (s) {
        if (!s || !s.slug || s.parent !== d.slug) return;
        out.push({
          slug: s.slug,
          label: (d.label || d.slug) + ' — ' + (s.label || s.slug),
          shortLabel: s.label || s.slug,
          labelEn: s.labelEn,
          visible: s.visible !== false,
          parent: d.slug
        });
        used[s.slug] = true;
      });
    });
    subs.forEach(function (s) {
      if (!s || !s.slug || used[s.slug]) return;
      out.push(s);
    });
    return out;
  }

  function patchCategorySelect(config, flat) {
    var options = (flat || []).filter(function (d) { return d && d.slug; }).map(function (d) {
      return { label: d.label || d.slug, value: d.slug };
    });
    if (!options.length) return;
    (config.collections || []).forEach(function (col) {
      if (!col || (col.name !== 'articles' && col.name !== 'breves') || !Array.isArray(col.fields)) return;
      col.fields.forEach(function (field, i) {
        if (!field || field.name !== 'category') return;
        col.fields[i] = {
          label: field.label || 'Catégorie',
          name: 'category',
          widget: 'select',
          options: options,
          hint: 'Domaines et sous-domaines (Paramètres → Domaines). Un article de sous-domaine apparaît aussi sur la page du domaine principal.'
        };
      });
    });
  }

  function patchAuthorSelects(config, authors) {
    var options = (authors || []).filter(function (name) {
      return typeof name === 'string' && name.trim();
    }).map(function (name) {
      return { label: name, value: name };
    });
    if (!options.length) return;
    (config.collections || []).forEach(function (col) {
      if (!col || !Array.isArray(col.fields)) return;
      col.fields.forEach(function (field) {
        if (!field || (field.name !== 'author' && field.name !== 'author2')) return;
        field.options = options;
      });
    });
  }

  function patchNewArticleDefaults(config, authorName) {
    var dateDefault = new Date().toISOString();
    global.__SONAR_NEW_ARTICLE_DEFAULT_DATE = dateDefault;
    var articleCollections = ['articles', 'breves', 'revues_musicales'];
    (config.collections || []).forEach(function (collection) {
      if (!collection || articleCollections.indexOf(collection.name) === -1) return;
      (collection.fields || []).forEach(function (field) {
        if (!field) return;
        if (field.name === 'date') field.default = dateDefault;
        if (field.name === 'author' && authorName) field.default = authorName;
      });
    });
  }

  function loadDomainsFromGithub() {
    var token = githubToken();
    if (!token) return Promise.resolve(null);
    return fetch(
      'https://api.github.com/repos/paul-delachaux/sonar-web/contents/src/data/domains.json?ref=main',
      {
        headers: {
          Authorization: 'Bearer ' + token,
          Accept: 'application/vnd.github.raw+json',
          'User-Agent': 'le-sonar-admin'
        }
      }
    ).then(function (res) {
      if (!res.ok) return null;
      return res.text().then(function (text) {
        try {
          return parseDomainsFile(JSON.parse(text));
        } catch (e) {
          return null;
        }
      });
    }).catch(function () { return null; });
  }

  function loadDomainsFromApi() {
    return fetch('/api/domains', { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) return [];
        return res.json().then(parseDomainsFile);
      })
      .catch(function () { return []; });
  }

  function loadDomains() {
    return loadDomainsFromGithub().then(function (fromGh) {
      if (fromGh && fromGh.domains && fromGh.domains.length) return fromGh;
      return loadDomainsFromApi();
    });
  }

  function authHeaders() {
    var search = global.SonarArticleSearch;
    if (search && typeof search.authHeaders === 'function') {
      return search.authHeaders({ Accept: 'application/json' });
    }
    var headers = { Accept: 'application/json' };
    var token = githubToken();
    if (token) {
      headers.Authorization = 'Bearer ' + token;
      headers['X-Sonar-GitHub'] = token;
      headers['X-Github-Token'] = token;
    }
    return headers;
  }

  function loadCurrentAuthorName(me) {
    if (!me || !me.role || !me.login || me.login === 'local-dev') return Promise.resolve('');
    return fetch('/api/admin/author-profiles', { headers: authHeaders(), cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('Chargement du profil auteur associé impossible (' + res.status + ').');
        return res.json();
      })
      .then(function (data) {
        if (data && data.profile && typeof data.profile.name === 'string') {
          return data.profile.name;
        }
        var profiles = data && Array.isArray(data.profiles) ? data.profiles : [];
        var login = String(me.login).trim().toLowerCase();
        var profile = profiles.find(function (item) {
          return item && String(item.account || '').trim().toLowerCase() === login;
        });
        return profile && typeof profile.name === 'string' ? profile.name : '';
      })
      .catch(function (err) {
        console.warn('[sonar cms] profil auteur par défaut indisponible', err);
        return '';
      });
  }

  function setDateForNewArticle(payload) {
    if (!/^#\/collections\/(articles|breves|revues_musicales)\/new(?:[/?]|$)/.test(global.location.hash || '')) return;
    var entry = payload && payload.entry;
    if (!entry || typeof entry.get !== 'function') return;
    var data = entry.get('data');
    if (!data || typeof data.get !== 'function' || typeof data.set !== 'function') return;
    var currentDate = data.get('date');
    var initialDate = global.__SONAR_NEW_ARTICLE_DEFAULT_DATE;
    if (currentDate && currentDate !== initialDate) return;
    return data.set('date', new Date().toISOString());
  }

  function isLocalHost() {
    return /localhost|127\.0\.0\.1/.test(String(global.location.hostname || ''));
  }

  function waitForGithubToken(maxMs) {
    var token = githubToken();
    if (token || maxMs <= 0) return Promise.resolve(token || '');
    return new Promise(function (resolve) {
      var start = Date.now();
      var iv = setInterval(function () {
        var found = githubToken();
        if (found || Date.now() - start >= maxMs) {
          clearInterval(iv);
          resolve(found || '');
        }
      }, 100);
    });
  }

  function storedGithubLogin() {
    return readGithubSession().login || '';
  }

  function fetchGithubLogin(token) {
    var stored = storedGithubLogin();
    if (stored) return Promise.resolve(stored);
    if (!token) return Promise.resolve('');
    return fetch('https://api.github.com/user', {
      headers: {
        Authorization: 'Bearer ' + token,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'le-sonar-admin'
      }
    }).then(function (res) {
      if (!res.ok) return '';
      return res.json().then(function (user) {
        var login = String(user && user.login || '').toLowerCase();
        if (login) global.__SONAR_GH_LOGIN = login;
        return login;
      });
    }).catch(function () { return ''; });
  }

  function fetchAccountList() {
    return fetch('/api/cms-accounts', { cache: 'no-store' })
      .then(function (res) { return res.ok ? res.json() : { accounts: [] }; })
      .then(function (data) { return Array.isArray(data.accounts) ? data.accounts : []; })
      .catch(function () { return []; });
  }

  function matchAccount(login, accounts) {
    var needle = String(login || '').toLowerCase();
    if (!needle) return null;
    for (var i = 0; i < accounts.length; i++) {
      if (accounts[i] && String(accounts[i].login || '').toLowerCase() === needle) return accounts[i];
    }
    if (needle === 'paul-delachaux') return { login: needle, role: 'superadmin', label: 'Paul Delachaux' };
    return null;
  }

  function applyMe(me) {
    global.__SONAR_CMS_LOGIN = me.login || '';
    global.__SONAR_CMS_ROLE = me.role || '';
    global.__SONAR_CMS_SUPERADMIN = me.role === 'superadmin';
    if (me.login && me.login !== 'local-dev') global.__SONAR_GH_LOGIN = me.login;
    global.__SONAR_GH_NAME = me.githubName || me.login || '';
    if (me.avatarUrl) global.__SONAR_GH_AVATAR_URL = me.avatarUrl;
    document.body.classList.toggle('sonar-role-superadmin', me.role === 'superadmin');
    document.body.classList.toggle('sonar-role-admin', me.role === 'admin');
    if (global.SonarAuthorProfiles && global.SonarAuthorProfiles.updateIdentity) {
      global.SonarAuthorProfiles.updateIdentity();
    }
    document.dispatchEvent(new CustomEvent('sonar-cms-role-ready', { detail: { role: me.role || '' } }));
  }

  function loadMe() {
    var token = githubToken();
    return Promise.all([
      token
        ? fetch('/api/admin/me', { headers: authHeaders(), cache: 'no-store' })
            .then(function (res) {
              return res.json().catch(function () { return {}; }).then(function (data) {
                if (res.ok && data.role) {
                  return {
                    login: data.login || '',
                    role: data.role,
                    githubName: data.githubName || '',
                    avatarUrl: data.avatarUrl || '',
                    forbidden: false
                  };
                }
                return {
                  login: data.login || '',
                  role: '',
                  forbidden: res.status === 403,
                  message: data.message || ''
                };
              });
            })
            .catch(function () { return null; })
        : Promise.resolve(null),
      fetchAccountList(),
      fetchGithubLogin(token)
    ]).then(function (parts) {
      var apiMe = parts[0];
      var accounts = parts[1] || [];
      var ghLogin = parts[2] || storedGithubLogin();
      if (apiMe && apiMe.role) return apiMe;
      var match = matchAccount(ghLogin, accounts);
      if (match) return { login: match.login, role: match.role || 'admin', forbidden: false };
      if (apiMe && apiMe.forbidden) return apiMe;
      if (!token && !ghLogin) {
        return {
          login: isLocalHost() ? 'local-dev' : '',
          role: isLocalHost() ? 'superadmin' : '',
          anonymous: !isLocalHost()
        };
      }
      if (ghLogin) {
        return { login: ghLogin, role: '', forbidden: true, message: 'Compte GitHub non autorisé.' };
      }
      return { login: '', role: '', anonymous: true };
    });
  }

  function applyRoleToConfig(config, role) {
    if (role === 'superadmin') return config;
    config.collections = (config.collections || []).filter(function (col) {
      return col && col.name !== 'settings' && col.name !== 'domains';
    });
    (config.collections || []).forEach(function (col) {
      if (!col) return;
      col.delete = false;
      col.publish = false;
    });
    return config;
  }

  function showForbidden(message) {
    document.body.innerHTML =
      '<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;background:#01002b;color:#fff;font-family:Helvetica,Arial,sans-serif;padding:24px;text-align:center">' +
      '<div><h1 style="color:#ff7900;margin:0 0 12px">Accès refusé</h1>' +
      '<p style="max-width:440px;line-height:1.5">' + (message || 'Ce compte GitHub n’est pas autorisé à ouvrir l’admin.') + '</p>' +
      '<p style="opacity:.7;font-size:13px;margin-top:16px">Demandez à un superadmin de vous ajouter, puis reconnectez-vous.</p></div></div>';
  }

  function watchLoginThenReload() {
    if (global.__SONAR_CMS_ROLE === 'superadmin' || global.__SONAR_CMS_ROLE === 'admin') return;
    var n = 0;
    var iv = setInterval(function () {
      n += 1;
      var token = githubToken();
      if (!token && n < 240) return;
      if (!token) {
        clearInterval(iv);
        return;
      }
      clearInterval(iv);
      loadMe().then(function (me) {
        if (!me || me.forbidden || !me.role) {
          if (me && me.forbidden) showForbidden(me.message);
          return;
        }
        applyMe(me);
        if (me.role === 'superadmin' && !global.sessionStorage.getItem('sonar-cms-reloaded')) {
          global.sessionStorage.setItem('sonar-cms-reloaded', '1');
          global.location.reload();
        }
      });
    }, 400);
  }

  function boot() {
    if (global.__SONAR_CMS_READY) return global.__SONAR_CMS_READY;
    if (!global.CMS || typeof global.CMS.init !== 'function') {
      return new Promise(function (resolve) {
        setTimeout(function () { resolve(boot()); }, 80);
      });
    }
    if (typeof jsyaml === 'undefined' || typeof jsyaml.load !== 'function') {
      console.error('[sonar cms] js-yaml manquant');
      global.CMS.init();
      global.__SONAR_CMS_BOOTED = true;
      global.__SONAR_DOMAINS = global.__SONAR_DOMAINS || [];
      global.__SONAR_MAIN_DOMAINS = global.__SONAR_MAIN_DOMAINS || [];
      global.__SONAR_SUBDOMAINS = global.__SONAR_SUBDOMAINS || [];
      global.__SONAR_CMS_READY = Promise.resolve();
      return global.__SONAR_CMS_READY;
    }

    if (typeof global.CMS.registerEventListener === 'function') {
      global.CMS.registerEventListener({ name: 'preSave', handler: setDateForNewArticle });
    }

    global.__SONAR_CMS_READY = waitForGithubToken(isLocalHost() ? 0 : 8000).then(function () {
      return Promise.all([
        fetch('/admin/config.yml', { cache: 'no-store' }).then(function (res) { return res.text(); }),
        loadDomains(),
        loadMe(),
        fetch('/api/author-names', { cache: 'no-store' }).then(function (res) {
          if (!res.ok) throw new Error('Chargement des auteurs impossible.');
          return res.json();
        })
      ]);
    }).then(function (parts) {
      var config = jsyaml.load(parts[0]);
      var file = parts[1] || { domains: [], subdomains: [] };
      var me = parts[2] || {};
      var authorNames = parts[3] && Array.isArray(parts[3].authors) ? parts[3].authors : [];
      global.__SONAR_AUTHOR_AVATARS = parts[3] && parts[3].avatars && typeof parts[3].avatars === 'object'
        ? parts[3].avatars
        : {};
      if (me.forbidden) {
        showForbidden(me.message);
        global.__SONAR_CMS_BOOTED = true;
        return;
      }
      return loadCurrentAuthorName(me).then(function (authorName) {
        applyMe(me);
        global.__SONAR_MAIN_DOMAINS = file.domains || [];
        global.__SONAR_SUBDOMAINS = file.subdomains || [];
        global.__SONAR_DOMAINS = flattenDomains(file);
        config.load_config_file = false;
        patchConfig(config, global.__SONAR_DOMAINS);
        patchCategorySelect(config, global.__SONAR_DOMAINS);
        patchAuthorSelects(config, authorNames);
        patchNewArticleDefaults(config, authorName);
        applyRoleToConfig(config, me.role === 'superadmin' ? 'superadmin' : 'admin');
        global.CMS.init({ config: config });
        global.__SONAR_CMS_BOOTED = true;
        if (me.anonymous || !me.role) watchLoginThenReload();
      });
    }).catch(function (err) {
      console.error('[sonar cms] init dynamique impossible, repli config.yml', err);
      global.CMS.init();
      global.__SONAR_CMS_BOOTED = true;
    });

    return global.__SONAR_CMS_READY;
  }

  global.SonarCmsBoot = boot;
  global.SonarDomainCollectionName = domainCollectionName;
})(window);
