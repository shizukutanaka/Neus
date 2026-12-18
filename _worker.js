/**
 * Neus CORS Proxy — Cloudflare Worker
 *
 * STATELESS. No logging. No storage.
 *
 * Endpoints:
 *   GET /rss?url=<encoded>  — Fetch RSS/Atom feed and relay with CORS headers
 *   GET /json?url=<encoded> — Fetch JSON from an allowlisted host (Wikipedia) and relay
 *   GET /                   — Health check
 *
 * Constraints:
 *   - /rss Content-Type must match xml|rss|atom
 *   - /json target host must be on JSON_HOST_ALLOW (Wikipedia/Wikimedia + qiita.com per ADR-0017)
 *   - Target URL must be http(s)
 *   - Destination IP literals must be globally reachable (SSRF prevention)
 *   - No persistent state, no logs
 */

const RSS_CONTENT_RE = /xml|rss|atom|application\/feed/i;
// /json は信頼ドメインのみ許可(任意JSONの汎用プロキシ化を防ぐ)。
// wikipedia/wikimedia: 単語の定義カード。qiita.com: 公式 REST API v2 の全文検索(ADR-0017)。
const JSON_HOST_ALLOW = /(^|\.)(wikipedia\.org|wikimedia\.org|qiita\.com)$/i;
const MAX_SIZE = 5 * 1024 * 1024; // 5MB
const TIMEOUT_MS = 15000;

// Destination IP literals must be globally reachable. The tables mirror the IANA
// IPv4/IPv6 Special-Purpose Address Registries (2026-12-19). The longest-matching
// row decides: only Globally Reachable=True may pass as a direct destination, while
// False/N/A/blank rows are forbidden. IPv4-mapped, NAT64 well-known, 6to4, and
// IPv4-compatible spellings are reduced to their embedded IPv4 destination first.
const IPV4_SPECIAL_ROWS = [
  ['0.0.0.0', 8, false],
  ['0.0.0.0', 32, false],
  ['10.0.0.0', 8, false],
  ['100.64.0.0', 10, false],
  ['127.0.0.0', 8, false],
  ['169.254.0.0', 16, false],
  ['172.16.0.0', 12, false],
  ['192.0.0.0', 24, false],
  ['192.0.0.0', 29, false],
  ['192.0.0.8', 32, false],
  ['192.0.0.9', 32, true],
  ['192.0.0.10', 32, true],
  ['192.0.0.170', 32, false],
  ['192.0.0.171', 32, false],
  ['192.0.2.0', 24, false],
  ['192.31.196.0', 24, true],
  ['192.52.193.0', 24, true],
  ['192.88.99.0', 24, null],
  ['192.88.99.2', 32, false],
  ['192.168.0.0', 16, false],
  ['192.175.48.0', 24, true],
  ['198.18.0.0', 15, false],
  ['198.51.100.0', 24, false],
  ['203.0.113.0', 24, false],
  ['240.0.0.0', 4, false],
  ['255.255.255.255', 32, false],
];

const IPV6_SPECIAL_ROWS = [
  ['::1', 128, false],
  ['::', 128, false],
  ['::ffff:0:0', 96, false],
  ['64:ff9b::', 96, true],
  ['64:ff9b:1::', 48, false],
  ['100::', 64, false],
  ['100:0:0:1::', 64, false],
  ['2001::', 23, false],
  ['2001::', 32, null],
  ['2001:1::1', 128, true],
  ['2001:1::2', 128, true],
  ['2001:1::3', 128, true],
  ['2001:2::', 48, false],
  ['2001:3::', 32, true],
  ['2001:4:112::', 48, true],
  ['2001:10::', 28, null],
  ['2001:20::', 28, true],
  ['2001:30::', 28, true],
  ['2001:db8::', 32, false],
  ['2002::', 16, null],
  ['2620:4f:8000::', 48, true],
  ['3fff::', 20, false],
  ['5f00::', 16, false],
  ['fc00::', 7, false],
  ['fe80::', 10, false],
];

function parseIPv4Literal(host) {
  const parts = host.split('.');
  if (parts.length !== 4) return null;
  let value = 0n;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    value = (value << 8n) | BigInt(n);
  }
  return value;
}

