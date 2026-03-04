/* global-scope IIFE keeps all state private */
(function () {
  'use strict';

  /* ── Constants ─────────────────────────────────────────────────── */
  var CONFIG_KEY   = 'ccLookupConfig';
  var MAX_RESULTS  = 50;
  var DEBOUNCE_MS  = 250;

  /* ── Element references ─────────────────────────────────────────── */
  var settingsBtn    = document.getElementById('settingsBtn');
  var refreshBtn     = document.getElementById('refreshBtn');
  var settingsPanel  = document.getElementById('settingsPanel');
  var settingsForm   = document.getElementById('settingsForm');
  var cancelSettings = document.getElementById('cancelSettings');
  var clearSettings  = document.getElementById('clearSettings');
  var storageType    = document.getElementById('storageType');
  var tableOptions   = document.getElementById('tableOptions');
  var blobOptions    = document.getElementById('blobOptions');
  var welcomeMsg     = document.getElementById('welcomeMsg');
  var searchSection  = document.getElementById('searchSection');
  var searchInput    = document.getElementById('searchInput');
  var clearSearch    = document.getElementById('clearSearch');
  var statusMsg      = document.getElementById('statusMsg');
  var resultsContainer = document.getElementById('resultsContainer');
  var resultsSummary   = document.getElementById('resultsSummary');
  var resultsTable     = document.getElementById('resultsTable');
  var copyNotification = document.getElementById('copyNotification');

  /* ── Application state ──────────────────────────────────────────── */
  var cachedData  = null;   // array of raw data objects
  var config      = null;   // current configuration
  var searchTimer = null;   // debounce handle
  var copyTimer   = null;   // toast dismiss handle

  /* ── Config management ──────────────────────────────────────────── */
  function loadConfig() {
    try {
      var raw = localStorage.getItem(CONFIG_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function saveConfig(cfg) {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
  }

  function clearStoredConfig() {
    localStorage.removeItem(CONFIG_KEY);
    cachedData = null;
    config = null;
  }

  /* Read form fields into a config object */
  function readFormConfig() {
    var type = storageType.value;
    return {
      storageType:         type,
      storageAccount:      document.getElementById('storageAccount').value.trim(),
      sasToken:            document.getElementById('sasToken').value.trim(),
      tableName:           document.getElementById('tableName').value.trim(),
      tableCodeColumn:     document.getElementById('tableCodeColumn').value.trim() || 'RowKey',
      tableNameColumn:     document.getElementById('tableNameColumn').value.trim(),
      tableSearchColumns:  splitCsv(document.getElementById('tableSearchColumns').value) || ['Name'],
      blobContainer:       document.getElementById('blobContainer').value.trim(),
      blobName:            document.getElementById('blobName').value.trim(),
      blobFormat:          document.getElementById('blobFormat').value,
      blobCodeField:       document.getElementById('blobCodeField').value.trim() || 'code',
      blobNameField:       document.getElementById('blobNameField').value.trim() || 'name',
      blobSearchFields:    splitCsv(document.getElementById('blobSearchFields').value) || ['name'],
    };
  }

  /* Populate form fields from a config object */
  function populateForm(cfg) {
    if (!cfg) return;
    storageType.value = cfg.storageType || 'table';
    document.getElementById('storageAccount').value  = cfg.storageAccount  || '';
    document.getElementById('sasToken').value        = cfg.sasToken        || '';
    document.getElementById('tableName').value       = cfg.tableName       || '';
    document.getElementById('tableCodeColumn').value = cfg.tableCodeColumn || 'RowKey';
    document.getElementById('tableNameColumn').value = cfg.tableNameColumn || '';
    document.getElementById('tableSearchColumns').value = (cfg.tableSearchColumns || []).join(', ');
    document.getElementById('blobContainer').value   = cfg.blobContainer   || '';
    document.getElementById('blobName').value        = cfg.blobName        || '';
    document.getElementById('blobFormat').value      = cfg.blobFormat      || 'json';
    document.getElementById('blobCodeField').value   = cfg.blobCodeField   || 'code';
    document.getElementById('blobNameField').value   = cfg.blobNameField   || 'name';
    document.getElementById('blobSearchFields').value = (cfg.blobSearchFields || []).join(', ');
    updateStorageTypeUI();
  }

  function updateStorageTypeUI() {
    var isTable = storageType.value === 'table';
    tableOptions.hidden = !isTable;
    blobOptions.hidden  =  isTable;
  }

  /* ── Settings panel ─────────────────────────────────────────────── */
  function openSettings() {
    populateForm(config);
    settingsPanel.hidden = false;
    settingsBtn.setAttribute('aria-expanded', 'true');
    document.getElementById('storageAccount').focus();
  }

  function closeSettings() {
    settingsPanel.hidden = true;
    settingsBtn.setAttribute('aria-expanded', 'false');
  }

  /* ── UI state helpers ───────────────────────────────────────────── */
  function showWelcome() {
    welcomeMsg.hidden    = false;
    searchSection.hidden = true;
    resultsContainer.hidden = true;
    refreshBtn.hidden    = true;
    hideStatus();
  }

  function showReady() {
    welcomeMsg.hidden    = true;
    searchSection.hidden = false;
    refreshBtn.hidden    = false;
    searchInput.focus();
  }

  function showStatus(text, type) {
    statusMsg.className = 'status-message ' + type;
    statusMsg.innerHTML = '';
    if (type === 'loading') {
      var spinner = document.createElement('span');
      spinner.className = 'spinner';
      spinner.setAttribute('aria-hidden', 'true');
      statusMsg.appendChild(spinner);
      var label = document.createElement('span');
      label.textContent = text;
      statusMsg.appendChild(label);
    } else {
      statusMsg.textContent = text;
    }
    statusMsg.hidden = false;
  }

  function hideStatus() {
    statusMsg.hidden = true;
  }

  /* ── Azure storage fetch helpers ────────────────────────────────── */

  /**
   * Normalise a SAS token: strip a leading '?' if present so we can
   * append it ourselves to the URL query string.
   */
  function normaliseSas(sas) {
    return sas && sas.charAt(0) === '?' ? sas.slice(1) : sas;
  }

  /**
   * Fetch all rows from an Azure Table Storage table, following
   * continuation tokens to retrieve more than 1 000 rows.
   */
  function fetchTableData(cfg) {
    var account = cfg.storageAccount;
    var table   = encodeURIComponent(cfg.tableName);
    var sas     = normaliseSas(cfg.sasToken);
    var base    = 'https://' + account + '.table.core.windows.net/' + table + '()?' + sas;
    var rows    = [];

    function fetchPage(url) {
      return fetch(url, { headers: { Accept: 'application/json;odata=nometadata' } })
        .then(function (resp) {
          if (!resp.ok) {
            return resp.text().then(function (body) {
              throw new Error('Storage error (' + resp.status + '): ' + body.slice(0, 200));
            });
          }
          // Capture pagination headers before consuming the body
          var nextPartition = resp.headers.get('x-ms-continuation-NextPartitionKey');
          var nextRow       = resp.headers.get('x-ms-continuation-NextRowKey');
          return resp.json().then(function (json) {
            rows = rows.concat(json.value || []);
            if (nextPartition) {
              var nextUrl = base
                + '&NextPartitionKey=' + encodeURIComponent(nextPartition);
              if (nextRow) {
                nextUrl += '&NextRowKey=' + encodeURIComponent(nextRow);
              }
              return fetchPage(nextUrl);
            }
            return rows;
          });
        });
    }

    return fetchPage(base);
  }

  /**
   * Fetch a JSON or CSV file from Azure Blob Storage.
   */
  function fetchBlobData(cfg) {
    var account   = cfg.storageAccount;
    var container = encodeURIComponent(cfg.blobContainer);
    var blob      = encodeURIComponent(cfg.blobName);
    var sas       = normaliseSas(cfg.sasToken);
    var url       = 'https://' + account + '.blob.core.windows.net/' + container + '/' + blob + '?' + sas;

    return fetch(url)
      .then(function (resp) {
        if (!resp.ok) {
          return resp.text().then(function (body) {
            throw new Error('Storage error (' + resp.status + '): ' + body.slice(0, 200));
          });
        }
        if (cfg.blobFormat === 'csv') {
          return resp.text().then(function (text) { return parseCSV(text); });
        }
        return resp.json().then(function (json) {
          return Array.isArray(json) ? json : (json.value || []);
        });
      });
  }

  /* ── CSV parser ─────────────────────────────────────────────────── */

  /** Parse a single CSV line, handling quoted fields and escaped quotes (RFC 4180). */
  function parseCsvLine(line) {
    var result    = [];
    var current   = '';
    var inQuotes  = false;
    var wasQuoted = false;
    for (var i = 0; i < line.length; i++) {
      var ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes  = !inQuotes;
          wasQuoted = true;
        }
      } else if (ch === ',' && !inQuotes) {
        /* Trim only unquoted fields; quoted fields preserve exact whitespace */
        result.push(wasQuoted ? current : current.trim());
        current   = '';
        wasQuoted = false;
      } else {
        current += ch;
      }
    }
    result.push(wasQuoted ? current : current.trim());
    return result;
  }

  function parseCSV(text) {
    var lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim().split('\n');
    if (lines.length < 2) return [];
    var headers = parseCsvLine(lines[0]);
    return lines.slice(1)
      .filter(function (line) { return line.trim(); })
      .map(function (line) {
        var values = parseCsvLine(line);
        var obj = {};
        headers.forEach(function (h, i) {
          obj[h] = values[i] !== undefined ? values[i] : '';
        });
        return obj;
      });
  }

  /* ── Data loading orchestration ─────────────────────────────────── */
  function loadData() {
    if (!config) return;
    cachedData = null;
    resultsContainer.hidden = true;
    showStatus('Loading data from Azure storage\u2026', 'loading');

    var fetchPromise = config.storageType === 'table'
      ? fetchTableData(config)
      : fetchBlobData(config);

    fetchPromise
      .then(function (data) {
        cachedData = data;
        hideStatus();
        showReady();
        if (searchInput.value.trim()) {
          performSearch(searchInput.value);
        } else {
          showInitialResults();
        }
      })
      .catch(function (err) {
        showStatus('Failed to load data: ' + err.message, 'error');
        refreshBtn.hidden = false;
        searchSection.hidden = true;
      });
  }

  /* ── Data access helpers ────────────────────────────────────────── */
  function getItemCode(item) {
    var col = config.storageType === 'table' ? config.tableCodeColumn : config.blobCodeField;
    return item[col] !== undefined ? String(item[col]) : '';
  }

  function getItemName(item) {
    var col = config.storageType === 'table' ? config.tableNameColumn : config.blobNameField;
    if (col && item[col] !== undefined) return String(item[col]);
    /* fall back to code column */
    return getItemCode(item);
  }

  function getSearchValues(item) {
    var fields = config.storageType === 'table'
      ? config.tableSearchColumns
      : config.blobSearchFields;
    return fields
      .map(function (f) { return item[f] !== undefined ? String(item[f]) : ''; })
      .filter(Boolean);
  }

  /* ── Search / filter ────────────────────────────────────────────── */
  function filterData(query) {
    if (!cachedData) return [];
    if (!query.trim()) return cachedData.slice(0, MAX_RESULTS);
    var q = query.toLowerCase().trim();
    return cachedData
      .filter(function (item) {
        return getSearchValues(item).some(function (val) {
          return val.toLowerCase().indexOf(q) !== -1;
        });
      })
      .slice(0, MAX_RESULTS);
  }

  /* ── Rendering ──────────────────────────────────────────────────── */

  /** Escape a string for safe insertion into HTML text or attribute values. */
  function escHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  /** Wrap occurrences of `query` in `<mark>` elements (case-insensitive). */
  function highlight(text, query) {
    if (!query.trim()) return escHtml(text);
    var escaped = escHtml(text);
    var safeQ   = escHtml(query.trim()).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return escaped.replace(new RegExp('(' + safeQ + ')', 'gi'), '<mark>$1</mark>');
  }

  function showInitialResults() {
    if (!cachedData || cachedData.length === 0) {
      showStatus('No records found in storage.', 'info');
      resultsContainer.hidden = true;
      return;
    }
    var count = cachedData.length;
    resultsSummary.textContent =
      count + ' record' + (count !== 1 ? 's' : '') + ' loaded \u2014 type to search.';
    renderResults(cachedData.slice(0, MAX_RESULTS), '');
    resultsContainer.hidden = false;
  }

  function performSearch(query) {
    var results = filterData(query);
    var total   = cachedData ? cachedData.length : 0;

    if (query.trim() && results.length === 0) {
      resultsSummary.textContent = 'No results for \u201c' + query + '\u201d.';
      resultsTable.innerHTML = '';
    } else if (query.trim()) {
      resultsSummary.textContent =
        results.length + ' result' + (results.length !== 1 ? 's' : '') + ' of ' + total + '.';
      renderResults(results, query);
    } else {
      resultsSummary.textContent =
        total + ' record' + (total !== 1 ? 's' : '') + ' loaded \u2014 type to search.';
      renderResults(cachedData.slice(0, MAX_RESULTS), '');
    }
    resultsContainer.hidden = false;
  }

  function renderResults(items, query) {
    var frag = document.createDocumentFragment();
    items.forEach(function (item) {
      var code = getItemCode(item);
      var name = getItemName(item);

      var row = document.createElement('div');
      row.className = 'result-item';

      var nameDiv = document.createElement('div');

      var nameEl = document.createElement('div');
      nameEl.className = 'result-name';
      nameEl.innerHTML = highlight(name, query);
      nameDiv.appendChild(nameEl);

      /* Show code beneath the name only when they differ */
      if (code && code !== name) {
        var metaEl = document.createElement('div');
        metaEl.className = 'result-meta';
        metaEl.textContent = 'Code: ' + code;
        nameDiv.appendChild(metaEl);
      }

      var codeWrap = document.createElement('div');
      codeWrap.className = 'result-code-wrap';

      var codeSpan = document.createElement('span');
      codeSpan.className = 'result-code';
      codeSpan.textContent = code;
      codeWrap.appendChild(codeSpan);

      var copyBtn = document.createElement('button');
      copyBtn.className = 'copy-btn';
      copyBtn.textContent = 'Copy';
      copyBtn.title = 'Copy ' + code + ' to clipboard';
      copyBtn.dataset.code = code;
      codeWrap.appendChild(copyBtn);

      row.appendChild(nameDiv);
      row.appendChild(codeWrap);
      frag.appendChild(row);
    });

    resultsTable.innerHTML = '';
    resultsTable.appendChild(frag);
  }

  /* ── Clipboard ──────────────────────────────────────────────────── */
  function copyToClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(showCopyToast);
    } else {
      /* Fallback for older browsers / non-HTTPS contexts */
      var el = document.createElement('textarea');
      el.value = text;
      el.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
      document.body.appendChild(el);
      el.select();
      try {
        document.execCommand('copy');
        showCopyToast();
      } finally {
        document.body.removeChild(el);
      }
    }
  }

  function showCopyToast() {
    copyNotification.hidden = false;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(function () {
      copyNotification.hidden = true;
    }, 2000);
  }

  /* ── Utility ────────────────────────────────────────────────────── */
  function splitCsv(str) {
    return (str || '')
      .split(',')
      .map(function (s) { return s.trim(); })
      .filter(Boolean);
  }

  /* ── Validation ─────────────────────────────────────────────────── */
  function validateConfig(cfg) {
    if (!cfg.storageAccount) return 'Please enter a Storage Account Name.';
    if (!cfg.sasToken)       return 'Please enter a SAS Token.';
    if (cfg.storageType === 'table' && !cfg.tableName)
      return 'Please enter a Table Name.';
    if (cfg.storageType === 'blob' && (!cfg.blobContainer || !cfg.blobName))
      return 'Please enter a Container Name and File Name.';
    return null;
  }

  /* ── Event listeners ────────────────────────────────────────────── */

  settingsBtn.addEventListener('click', function () {
    if (settingsPanel.hidden) {
      openSettings();
    } else {
      closeSettings();
    }
  });

  cancelSettings.addEventListener('click', closeSettings);

  clearSettings.addEventListener('click', function () {
    if (window.confirm('Clear all settings? You will need to reconfigure the storage connection.')) {
      clearStoredConfig();
      closeSettings();
      showWelcome();
    }
  });

  storageType.addEventListener('change', updateStorageTypeUI);

  settingsForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var cfg = readFormConfig();
    var err = validateConfig(cfg);
    if (err) { alert(err); return; }
    config = cfg;
    saveConfig(cfg);
    closeSettings();
    cachedData = null;
    loadData();
  });

  searchInput.addEventListener('input', function () {
    var val = searchInput.value;
    clearSearch.hidden = !val;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () {
      if (cachedData) performSearch(val);
    }, DEBOUNCE_MS);
  });

  clearSearch.addEventListener('click', function () {
    searchInput.value = '';
    clearSearch.hidden = true;
    searchInput.focus();
    if (cachedData) showInitialResults();
  });

  refreshBtn.addEventListener('click', function () {
    cachedData = null;
    loadData();
  });

  /* Delegate copy-button clicks inside the results table */
  resultsTable.addEventListener('click', function (e) {
    var btn = e.target.closest('.copy-btn');
    if (btn) copyToClipboard(btn.dataset.code || '');
  });

  /* ── Bootstrap ──────────────────────────────────────────────────── */
  function init() {
    config = loadConfig();
    if (config) {
      loadData();
    } else {
      showWelcome();
      openSettings();
    }
  }

  init();
}());
