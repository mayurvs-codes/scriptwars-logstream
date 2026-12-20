/* LogStream core: scroll math, search matcher and the filtered log store. No DOM. */
(function (root) {
  'use strict';

  var LEVELS = ['INFO', 'WARN', 'ERROR', 'DEBUG'];

  /**
   * Which slice of rows to render. offsetY is the translateY of the rendered slice
   * inside the full-height spacer.
   */
  function getVisibleRange(scrollTop, viewportHeight, rowHeight, totalCount, overscan) {
    var os = overscan === undefined ? 5 : overscan;
    var start = Math.max(0, Math.floor(scrollTop / rowHeight) - os);
    var visibleCount = Math.ceil(viewportHeight / rowHeight) + os * 2;
    var end = Math.min(totalCount, start + visibleCount);
    return { start: start, end: end, offsetY: start * rowHeight };
  }

  /** Build a matcher for the search box. Invalid regex returns { ok: false, error }. */
  function makeMatcher(query, useRegex) {
    if (!query) {
      return { ok: true, empty: true, test: function () { return false; }, ranges: function () { return []; } };
    }
    if (useRegex) {
      var re;
      try { re = new RegExp(query, 'gi'); } catch (err) { return { ok: false, error: err.message }; }
      return {
        ok: true,
        test: function (log) { re.lastIndex = 0; return re.test(log.msg); },
        ranges: function (msg) {
          var out = [], m;
          re.lastIndex = 0;
          while ((m = re.exec(msg)) !== null) {
            if (m[0].length === 0) { re.lastIndex++; continue; }
            out.push([m.index, m.index + m[0].length]);
          }
          return out;
        }
      };
    }
    var q = query.toLowerCase();
    return {
      ok: true,
      test: function (log) { return log.lc.indexOf(q) !== -1; },
      ranges: function (msg) {
        var lc = msg.toLowerCase(), out = [], from = 0, i;
        while ((i = lc.indexOf(q, from)) !== -1) { out.push([i, i + q.length]); from = i + q.length; }
        return out;
      }
    };
  }

  /** First index in sorted array whose value is >= target. */
  function lowerBound(arr, target) {
    var lo = 0, hi = arr.length;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (arr[mid] < target) lo = mid + 1; else hi = mid;
    }
    return lo;
  }

  /**
   * Holds every log plus two derived index arrays:
   *   idx[pos]   -> index into logs for the pos-th row that passes the level filter
   *   matches[k] -> row position (pos) of the k-th row that also matches the search
   * Appending only pushes to the ends, so existing positions never move.
   */
  function createStore(opts) {
    var maxLogs = (opts && opts.maxLogs) || 150000;
    var trimBy = (opts && opts.trimBy) || 50000;
    var logs = [];
    var idx = [];
    var matches = [];
    var levels = new Set(LEVELS);
    var matcher = makeMatcher('', false);

    function passes(log) { return levels.has(log.level); }

    function rebuild() {
      idx = [];
      matches = [];
      for (var i = 0; i < logs.length; i++) {
        var log = logs[i];
        if (!passes(log)) continue;
        if (matcher.test(log)) matches.push(idx.length);
        idx.push(i);
      }
    }

    /** Drop the oldest logs to bound memory. Returns how many visible rows disappeared. */
    function trim() {
      var drop = Math.min(logs.length, trimBy);
      var removedRows = lowerBound(idx, drop); // idx is sorted, so this counts idx entries < drop
      logs.splice(0, drop);
      idx = idx.slice(removedRows).map(function (v) { return v - drop; });
      var kept = [];
      for (var k = 0; k < matches.length; k++) {
        if (matches[k] >= removedRows) kept.push(matches[k] - removedRows);
      }
      matches = kept;
      return removedRows;
    }

    return {
      /** Add logs. Returns { added: rows added to the filtered view, removedRows }. */
      append: function (batch) {
        var added = 0;
        for (var i = 0; i < batch.length; i++) {
          var log = batch[i];
          logs.push(log);
          if (passes(log)) {
            if (matcher.test(log)) matches.push(idx.length);
            idx.push(logs.length - 1);
            added++;
          }
        }
        var removedRows = logs.length > maxLogs ? trim() : 0;
        return { added: added, removedRows: removedRows };
      },
      setLevels: function (list) { levels = new Set(list); rebuild(); },
      /** Returns { ok } or { ok: false, error }. On error the previous query stays active. */
      setQuery: function (query, useRegex) {
        var next = makeMatcher(query, useRegex);
        if (!next.ok) return next;
        matcher = next;
        rebuild();
        return { ok: true, empty: !!next.empty };
      },
      ranges: function (msg) { return matcher.ranges(msg); },
      at: function (pos) { return logs[idx[pos]]; },
      total: function () { return logs.length; },
      filteredCount: function () { return idx.length; },
      matches: function () { return matches; },
      isMatch: function (pos) { var k = lowerBound(matches, pos); return k < matches.length && matches[k] === pos; }
    };
  }

  var api = { LEVELS: LEVELS, getVisibleRange: getVisibleRange, makeMatcher: makeMatcher, lowerBound: lowerBound, createStore: createStore };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LogCore = api;
})(typeof self !== 'undefined' ? self : this);
