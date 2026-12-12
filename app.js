(function () {
  'use strict';

  var CHAINS = {
    btc: { name: 'Bitcoin', code: 'BTC', color: 'var(--btc)',
      test: function (a) { return /^(bc1[a-z0-9]{25,87}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/.test(a); },
      explorer: function (a) { return 'https://mempool.space/address/' + encodeURIComponent(a); } },
    eth: { name: 'Ethereum', code: 'ETH', color: 'var(--eth)',
      test: function (a) { return /^0x[a-fA-F0-9]{40}$/.test(a); },
      explorer: function (a) { return 'https://etherscan.io/address/' + encodeURIComponent(a); } },
    sol: { name: 'Solana', code: 'SOL', color: 'var(--sol)',
      test: function (a) { return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a); },
      explorer: function (a) { return 'https://solscan.io/account/' + encodeURIComponent(a); } },
    other: { name: 'Other', code: 'OTH', color: 'var(--oth)',
      test: function (a) { return /^\S{10,64}$/.test(a); }, explorer: null }
  };
  var CHAIN_KEYS = ['btc', 'eth', 'sol', 'other'];

  function svg(inner, size) {
    var s = size || 15;
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + inner + '</svg>';
  }
  var ICON = {
    folder: svg('<path d="M1.5 4A1.5 1.5 0 0 1 3 2.5h2.8l1.4 1.5H13A1.5 1.5 0 0 1 14.5 5.5v6A1.5 1.5 0 0 1 13 13H3a1.5 1.5 0 0 1-1.5-1.5z"/>', 16),
    stack: svg('<path d="M8 2 1.5 5.5 8 9l6.5-3.5z"/><path d="M1.5 8.5 8 12l6.5-3.5"/>', 16),
    copy: svg('<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 3.5V3A1.5 1.5 0 0 0 9 1.5H3.5A1.5 1.5 0 0 0 2 3v5.5A1.5 1.5 0 0 0 3.5 10H4"/>'),
    link: svg('<path d="M9 3h4v4M13 3 7.5 8.5M11 9.5V12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h2.5"/>'),
    edit: svg('<path d="M2.5 13.5 3 10.5 10.5 3a1.4 1.4 0 0 1 2 2L5 12.5z"/><path d="M9.5 4l2 2"/>'),
    trash: svg('<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.5 8.5h6l.5-8.5"/>')
  };

  var $ = function (s) { return document.querySelector(s); };

  function h(tag, props) {
    var el = document.createElement(tag);
    if (props) {
      Object.keys(props).forEach(function (k) {
        var v = props[k];
        if (v == null || v === false) return;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'icon') el.innerHTML = v; // static icon markup only
        else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v === true ? '' : v);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var kids = [].concat(arguments[i]);
      for (var j = 0; j < kids.length; j++) {
        var kid = kids[j];
        if (kid == null || kid === false) continue;
        el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
      }
    }
    return el;
  }

  var state = {
    owners: [], wallets: [],
    view: 'all', q: '', chain: 'all',
    confirmed: { owners: false, wallets: false },
    slow: false, error: '',
    hasDb: false,
    expanded: {}, confirmDel: null, confirmFolder: null,
    editing: null, chainTouched: false
  };
  var db = null;

  /* ---------- helpers ---------- */
  function ownerById(id) {
    for (var i = 0; i < state.owners.length; i++) if (state.owners[i].id === id) return state.owners[i];
    return null;
  }
  function ownerName(id) { var o = ownerById(id); return o ? o.name : 'Unknown'; }

  function detectChain(a) {
    if (CHAINS.eth.test(a)) return 'eth';
    if (CHAINS.btc.test(a)) return 'btc';
    if (CHAINS.sol.test(a)) return 'sol';
    return null;
  }
  function shortAddr(a) {
    return a.length > 20 ? a.slice(0, 8) + '…' + a.slice(-6) : a;
  }
  function timeAgo(ts) {
    if (!ts) return '';
    var s = Math.max(0, (Date.now() - ts) / 1000);
    if (s < 60) return 'just now';
    var m = Math.floor(s / 60); if (m < 60) return m + ' min ago';
    var hr = Math.floor(m / 60); if (hr < 24) return hr + (hr === 1 ? ' hour ago' : ' hours ago');
    var d = Math.floor(hr / 24); if (d < 30) return d + (d === 1 ? ' day ago' : ' days ago');
    return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }
  function slug(s) {
    return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
  }
  function rand(n) { return Math.random().toString(36).slice(2, 2 + n); }

  function looksSecret(s) {
    var t = (s || '').trim();
    if (!t) return false;
    if (/^(0x)?[0-9a-fA-F]{64}$/.test(t)) return true;
    if (/^[5KL][1-9A-HJ-NP-Za-km-z]{50,51}$/.test(t)) return true;
    if (/^[xyz]prv/i.test(t)) return true;
    var words = t.split(/\s+/);
    return words.length >= 12 && words.every(function (w) { return /^[a-z]{3,8}$/.test(w); });
  }

  function dbError(e) {
    var c = e && e.code;
    if (c === 'quota_exceeded') return 'This browser is full for this site. Delete something before adding more.';
    return 'Could not save that. The browser may be blocking storage for this page.';
  }

  var toastTimer;
  function toast(msg) {
    $('#toast-text').textContent = msg;
    var t = $('#toast'); t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 1800);
  }

  function copyText(text) {
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', '');
      ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.remove();
      toast(ok ? 'Address copied' : 'Could not copy. Tap the address to see it in full.');
    }
    try {
      navigator.clipboard.writeText(text).then(function () { toast('Address copied'); }, fallback);
    } catch (e) { fallback(); }
  }

  /* ---------- derived data ---------- */
  function baseList() {
    return state.wallets.filter(function (w) { return state.view === 'all' || w.ownerId === state.view; });
  }
  function visibleList() {
    var q = state.q.trim().toLowerCase();
    return baseList().filter(function (w) {
      if (state.chain !== 'all' && w.chain !== state.chain) return false;
      if (!q) return true;
      return [w.label, w.address, w.note, ownerName(w.ownerId)].some(function (s) {
        return (s || '').toLowerCase().indexOf(q) !== -1;
      });
    }).sort(function (a, b) { return (a.label || '').localeCompare(b.label || ''); });
  }

  /* ---------- render ---------- */
  function renderFolders() {
    var box = $('#folders');
    var counts = {};
    state.wallets.forEach(function (w) { counts[w.ownerId] = (counts[w.ownerId] || 0) + 1; });
    var items = [];
    items.push(h('a', { class: 'folder', href: '#all', 'aria-current': state.view === 'all' ? 'page' : null },
      h('span', { icon: ICON.stack }), h('span', { class: 'fname', text: 'Everyone' }),
      h('span', { class: 'count', text: String(state.wallets.length) })));
    state.owners.slice().sort(function (a, b) { return a.name.localeCompare(b.name); }).forEach(function (o) {
      items.push(h('a', { class: 'folder', href: '#o-' + o.id, 'aria-current': state.view === o.id ? 'page' : null },
        h('span', { icon: ICON.folder }), h('span', { class: 'fname', text: o.name }),
        h('span', { class: 'count', text: String(counts[o.id] || 0) })));
    });
    box.replaceChildren.apply(box, items);
  }

  function renderPath() {
    var p = $('#path');
    var cur = state.view === 'all' ? 'everyone' : ownerName(state.view);
    p.replaceChildren(h('span', { class: 'dim', text: 'wallet-book / ' }), cur);

    var fa = $('#folder-actions');
    fa.replaceChildren();
    if (state.view !== 'all' && ownerById(state.view)) {
      var n = baseList().length;
      if (n === 0) {
        if (state.confirmFolder === state.view) {
          fa.append(
            h('span', { class: 'confirm' },
              'Delete this empty folder?',
              h('button', { class: 'btn danger', type: 'button', onclick: deleteFolder, text: 'Delete' }),
              h('button', { class: 'btn', type: 'button', onclick: function () { state.confirmFolder = null; renderPath(); }, text: 'Keep' })));
        } else {
          fa.append(h('button', { class: 'btn', type: 'button', onclick: function () { state.confirmFolder = state.view; renderPath(); }, text: 'Delete folder' }));
        }
      }
    }
  }

  function renderSummary(list, base) {
    $('#count').textContent = list.length === base.length
      ? list.length + (list.length === 1 ? ' wallet' : ' wallets')
      : list.length + ' of ' + base.length + ' wallets';
    var mix = $('#mix');
    var tally = {};
    base.forEach(function (w) { tally[w.chain] = (tally[w.chain] || 0) + 1; });
    var segs = [], legend = [];
    CHAIN_KEYS.forEach(function (k) {
      if (!tally[k]) return;
      segs.push(h('span', { style: 'flex:' + tally[k] + ';background:' + CHAINS[k].color, title: CHAINS[k].name + ': ' + tally[k] }));
      legend.push(h('span', null, h('i', { style: 'background:' + CHAINS[k].color }), CHAINS[k].name + ' ' + tally[k]));
    });
    mix.replaceChildren();
    if (segs.length) {
      mix.append(h('div', { class: 'bar', role: 'img', 'aria-label': 'Wallets by chain' }, segs), h('div', { class: 'legend' }, legend));
    }
  }

  function walletRow(w) {
    var info = CHAINS[w.chain] || CHAINS.other;
    var isExp = !!state.expanded[w.id];
    var url = info.explorer && info.test(w.address) ? info.explorer(w.address) : null;

    var acts;
    if (state.confirmDel === w.id) {
      acts = h('div', { class: 'confirm' },
        h('span', { text: 'Delete?' }),
        h('button', { class: 'btn danger', type: 'button', text: 'Delete', onclick: function () { deleteWallet(w.id); } }),
        h('button', { class: 'btn', type: 'button', text: 'Keep', onclick: function () { state.confirmDel = null; render(); } }));
    } else {
      acts = h('div', { class: 'acts' },
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Copy address of ' + w.label, title: 'Copy address', icon: ICON.copy, onclick: function () { copyText(w.address); } }),
        url ? h('a', { class: 'icon-btn', href: url, target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'View ' + w.label + ' on a block explorer', title: 'Open in block explorer', icon: ICON.link }) : null,
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Edit ' + w.label, title: 'Edit', icon: ICON.edit, onclick: function () { openForm(w); } }),
        h('button', { class: 'icon-btn del', type: 'button', 'aria-label': 'Delete ' + w.label, title: 'Delete', icon: ICON.trash, onclick: function () { state.confirmDel = w.id; render(); } }));
    }

    var when = w.updatedAt || w.createdAt;
    return h('div', { class: 'row' },
      h('div', { class: 'c-name' },
        h('span', { class: 'chip', style: '--c:' + info.color, title: info.name, text: info.code }),
        h('span', { class: 'wname', title: w.label },
          state.view === 'all' ? h('span', { class: 'wdir', text: ownerName(w.ownerId) + ' / ' }) : null,
          w.label)),
      h('button', { class: 'addr', type: 'button', title: isExp ? 'Show less' : 'Show full address',
        'aria-expanded': isExp ? 'true' : 'false',
        onclick: function () { state.expanded[w.id] = !state.expanded[w.id]; render(); },
        text: isExp ? w.address : shortAddr(w.address) }),
      h('div', { class: 'note', text: w.note || '—' }),
      h('div', { class: 'when', title: when ? new Date(when).toLocaleString() : '', text: timeAgo(when) }),
      acts);
  }

  function emptyBlock(title, body) {
    return h('div', { class: 'empty' }, h('strong', { text: title }), body);
  }

  function renderRows(list, base) {
    var rows = $('#rows');
    var ready = state.confirmed.owners && state.confirmed.wallets;
    rows.replaceChildren();
    if (list.length) {
      list.forEach(function (w) { rows.append(walletRow(w)); });
      return;
    }
    if (!ready && !state.error) { rows.append(emptyBlock('Loading wallets', 'Reading the saved list.')); return; }
    if (state.error) { rows.append(emptyBlock('Could not load the list', 'Reload the page to try again.')); return; }
    if (!state.owners.length) {
      rows.append(emptyBlock('No folders yet', 'Create one folder per person, for example your name and your friend’s, using the box on the left.'));
    } else if (base.length === 0) {
      rows.append(emptyBlock('This folder is empty', 'Use Add wallet to save the first address.'));
    } else {
      rows.append(emptyBlock('No wallets match', 'Try a different search or switch the chain filter to All chains.'));
    }
  }

  function renderStatus() {
    var el = $('#status');
    var msg = '';
    if (!state.hasDb) msg = 'This browser will not let the page save data. Turn off private browsing, or allow site data for this page, then reload.';
    else if (state.error) msg = 'Could not read the saved list. Reload the page to try again.';
    else if (!(state.confirmed.owners && state.confirmed.wallets) && state.slow) msg = 'Still loading the saved list. What you see may be out of date.';
    el.hidden = !msg; el.textContent = msg;
  }

  function syncOwnerOptions() {
    var sel = $('#f-owner');
    var sig = state.owners.map(function (o) { return o.id + ':' + o.name; }).sort().join('|');
    if (sel.dataset.sig === sig) return;
    var prev = sel.value;
    sel.dataset.sig = sig;
    sel.replaceChildren();
    state.owners.slice().sort(function (a, b) { return a.name.localeCompare(b.name); }).forEach(function (o) {
      sel.append(h('option', { value: o.id, text: o.name }));
    });
    if (prev && ownerById(prev)) sel.value = prev;
  }

  function render() {
    if (state.view !== 'all' && state.confirmed.owners && !ownerById(state.view)) {
      state.view = 'all';
      if (location.hash !== '#all') { try { history.replaceState(null, '', '#all'); } catch (e) {} }
    }
    var base = baseList();
    var list = visibleList();
    renderFolders();
    renderPath();
    renderSummary(list, base);
    renderRows(list, base);
    renderStatus();
    syncOwnerOptions();
    var can = state.hasDb;
    $('#add-btn').disabled = !can;
    $('#folder-btn').disabled = !can;
    $('#folder-name').disabled = !can;
  }

  /* ---------- wallet form ---------- */
  function showErr(id, msg) { var e = $(id); e.textContent = msg || ''; e.hidden = !msg; }

  function openForm(w) {
    if (!state.owners.length) {
      showErr('#folder-err', 'Create a folder first, then add wallets to it.');
      $('#folder-name').focus();
      return;
    }
    showErr('#folder-err', '');
    syncOwnerOptions();
    state.editing = w ? w.id : null;
    $('#wform-title').textContent = w ? 'Edit wallet' : 'Add a wallet';
    $('#f-save').textContent = w ? 'Save changes' : 'Save wallet';
    $('#f-owner').value = w ? w.ownerId : (ownerById(state.view) ? state.view : state.owners[0].id);
    $('#f-label').value = w ? w.label : '';
    $('#f-address').value = w ? w.address : '';
    $('#f-note').value = w ? (w.note || '') : '';
    $('#f-chain').value = w ? w.chain : 'eth';
    state.chainTouched = !!w;
    showErr('#f-err', '');
    var p = $('#panel'); p.hidden = false;
    p.scrollIntoView({ block: 'nearest' });
    $('#f-label').focus();
  }
  function closeForm() { $('#panel').hidden = true; state.editing = null; showErr('#f-err', ''); }

  function validateWallet(v) {
    var addr = v.address.trim();
    if (!v.label.trim()) return ['#f-label', 'Give the wallet a name.'];
    if (!addr) return ['#f-address', 'Paste the wallet address.'];
    if (looksSecret(addr) || looksSecret(v.label) || looksSecret(v.note)) {
      return ['#f-address', 'That looks like a private key or recovery phrase. Do not store those here. Paste the public address only.'];
    }
    if (!CHAINS[v.chain].test(addr)) {
      return ['#f-address', 'That does not look like a ' + CHAINS[v.chain].name + ' address. Check it, or pick the matching chain.'];
    }
    var dup = state.wallets.filter(function (w) {
      return w.id !== state.editing && w.ownerId === v.ownerId && w.address.toLowerCase() === addr.toLowerCase();
    })[0];
    if (dup) return ['#f-address', 'This address is already saved in this folder as “' + dup.label + '”.'];
    return null;
  }

  async function saveWallet(e) {
    e.preventDefault();
    if (!db) return;
    var v = {
      ownerId: $('#f-owner').value,
      chain: $('#f-chain').value,
      label: $('#f-label').value.trim(),
      address: $('#f-address').value.trim(),
      note: $('#f-note').value.trim()
    };
    var bad = validateWallet(v);
    if (bad) { showErr('#f-err', bad[1]); $(bad[0]).focus(); return; }
    var btn = $('#f-save'); btn.disabled = true; showErr('#f-err', '');
    var now = Date.now();
    try {
      if (state.editing) {
        await db.doc('wallets/' + state.editing).update({
          ownerId: v.ownerId, chain: v.chain, label: v.label, address: v.address, note: v.note, updatedAt: now
        });
        toast('Changes saved');
      } else {
        var id = 'w' + now.toString(36) + rand(4);
        await db.doc('wallets/' + id).set({
          ownerId: v.ownerId, chain: v.chain, label: v.label, address: v.address, note: v.note, createdAt: now, updatedAt: now
        });
        toast('Wallet added');
        if (state.view !== 'all' && state.view !== v.ownerId) { location.hash = '#o-' + v.ownerId; }
      }
      closeForm();
    } catch (err) {
      showErr('#f-err', dbError(err));
    } finally {
      btn.disabled = false;
    }
  }

  async function deleteWallet(id) {
    try {
      await db.doc('wallets/' + id).delete();
      state.confirmDel = null;
      toast('Wallet deleted');
    } catch (err) {
      state.confirmDel = null;
      render();
      toast(dbError(err));
    }
  }

  /* ---------- folders ---------- */
  async function createFolder(e) {
    e.preventDefault();
    if (!db) return;
    var name = $('#folder-name').value.trim();
    if (!name) { showErr('#folder-err', 'Type a name for the folder.'); return; }
    if (state.owners.some(function (o) { return o.name.toLowerCase() === name.toLowerCase(); })) {
      showErr('#folder-err', 'A folder with that name already exists.'); return;
    }
    var id = (slug(name) || 'folder') + '-' + rand(4);
    var btn = $('#folder-btn'); btn.disabled = true; showErr('#folder-err', '');
    try {
      await db.doc('owners/' + id).set({ name: name, createdAt: Date.now() });
      $('#folder-name').value = '';
      location.hash = '#o-' + id;
    } catch (err) {
      showErr('#folder-err', dbError(err));
    } finally {
      btn.disabled = false;
    }
  }

  async function deleteFolder() {
    var id = state.view;
    if (!ownerById(id) || baseList().length) return;
    try {
      await db.doc('owners/' + id).delete();
      state.confirmFolder = null;
      location.hash = '#all';
      toast('Folder deleted');
    } catch (err) {
      state.confirmFolder = null;
      renderPath();
      toast(dbError(err));
    }
  }

  /* ---------- routing and events ---------- */
  function readHash() {
    var hsh = location.hash.slice(1);
    state.view = hsh.indexOf('o-') === 0 ? hsh.slice(2) : 'all';
    state.confirmDel = null; state.confirmFolder = null;
    render();
  }
  window.addEventListener('hashchange', readHash);

  $('#q').addEventListener('input', function (e) { state.q = e.target.value; render(); });
  $('#chain-filter').addEventListener('change', function (e) { state.chain = e.target.value; render(); });
  $('#add-btn').addEventListener('click', function () { openForm(null); });
  $('#f-cancel').addEventListener('click', closeForm);
  $('#wform').addEventListener('submit', saveWallet);
  $('#folder-form').addEventListener('submit', createFolder);
  $('#f-chain').addEventListener('change', function () { state.chainTouched = true; });
  $('#f-address').addEventListener('input', function (e) {
    if (state.chainTouched) return;
    var c = detectChain(e.target.value.trim());
    if (c) $('#f-chain').value = c;
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !$('#panel').hidden) closeForm();
  });

  /* ---------- storage: browser local storage ----------
     Keeps the same shape the page was written for: db.collection(name).onSnapshot(fn, onErr)
     and db.doc('collection/id').set() / .update() / .delete().                 */
  var STORE_KEY = 'walletbook.v1';
  var COLLECTIONS = { owners: true, wallets: true };

  function readStore() {
    var raw = null;
    try { raw = window.localStorage.getItem(STORE_KEY); } catch (e) { throw { code: 'blocked' }; }
    var data = null;
    if (raw) { try { data = JSON.parse(raw); } catch (e) { data = null; } }
    if (!data || typeof data !== 'object') data = {};
    if (!data.owners || typeof data.owners !== 'object') data.owners = {};
    if (!data.wallets || typeof data.wallets !== 'object') data.wallets = {};
    return data;
  }
  function writeStore(data) {
    try { window.localStorage.setItem(STORE_KEY, JSON.stringify(data)); }
    catch (e) { throw { code: (e && (e.name === 'QuotaExceededError' || e.code === 22)) ? 'quota_exceeded' : 'blocked' }; }
  }

  function localDb() {
    var listeners = { owners: [], wallets: [] };
    var pending = {};

    function snapshot(name) {
      var coll = readStore()[name];
      return {
        docs: Object.keys(coll).map(function (id) {
          return { id: id, data: function () { return Object.assign({}, coll[id]); } };
        }),
        metadata: { fromCache: false }
      };
    }
    function emitNow(name) {
      var snap;
      try { snap = snapshot(name); } catch (e) { return; }
      listeners[name].slice().forEach(function (fn) { fn(snap); });
    }
    function emitLater(name) {
      clearTimeout(pending[name]);
      pending[name] = setTimeout(function () { emitNow(name); }, 0);
    }

    // Another tab changed the list: show the new state here too.
    window.addEventListener('storage', function (e) {
      if (e.key !== STORE_KEY && e.key !== null) return;
      Object.keys(listeners).forEach(emitLater);
    });

    return {
      collection: function (name) {
        return {
          onSnapshot: function (fn, onErr) {
            if (!listeners[name]) { if (onErr) onErr({ code: 'invalid_argument' }); return function () {}; }
            listeners[name].push(fn);
            try { fn(snapshot(name)); } catch (e) { if (onErr) onErr(e); }
            return function () {
              var i = listeners[name].indexOf(fn);
              if (i > -1) listeners[name].splice(i, 1);
            };
          }
        };
      },
      doc: function (path) {
        var parts = String(path).split('/');
        var name = parts[0], id = parts[1];
        if (parts.length !== 2 || !COLLECTIONS[name] || !id) {
          return { set: fail, update: fail, delete: fail };
        }
        function fail() { return Promise.reject({ code: 'invalid_argument' }); }
        function write(mutate) {
          return new Promise(function (resolve, reject) {
            var data;
            try { data = readStore(); } catch (e) { reject(e); return; }
            mutate(data);
            try { writeStore(data); } catch (e) { reject(e); return; }
            emitLater(name);
            resolve();
          });
        }
        return {
          set: function (obj) {
            return write(function (data) { data[name][id] = Object.assign({}, obj); });
          },
          update: function (obj) {
            return write(function (data) {
              if (!data[name][id]) throw { code: 'revoked' };
              data[name][id] = Object.assign({}, data[name][id], obj);
            });
          },
          delete: function () {
            return write(function (data) { delete data[name][id]; });
          }
        };
      }
    };
  }

  function storageWorks() {
    try {
      var probe = STORE_KEY + '.probe';
      window.localStorage.setItem(probe, '1');
      window.localStorage.removeItem(probe);
      return true;
    } catch (e) { return false; }
  }

  /* ---------- start ---------- */
  function start() {
    readHash();
    var timer = setTimeout(function () {
      if (!(state.confirmed.owners && state.confirmed.wallets)) { state.slow = true; render(); }
    }, 10000);

    function docs(snap) {
      return snap.docs.map(function (d) { var o = Object.assign({}, d.data()); o.id = d.id; return o; });
    }
    function onErr(e) { clearTimeout(timer); state.error = (e && e.code) || 'error'; render(); }

    db.collection('owners').onSnapshot(function (snap) {
      clearTimeout(timer);
      state.owners = docs(snap).filter(function (o) { return typeof o.name === 'string'; });
      state.confirmed.owners = true;
      render();
    }, onErr);
    db.collection('wallets').onSnapshot(function (snap) {
      clearTimeout(timer);
      state.wallets = docs(snap).filter(function (w) { return typeof w.address === 'string' && typeof w.label === 'string'; });
      state.confirmed.wallets = true;
      render();
    }, onErr);
  }

  function boot() {
    if (storageWorks()) {
      db = localDb();
    } else {
      db = null;
      state.confirmed.owners = true;
      state.confirmed.wallets = true;
    }
    state.hasDb = !!db;
    render();
    if (db) start();
  }

  boot();
})();