function parseIPv6Literal(host) {
  if (!host.startsWith('[') || !host.endsWith(']')) return null;
  const sides = host.slice(1, -1).toLowerCase().split('::');
  if (sides.length > 2) return null;
  const parseSide = (side) => {
    if (!side) return [];
    const groups = side.split(':');
    if (groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
    return groups.map((g) => parseInt(g, 16));
  };
  const left = parseSide(sides[0]);
  const right = sides.length === 2 ? parseSide(sides[1]) : [];
  if (!left || !right) return null;
  let groups = left;
  if (sides.length === 1) {
    if (left.length !== 8) return null;
  } else {
    const zeros = 8 - left.length - right.length;
    if (zeros < 1) return null;
    groups = left.concat(Array(zeros).fill(0), right);
  }
  return groups.reduce((value, group) => (value << 16n) | BigInt(group), 0n);
}

const IPV4_SPECIAL = IPV4_SPECIAL_ROWS.map(([text, prefix, global]) => ({
  base: parseIPv4Literal(text), prefix, global,
}));
const IPV6_SPECIAL = IPV6_SPECIAL_ROWS.map(([text, prefix, global]) => ({
  base: parseIPv6Literal(`[${text}]`), prefix, global,
}));
const LOW32 = 0xffffffffn;
const V4_MAPPED_BASE = parseIPv6Literal('[::ffff:0:0]');
const V4_TRANSLATED_BASE = parseIPv6Literal('[::ffff:0:0:0]');
const NAT64_BASE = parseIPv6Literal('[64:ff9b::]');
const SIXTO4_BASE = parseIPv6Literal('[2002::]');

// Not in the special-purpose registries above, but not globally reachable
// destinations either: multicast lives in its own registry, and fec0::/10
// (site-local) was deprecated and removed from the registry. The contract of
// this guard is "globally reachable only", so they are non-global here.
IPV4_SPECIAL.push({ base: parseIPv4Literal('224.0.0.0'), prefix: 4, global: false });
IPV6_SPECIAL.push({ base: parseIPv6Literal('[ff00::]'), prefix: 8, global: false });
IPV6_SPECIAL.push({ base: parseIPv6Literal('[fec0::]'), prefix: 10, global: false });

function inPrefix(value, base, bits, prefix) {
  const shift = BigInt(bits - prefix);
  return (value >> shift) === (base >> shift);
}

function longestSpecialRule(value, bits, rules) {
  let best = null;
  for (const rule of rules) {
    if (!inPrefix(value, rule.base, bits, rule.prefix)) continue;
    if (!best || rule.prefix > best.prefix) best = rule;
  }
  return best;
}

function ipv4GloballyReachable(value) {
  const rule = longestSpecialRule(value, 32, IPV4_SPECIAL);
  return rule ? rule.global === true : true;
}

function ipv6GloballyReachable(value) {
  // IPv4-mapped and related transition forms denote an IPv4 destination; judge
  // the embedded IPv4 address rather than the spelling used to carry it.
  if (inPrefix(value, V4_MAPPED_BASE, 128, 96)) return ipv4GloballyReachable(value & LOW32);
  if (inPrefix(value, V4_TRANSLATED_BASE, 128, 96)) return ipv4GloballyReachable(value & LOW32);
  if (inPrefix(value, NAT64_BASE, 128, 96)) return ipv4GloballyReachable(value & LOW32);
  if (inPrefix(value, SIXTO4_BASE, 128, 16)) return ipv4GloballyReachable((value >> 80n) & LOW32);
  if (inPrefix(value, 0n, 128, 96)) return ipv4GloballyReachable(value & LOW32);
  const rule = longestSpecialRule(value, 128, IPV6_SPECIAL);
  if (rule && rule.global !== true) return false;
  // The ISATAP marker (0000:5efe) can appear under any prefix, so it is
  // checked only after the registry table: it can narrow a globally
  // reachable address to its embedded IPv4, never widen a blocked one.
  if (((value >> 32n) & LOW32) === 0x5efen) return ipv4GloballyReachable(value & LOW32);
  return true;
}

function nonGlobalIPLiteral(hostname) {
  const v4 = parseIPv4Literal(hostname);
  if (v4 !== null) return !ipv4GloballyReachable(v4);
  const v6 = parseIPv6Literal(hostname);
  if (v6 !== null) return !ipv6GloballyReachable(v6);
  // A bracketed host that does not parse as an IPv6 literal is not a domain
  // name; fail closed rather than letting an unparseable literal through.
  if (hostname.startsWith('[')) return true;
  return false;
}

const MAX_REDIRECTS = 5;

// Read a response body up to MAX_SIZE bytes, stopping as soon as the cap is passed.
// Returns the ArrayBuffer, or null if the body is (or claims to be) too large.
//
// The previous version buffered the whole body with arrayBuffer() and checked afterwards.
// The return value was identical, so the tests passed — but an oversized body was still
// pulled from upstream in full. Measured: a 40MB chunked body cost 40MB of reads; reading
// incrementally stops at 5.1MB (the cap plus one chunk). A Worker isolate has a 128MB
// memory limit, so a large enough body ended the isolate instead of returning 413.
// The cap is needed for what we READ, not only for what we relay.
async function readCapped(res) {
  const cl = res.headers.get('content-length');
  if (cl && Number(cl) > MAX_SIZE) return null;
  if (!res.body) {
    const b = await res.arrayBuffer();
    return b.byteLength > MAX_SIZE ? null : b;
  }
  const reader = res.body.getReader();
  const parts = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_SIZE) {
      // Let go of the rest of the stream instead of draining it.
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) { out.set(p, offset); offset += p.byteLength; }
  return out.buffer;
}

