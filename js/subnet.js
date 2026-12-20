/*
 * subnet.js — pure IPv4 subnetting logic (no DOM).
 * Works in the browser (window.Subnet) and in Node (require) for tests.
 *
 * All addresses are handled as unsigned 32-bit integers. JavaScript bitwise
 * operators work on signed 32-bit values, so every result is passed through
 * `>>> 0` to bring it back into the 0 .. 4,294,967,295 range.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.Subnet = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MAX = 0xFFFFFFFF;

  /* ---------- conversions ---------- */

  function parseIp(str) {
    const parts = String(str).trim().split('.');
    if (parts.length !== 4) return null;
    let n = 0;
    for (const p of parts) {
      if (!/^\d{1,3}$/.test(p)) return null;
      const v = Number(p);
      if (v > 255) return null;
      n = n * 256 + v;
    }
    return n >>> 0;
  }

  function ipToString(n) {
    n = n >>> 0;
    return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
  }

  function prefixToMask(prefix) {
    if (prefix <= 0) return 0;
    if (prefix >= 32) return MAX;
    return (MAX << (32 - prefix)) >>> 0;
  }

  /** Returns the prefix length for a valid (contiguous) mask, or -1. */
  function maskToPrefix(mask) {
    mask = mask >>> 0;
    const inv = (~mask) >>> 0;
    // A valid mask's inverse is 2^k - 1, i.e. inv & (inv + 1) === 0.
    if (inv !== MAX && ((inv & (inv + 1)) >>> 0) !== 0) return -1;
    let bits = 0;
    let m = mask;
    while (m) {
      bits += m & 1;
      m >>>= 1;
    }
    return bits;
  }

  function toBinary(n) {
    return (n >>> 0).toString(2).padStart(32, '0');
  }

  function toDottedBinary(n) {
    const b = toBinary(n);
    return [b.slice(0, 8), b.slice(8, 16), b.slice(16, 24), b.slice(24)].join('.');
  }

  function toHex(n) {
    return '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');
  }

  function classfulPrefix(ip) {
    const first = ip >>> 24;
    if (first < 128) return 8;
    if (first < 192) return 16;
    if (first < 224) return 24;
    return 32;
  }

  /* ---------- input parsing ---------- */

  /**
   * Accepts:
   *   192.168.1.10/24
   *   192.168.1.10/255.255.255.0
   *   192.168.1.10 255.255.255.0
   *   192.168.1.10 /24
   *   192.168.1.10            (classful default prefix is assumed)
   * Returns { ok, ip, prefix, assumed } or { ok: false, error }.
   */
  function parseInput(raw) {
    const text = String(raw || '').trim();
    if (!text) return { ok: false, error: 'Enter an IPv4 address, e.g. 192.168.10.0/26' };

    const parts = text.split(/\s*\/\s*|\s+/).filter(Boolean);
    if (parts.length > 2) return { ok: false, error: 'Too many parts — use IP/prefix or IP mask' };

    const ip = parseIp(parts[0]);
    if (ip === null) return { ok: false, error: `"${parts[0]}" is not a valid IPv4 address` };

    if (parts.length === 1) {
      return { ok: true, ip, prefix: classfulPrefix(ip), assumed: true };
    }

    const second = parts[1];
    if (/^\d{1,2}$/.test(second)) {
      const prefix = Number(second);
      if (prefix > 32) return { ok: false, error: 'Prefix length must be between 0 and 32' };
      return { ok: true, ip, prefix, assumed: false };
    }

    const mask = parseIp(second);
    if (mask === null) return { ok: false, error: `"${second}" is not a valid prefix or subnet mask` };
    const prefix = maskToPrefix(mask);
    if (prefix < 0) {
      return { ok: false, error: `${second} is not a valid subnet mask — the 1 bits must be contiguous` };
    }
    return { ok: true, ip, prefix, assumed: false };
  }

  /* ---------- address types ---------- */

  const SPECIAL_RANGES = [
    ['0.0.0.0', 8, 'This network', 'RFC 1122', 'reserved'],
    ['10.0.0.0', 8, 'Private', 'RFC 1918', 'private'],
    ['100.64.0.0', 10, 'Shared address space (CGNAT)', 'RFC 6598', 'reserved'],
    ['127.0.0.0', 8, 'Loopback', 'RFC 1122', 'reserved'],
    ['169.254.0.0', 16, 'Link-local (APIPA)', 'RFC 3927', 'reserved'],
    ['172.16.0.0', 12, 'Private', 'RFC 1918', 'private'],
    ['192.0.0.0', 24, 'IETF protocol assignments', 'RFC 6890', 'reserved'],
    ['192.0.2.0', 24, 'Documentation (TEST-NET-1)', 'RFC 5737', 'reserved'],
    ['192.88.99.0', 24, '6to4 relay anycast (deprecated)', 'RFC 7526', 'reserved'],
    ['192.168.0.0', 16, 'Private', 'RFC 1918', 'private'],
    ['198.18.0.0', 15, 'Benchmarking', 'RFC 2544', 'reserved'],
    ['198.51.100.0', 24, 'Documentation (TEST-NET-2)', 'RFC 5737', 'reserved'],
    ['203.0.113.0', 24, 'Documentation (TEST-NET-3)', 'RFC 5737', 'reserved'],
    ['224.0.0.0', 4, 'Multicast', 'RFC 5771', 'multicast'],
    ['255.255.255.255', 32, 'Limited broadcast', 'RFC 919', 'reserved'],
    ['240.0.0.0', 4, 'Reserved for future use', 'RFC 1112', 'reserved'],
  ].map(([base, prefix, label, rfc, kind]) => ({
    base: parseIp(base), prefix, label, rfc, kind, cidr: `${base}/${prefix}`,
  }));

  function addressType(ip) {
    for (const r of SPECIAL_RANGES) {
      if (((ip & prefixToMask(r.prefix)) >>> 0) === r.base) return r;
    }
    return { label: 'Public', rfc: 'Globally routable', kind: 'public', cidr: null };
  }

  function ipClass(ip) {
    const first = ip >>> 24;
    if (first < 128) return 'A';
    if (first < 192) return 'B';
    if (first < 224) return 'C';
    if (first < 240) return 'D (multicast)';
    return 'E (reserved)';
  }

  /* ---------- core calculation ---------- */

  function calculate(ip, prefix) {
    ip = ip >>> 0;
    const mask = prefixToMask(prefix);
    const wildcard = (~mask) >>> 0;
    const network = (ip & mask) >>> 0;
    const broadcast = (network | wildcard) >>> 0;
    const total = 2 ** (32 - prefix);

    let firstHost, lastHost, usable, note = null;
    if (prefix === 32) {
      firstHost = lastHost = network;
      usable = 1;
      note = '/32 is a single host route — no network or broadcast address.';
    } else if (prefix === 31) {
      firstHost = network;
      lastHost = broadcast;
      usable = 2;
      note = '/31 is a point-to-point link (RFC 3021) — both addresses are usable.';
    } else {
      firstHost = network + 1;
      lastHost = broadcast - 1;
      usable = total - 2;
    }

    let role = 'host';
    if (prefix < 31 && ip === network) role = 'network';
    else if (prefix < 31 && ip === broadcast) role = 'broadcast';

    return {
      ip, prefix, mask, wildcard, network, broadcast,
      firstHost, lastHost, usable, total, note, role,
      cidr: `${ipToString(network)}/${prefix}`,
      ipClass: ipClass(ip),
      type: addressType(ip),
    };
  }

  /* ---------- splitting ---------- */

  /** Split network/prefix into subnets of newPrefix. Returns at most `limit` rows. */
  function split(network, prefix, newPrefix, limit = 1024) {
    if (newPrefix < prefix || newPrefix > 32) return { count: 0, subnets: [] };
    network = (network & prefixToMask(prefix)) >>> 0;
    const count = 2 ** (newPrefix - prefix);
    const size = 2 ** (32 - newPrefix);
    const subnets = [];
    for (let i = 0; i < Math.min(count, limit); i++) {
      subnets.push(calculate(network + i * size, newPrefix));
    }
    return { count, size, subnets, truncated: count > limit };
  }

  /* ---------- range to CIDR blocks ---------- */

  /** Decompose the inclusive range [start, end] into the fewest aligned CIDR blocks. */
  function rangeToCidrs(start, end) {
    const out = [];
    let cur = start;
    while (cur <= end) {
      // Largest block aligned at `cur`.
      let size = cur === 0 ? 2 ** 32 : 2 ** countTrailingZeros(cur);
      while (cur + size - 1 > end) size /= 2;
      const prefix = 32 - Math.log2(size);
      out.push({ network: cur >>> 0, prefix, size, cidr: `${ipToString(cur)}/${prefix}` });
      cur += size;
    }
    return out;
  }

  function countTrailingZeros(n) {
    if (n === 0) return 32;
    let c = 0;
    while (n % 2 === 0) {
      n /= 2;
      c++;
    }
    return c;
  }

  /* ---------- VLSM ---------- */

  /** Smallest prefix whose usable host count covers `hosts`. */
  function prefixForHosts(hosts, allowP2P = false) {
    if (allowP2P && hosts === 2) return 31;
    if (hosts === 1 && allowP2P) return 32;
    for (let p = 30; p >= 0; p--) {
      if (2 ** (32 - p) - 2 >= hosts) return p;
    }
    return -1;
  }

  /**
   * Variable Length Subnet Masking: largest requirement first, allocated
   * back-to-back from the start of the base network. Because blocks are sorted
   * from biggest to smallest, each block is automatically aligned.
   *
   * requirements: [{ name, hosts }]
   */
  function vlsm(baseIp, basePrefix, requirements, options = {}) {
    const base = (baseIp & prefixToMask(basePrefix)) >>> 0;
    const baseSize = 2 ** (32 - basePrefix);
    const end = base + baseSize - 1;
    const errors = [];

    const reqs = requirements.map((r, index) => {
      const hosts = Number(r.hosts);
      const name = String(r.name || `Subnet ${index + 1}`).trim() || `Subnet ${index + 1}`;
      if (!Number.isInteger(hosts) || hosts < 1) {
        errors.push(`${name}: host count must be a whole number of 1 or more`);
        return null;
      }
      const prefix = prefixForHosts(hosts, options.p2p);
      if (prefix < 0) {
        errors.push(`${name}: ${hosts.toLocaleString()} hosts is more than IPv4 can fit in one subnet`);
        return null;
      }
      return { name, hosts, prefix, size: 2 ** (32 - prefix), index };
    }).filter(Boolean);

    if (errors.length) return { ok: false, errors, allocations: [] };

    const sorted = [...reqs].sort((a, b) => b.size - a.size || a.index - b.index);
    const needed = sorted.reduce((s, r) => s + r.size, 0);

    if (needed > baseSize) {
      const bigger = 32 - Math.ceil(Math.log2(needed));
      return {
        ok: false,
        errors: [
          `These subnets need ${needed.toLocaleString()} addresses but ${ipToString(base)}/${basePrefix} only has ${baseSize.toLocaleString()}.` +
            (bigger >= 0 ? ` Try a /${bigger} or larger.` : ''),
        ],
        allocations: [],
        needed, baseSize,
      };
    }

    let cursor = base;
    const allocations = sorted.map((r) => {
      const info = calculate(cursor, r.prefix);
      cursor += r.size;
      return {
        ...r,
        ...info,
        wasted: info.usable - r.hosts,
        efficiency: r.hosts / info.usable,
      };
    });

    const free = cursor <= end ? rangeToCidrs(cursor, end) : [];
    const requestedHosts = reqs.reduce((s, r) => s + r.hosts, 0);

    return {
      ok: true,
      errors: [],
      base, basePrefix, baseSize,
      allocations,
      free,
      used: needed,
      freeAddresses: baseSize - needed,
      requestedHosts,
      utilisation: needed / baseSize,
    };
  }

  /* ---------- explanation ---------- */

  function explain(ip, prefix) {
    const r = calculate(ip, prefix);
    return {
      steps: [
        { label: 'IP address', value: r.ip, op: '' },
        { label: 'Subnet mask', value: r.mask, op: 'AND' },
        { label: 'Network address', value: r.network, op: '=' },
        { label: 'Wildcard (inverted mask)', value: r.wildcard, op: 'OR' },
        { label: 'Broadcast address', value: r.broadcast, op: '=' },
      ],
      result: r,
    };
  }

  return {
    parseIp, ipToString, prefixToMask, maskToPrefix,
    toBinary, toDottedBinary, toHex, classfulPrefix,
    parseInput, addressType, ipClass, calculate, split,
    rangeToCidrs, prefixForHosts, vlsm, explain,
    SPECIAL_RANGES,
  };
});
