/* LogStream log generator: deterministic fake server logs. Works in browser and Node. */
(function (root) {
  'use strict';

  var SERVICES = ['auth', 'gateway', 'payments', 'search', 'billing', 'cache', 'scheduler', 'mailer', 'ingest', 'worker'];

  var TEMPLATES = {
    INFO: [
      '{svc} request completed in {ms}ms status=200',
      '{svc} user {id} logged in from {ip}',
      '{svc} health check ok uptime={n}s',
      '{svc} job {id} finished, processed {n} records',
      '{svc} config reloaded version={n}'
    ],
    DEBUG: [
      '{svc} cache lookup key={id} hit=true',
      '{svc} sql SELECT * FROM orders WHERE id={n} took {ms}ms',
      '{svc} websocket frame received bytes={n}',
      '{svc} retry budget remaining={n}',
      '{svc} gc pause {ms}ms heap={n}MB'
    ],
    WARN: [
      '{svc} slow response {ms}ms exceeds threshold 500ms',
      '{svc} cache miss ratio rising: 0.{n}',
      '{svc} rate limit nearly reached for {ip}',
      '{svc} deprecated endpoint /v1/legacy called by {id}',
      '{svc} disk usage at {n}% on volume data-{id}'
    ],
    ERROR: [
      '{svc} connection refused to db-{n}:5432 timeout after {ms}ms',
      '{svc} unhandled exception in handler {id}: NullPointerException',
      '{svc} payment {id} failed: card declined',
      '{svc} upstream returned 502 after {ms}ms',
      '{svc} failed to write {n} bytes: no space left on device'
    ]
  };

  // [level, cumulative weight]
  var LEVEL_WEIGHTS = [['INFO', 60], ['DEBUG', 80], ['WARN', 93], ['ERROR', 100]];

  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function create(seed) {
    var rand = mulberry32(seed || 1337);
    var nextId = 0;

    function pick(list) { return list[Math.floor(rand() * list.length)]; }
    function int(max) { return Math.floor(rand() * max); }

    function fill(template) {
      return template
        .replace('{svc}', pick(SERVICES))
        .replace('{ms}', String(1 + int(1500)))
        .replace('{id}', (int(0xffffff) + 0x100000).toString(16))
        .replace('{ip}', '10.' + int(256) + '.' + int(256) + '.' + int(256))
        .replace('{n}', String(1 + int(99)))
        .replace('{n}', String(1 + int(9999)));
    }

    function makeLog(ts) {
      var roll = rand() * 100;
      var level = 'INFO';
      for (var i = 0; i < LEVEL_WEIGHTS.length; i++) {
        if (roll < LEVEL_WEIGHTS[i][1]) { level = LEVEL_WEIGHTS[i][0]; break; }
      }
      var msg = fill(pick(TEMPLATES[level]));
      return { id: nextId++, ts: ts, level: level, msg: msg, lc: msg.toLowerCase() };
    }

    return {
      /** n logs spaced 1 second apart, the last one at endTs. */
      initial: function (n, endTs) {
        var out = new Array(n);
        for (var i = 0; i < n; i++) out[i] = makeLog(endTs - (n - 1 - i) * 1000);
        return out;
      },
      /** n live logs stamped at ts. */
      batch: function (n, ts) {
        var out = new Array(n);
        for (var i = 0; i < n; i++) out[i] = makeLog(ts);
        return out;
      }
    };
  }

  var api = { create: create, SERVICES: SERVICES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LogGenerator = api;
})(typeof self !== 'undefined' ? self : this);