function corsHeaders() {
  return {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, OPTIONS',
    'access-control-allow-headers': 'content-type, if-none-match, if-modified-since',
    'access-control-expose-headers': 'etag, last-modified',
    'access-control-max-age': '86400',
  };
}

function jsonErr(status, message) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'content-type': 'application/json', ...corsHeaders() },
  });
}

function validateTarget(raw) {
  let u;
  try { u = new URL(raw); } catch { return [null, 'invalid_url']; }
  if (!/^https?:$/.test(u.protocol)) return [null, 'invalid_protocol'];
  if (/^localhost/i.test(u.hostname) || nonGlobalIPLiteral(u.hostname)) return [null, 'private_host_forbidden'];
  return [u, null];
}

// fetch()のredirect:'follow'は最終到達先を再検証しないため、悪意/侵害された
// アップストリームが検証済みURLから内部アドレスへリダイレクトさせるSSRFを許した
// (初回のvalidateTarget通過後、後続のホップは無検証だった)。redirect:'manual'で
// 自前に追従し、各ホップをvalidateTarget(+任意のextraCheck、/jsonのホスト許可
// リスト用)へ通す。
async function fetchValidated(u, headers, signal, extraCheck) {
  let current = u;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await fetch(current.toString(), {
      headers, signal, redirect: 'manual',
      cf: { cacheTtl: 300, cacheEverything: false },
    });
    const loc = (res.status >= 300 && res.status < 400) ? res.headers.get('location') : null;
    if (!loc) return res;
    let next;
    try { next = new URL(loc, current); } catch { throw new Error('invalid_redirect'); }
    const [validated, err] = validateTarget(next.toString());
    if (err) throw new Error('redirect_private_host');
    if (extraCheck && !extraCheck(validated)) throw new Error('redirect_host_not_allowed');
    current = validated;
  }
  throw new Error('too_many_redirects');
}

