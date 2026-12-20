(function () {
  'use strict';

  var ROW_H = 22;            // must match --row-h in style.css
  var OVERSCAN = 5;
  var MAX_ROWS = 60;         // hard cap on .log-row nodes, enforced in render()
  var INITIAL_LOGS = 50000;
  var STREAM_RATE = 25;      // logs per second
  var TICK_MS = 100;
  var BOTTOM_EPSILON = 3;    // px of slack for "at the bottom"

  var $ = function (id) { return document.getElementById(id); };
  var viewport = $('viewport'), spacer = $('spacer'), rowsEl = $('rows'), jumpBtn = $('jump');

  var generator = LogGenerator.create(20261220);
  var store = LogCore.createStore();
  store.append(generator.initial(INITIAL_LOGS, Date.now()));

  // ---------- state ----------
  var paused = false;
  var pinned = true;          // true while auto-scroll follows the newest log
  var unseen = 0;             // rows that arrived while not pinned
  var matchCursor = -1;       // index into store.matches(), -1 = none selected
  var queryVersion = 0;       // bumps on every query change so rows re-highlight
  var expectedTop = null;     // scrollTop WE just wrote; the scroll event for it is not the user
  var lastTop = 0;
  var renderQueued = false;
  var rows = [];              // the reusable pool of .log-row elements

  // ---------- scroll helpers ----------
  function maxTop() {
    return Math.max(0, store.filteredCount() * ROW_H - viewport.clientHeight);
  }
  var USER_UP_GRACE_MS = 400; // after an upward wheel/key, a scroll event cannot re-pin
  var userUpUntil = 0;

  function isAtBottom() {
    return viewport.scrollTop >= maxTop() - BOTTOM_EPSILON;
  }
  function updateSpacer() {
    spacer.style.height = store.filteredCount() * ROW_H + 'px';
  }
  /** Programmatic scroll. Records the value so the resulting scroll event is recognised as ours. */
  function setScrollTop(value) {
    var v = Math.min(Math.max(0, value), maxTop());
    if (Math.abs(viewport.scrollTop - v) < 1) return;
    expectedTop = v;
    viewport.scrollTop = v;
  }
  function setPinned(value) {
    pinned = value;
    if (value) unseen = 0;
    jumpBtn.hidden = value;
    updateJumpLabel();
  }
  function updateJumpLabel() {
    jumpBtn.textContent = unseen > 0 ? '↓ Jump to Latest (' + unseen.toLocaleString() + ' new)' : '↓ Jump to Latest';
  }

  // ---------- row pool ----------
  function createRow() {
    var row = document.createElement('div');
    row.className = 'log-row';
    row.innerHTML = '<span class="ts"></span><span class="lvl"></span><span class="msg"></span>';
    row._ts = row.children[0];
    row._lvl = row.children[1];
    row._msg = row.children[2];
    row._id = -1;
    row._qv = -1;
    return row;
  }

  function ensurePool(size) {
    while (rows.length < size) {
      var row = createRow();
      rows.push(row);
      rowsEl.appendChild(row);
    }
    while (rows.length > size) rowsEl.removeChild(rows.pop());
  }

  function formatTime(ts) {
    return new Date(ts).toISOString().slice(11, 23);
  }

  /** textContent only (no innerHTML), so log text can never inject markup. */
  function renderMessage(el, msg) {
    el.textContent = '';
    var ranges = store.ranges(msg);
    if (!ranges.length) { el.textContent = msg; return; }
    var cursor = 0;
    ranges.forEach(function (r) {
      if (r[0] > cursor) el.appendChild(document.createTextNode(msg.slice(cursor, r[0])));
      var mark = document.createElement('mark');
      mark.textContent = msg.slice(r[0], r[1]);
      el.appendChild(mark);
      cursor = r[1];
    });
    if (cursor < msg.length) el.appendChild(document.createTextNode(msg.slice(cursor)));
  }

  function fillRow(row, pos, currentPos) {
    var log = store.at(pos);
    if (row._id !== log.id || row._qv !== queryVersion) {
      row._ts.textContent = formatTime(log.ts);
      row._lvl.textContent = log.level;
      renderMessage(row._msg, log.msg);
      row.dataset.level = log.level;
      row._id = log.id;
      row._qv = queryVersion;
    }
    row.classList.toggle('hit', store.isMatch(pos));
    row.classList.toggle('current', pos === currentPos);
  }

  // ---------- render ----------
  function scheduleRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(render);
  }

  function render() {
    renderQueued = false;
    var count = store.filteredCount();
    var range = LogCore.getVisibleRange(viewport.scrollTop, viewport.clientHeight, ROW_H, count, OVERSCAN);
    // Hard cap: even a huge viewport (zoomed far out) never gets more than MAX_ROWS nodes.
    var n = Math.min(MAX_ROWS, range.end - range.start);
    ensurePool(n);
    rowsEl.style.transform = 'translateY(' + range.offsetY + 'px)';

    var matches = store.matches();
    var currentPos = matchCursor >= 0 && matchCursor < matches.length ? matches[matchCursor] : -1;
    for (var k = 0; k < n; k++) fillRow(rows[k], range.start + k, currentPos);

    updateStats();
  }

  function updateStats() {
    $('stat-total').textContent = store.total().toLocaleString();
    $('stat-filtered').textContent = store.filteredCount().toLocaleString();
    $('stat-dom').textContent = String(document.querySelectorAll('.log-row').length);
    var m = store.matches().length;
    $('match-count').textContent = matchCursor >= 0 ? (matchCursor + 1) + ' / ' + m : m.toLocaleString() + ' match' + (m === 1 ? '' : 'es');
    $('prev').disabled = $('next').disabled = m === 0;
  }

  // ---------- streaming ----------
  var lastTick = performance.now();
  var carry = 0;

  function tick() {
    var now = performance.now();
    var elapsed = now - lastTick;
    lastTick = now;
    if (paused) return;

    carry += (elapsed * STREAM_RATE) / 1000;
    var n = Math.min(Math.floor(carry), 500); // after a long background pause, do not flood
    carry = Math.min(carry - n, 1);
    if (n <= 0) return;

    var result = store.append(generator.batch(n, Date.now()));
    if (result.removedRows > 0) {
      matchCursor = -1;
      if (!pinned) setScrollTop(viewport.scrollTop - result.removedRows * ROW_H); // keep the same rows under the eye
    }
    updateSpacer();
    if (pinned) setScrollTop(maxTop());
    else { unseen += result.added; updateJumpLabel(); }
    scheduleRender();
  }
  setInterval(tick, TICK_MS);

  // ---------- user scrolling ----------
  viewport.addEventListener('scroll', function () {
    var top = viewport.scrollTop;
    if (expectedTop !== null && Math.abs(top - expectedTop) < 1) {
      expectedTop = null; // this event is the echo of our own scrollTop write
    } else {
      expectedTop = null;
      // A tiny upward nudge from the bottom is still "within 3px of the bottom"; do not let that
      // re-pin right after the user just scrolled up (wheel/keys set userUpUntil).
      if (isAtBottom() && performance.now() > userUpUntil) setPinned(true);
      else if (top < lastTop) setPinned(false);
    }
    lastTop = top;
    scheduleRender();
  }, { passive: true });

  // Scrolling up unpins immediately, before the scroll event even fires.
  function userScrolledUp() {
    userUpUntil = performance.now() + USER_UP_GRACE_MS;
    setPinned(false);
  }
  viewport.addEventListener('wheel', function (e) { if (e.deltaY < 0) userScrolledUp(); }, { passive: true });
  viewport.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowUp' || e.key === 'PageUp' || e.key === 'Home') userScrolledUp();
  });
  window.addEventListener('resize', scheduleRender);

  jumpBtn.addEventListener('click', function () {
    setPinned(true);
    updateSpacer();
    setScrollTop(maxTop());
    scheduleRender();
  });

  // ---------- filter by level ----------
  document.querySelectorAll('.levels input').forEach(function (box) {
    box.addEventListener('change', function () {
      var active = Array.prototype.map.call(document.querySelectorAll('.levels input:checked'), function (b) { return b.value; });
      store.setLevels(active);
      matchCursor = -1;
      updateSpacer();
      setScrollTop(pinned ? maxTop() : Math.min(viewport.scrollTop, maxTop()));
      scheduleRender();
    });
  });

  // ---------- search ----------
  var queryInput = $('query'), regexBox = $('regex'), errorEl = $('query-error');
  var searchTimer = 0;

  function applyQuery() {
    queryInput._applied = queryInput.value + '|' + regexBox.checked;
    var result = store.setQuery(queryInput.value, regexBox.checked);
    queryInput.classList.toggle('invalid', !result.ok);
    errorEl.hidden = result.ok;
    if (!result.ok) { errorEl.textContent = 'Invalid regex: ' + result.error; return; }
    queryVersion++;
    matchCursor = -1;
    scheduleRender();
  }
  queryInput.addEventListener('input', function () {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(applyQuery, 120);
  });
  regexBox.addEventListener('change', applyQuery);

  /** Next/Previous match. The target scrollTop comes from the match's position in the FILTERED list. */
  function gotoMatch(direction) {
    clearTimeout(searchTimer);
    applyPendingQuery();
    var matches = store.matches();
    if (!matches.length) return;

    if (matchCursor < 0) {
      // First press: start from what is on screen, not from the top of the log.
      var firstVisible = Math.floor(viewport.scrollTop / ROW_H);
      var k = LogCore.lowerBound(matches, firstVisible);
      matchCursor = direction > 0 ? Math.min(k, matches.length - 1) : (k > 0 ? k - 1 : matches.length - 1);
    } else {
      matchCursor = (matchCursor + direction + matches.length) % matches.length;
    }

    var pos = matches[matchCursor];
    var target = pos * ROW_H - (viewport.clientHeight - ROW_H) / 2; // centre the row
    updateSpacer();
    setScrollTop(target);
    setPinned(false); // the user is inspecting a match: never let the live stream pull the view away
    scheduleRender();
  }
  /** If the user pressed Next before the 120ms debounce fired, apply the query now. */
  function applyPendingQuery() {
    if (queryInput._applied !== queryInput.value + '|' + regexBox.checked) applyQuery();
  }

  $('next').addEventListener('click', function () { gotoMatch(1); });
  $('prev').addEventListener('click', function () { gotoMatch(-1); });
  queryInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); gotoMatch(e.shiftKey ? -1 : 1); }
  });

  // ---------- pause ----------
  $('pause').addEventListener('click', function () {
    paused = !paused;
    this.setAttribute('aria-pressed', String(paused));
    this.textContent = paused ? '▶ Resume stream' : '⏸ Pause stream';
    $('stat-stream').textContent = paused ? 'paused' : 'live';
    lastTick = performance.now(); // do not count the paused time as owed logs
    carry = 0;
  });

  // ---------- init ----------
  updateSpacer();
  setScrollTop(maxTop());
  lastTop = viewport.scrollTop;
  render();
})();