async function handleRSS(request) {
  const url = new URL(request.url);
  const target = url.searchParams.get('url');
  if (!target) return jsonErr(400, 'missing_url_param');

  const [u, err] = validateTarget(target);
  if (err) return jsonErr(400, err);

  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), TIMEOUT_MS);

  // Conditional GET: クライアントの検証子をupstreamに転送し、帯域を節約する。
  const reqHeaders = {
    'user-agent': 'Neus-Proxy/1.0 (+https://github.com/shizukutanaka/neus)',
    'accept': 'application/rss+xml, application/atom+xml, application/xml, text/xml',
  };
  const inm = request.headers.get('if-none-match');
  const ims = request.headers.get('if-modified-since');
  if (inm) reqHeaders['if-none-match'] = inm;
  if (ims) reqHeaders['if-modified-since'] = ims;

  let upstream;
  try {
    upstream = await fetchValidated(u, reqHeaders, ctrl.signal);
  } catch (e) {
    clearTimeout(to);
    if (e.message === 'redirect_private_host') return jsonErr(400, 'private_host_forbidden');
    if (e.message === 'too_many_redirects') return jsonErr(400, 'too_many_redirects');
    return jsonErr(502, 'upstream_fetch_failed');
  }
  clearTimeout(to);

  // 304 Not Modified: 変更なし。検証子だけ返してボディは空(帯域節約)
  if (upstream.status === 304) {
    return new Response(null, {
      status: 304,
      headers: {
        ...(upstream.headers.get('etag') ? { 'etag': upstream.headers.get('etag') } : {}),
        ...(upstream.headers.get('last-modified') ? { 'last-modified': upstream.headers.get('last-modified') } : {}),
        ...corsHeaders(),
      },
    });
  }

  if (!upstream.ok) return jsonErr(upstream.status, 'upstream_status');

  const ct = upstream.headers.get('content-type') || '';
  if (!RSS_CONTENT_RE.test(ct)) return jsonErr(415, 'unsupported_content_type');

  // Size guard: enforced on the buffered body so chunked/no-Content-Length responses
  // are capped too (old Content-Length-only check silently passed unbounded streams).
  const buf = await readCapped(upstream);
  if (!buf) return jsonErr(413, 'too_large');

  // upstreamの検証子をクライアントへ中継(次回のConditional GET用)
  const etag = upstream.headers.get('etag');
  const lastMod = upstream.headers.get('last-modified');
  return new Response(buf, {
    status: 200,
    headers: {
      'content-type': ct,
      'cache-control': 'no-store',
      ...(etag ? { 'etag': etag } : {}),
      ...(lastMod ? { 'last-modified': lastMod } : {}),
      ...corsHeaders(),
    },
  });
}

async function handleJSON(request) {
  const url = new URL(request.url);
  const target = url.searchParams.get('url');
  if (!target) return jsonErr(400, 'missing_url_param');

  const [u, err] = validateTarget(target);
  if (err) return jsonErr(400, err);
  if (!JSON_HOST_ALLOW.test(u.hostname)) return jsonErr(403, 'host_not_allowed');

  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), TIMEOUT_MS);

  const jsonReqHeaders = {
    'user-agent': 'Neus-Proxy/1.0 (+https://github.com/shizukutanaka/neus)',
    'accept': 'application/json',
  };
  let upstream;
  try {
    upstream = await fetchValidated(u, jsonReqHeaders, ctrl.signal, (uu) => JSON_HOST_ALLOW.test(uu.hostname));
  } catch (e) {
    clearTimeout(to);
    if (e.message === 'redirect_private_host') return jsonErr(400, 'private_host_forbidden');
    if (e.message === 'redirect_host_not_allowed') return jsonErr(403, 'host_not_allowed');
    if (e.message === 'too_many_redirects') return jsonErr(400, 'too_many_redirects');
    return jsonErr(502, 'upstream_fetch_failed');
  }
  clearTimeout(to);

  if (!upstream.ok) return jsonErr(upstream.status, 'upstream_status');

  const ct = upstream.headers.get('content-type') || '';
  if (!/json/i.test(ct)) return jsonErr(415, 'unsupported_content_type');

  const buf = await readCapped(upstream);
  if (!buf) return jsonErr(413, 'too_large');

  return new Response(buf, {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...corsHeaders(),
    },
  });
}

function handleRoot() {
  return new Response(JSON.stringify({
    service: 'neus-proxy',
    stateless: true,
    logs: false,
    endpoints: ['/rss?url=', '/json?url='],
  }), {
    status: 200,
    headers: { 'content-type': 'application/json', ...corsHeaders() },
  });
}

// Exported as a named binding so tests exercise the same validation boundary
// the Worker uses; Cloudflare ignores additional module exports.
export { validateTarget };

export default {
  async fetch(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }
    if (request.method !== 'GET') {
      return jsonErr(405, 'method_not_allowed');
    }

    const path = new URL(request.url).pathname;
    if (path === '/rss') return handleRSS(request);
    if (path === '/json') return handleJSON(request);
    if (path === '/' || path === '') return handleRoot();
    return jsonErr(404, 'not_found');
  },
};
