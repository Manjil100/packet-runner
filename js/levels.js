/*
 * levels.js — pure game logic for Packet Runner (no DOM).
 * Builds each level's subnet "lanes", generates packets that belong to exactly
 * one lane, and explains the AND operation when the player gets one wrong.
 * Uses subnet.js from SubnetScope for all the address maths.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./subnet.js'));
  } else {
    root.Levels = factory(root.Subnet);
  }
})(typeof self !== 'undefined' ? self : this, function (S) {
  'use strict';

  const ip = S.parseIp;
  const int = (rng, a, b) => a + Math.floor(rng() * (b - a + 1));
  const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
  function shuffled(rng, arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

  function lane(networkStr, prefix) {
    const r = S.calculate(ip(networkStr), prefix);
    return {
      network: r.network,
      prefix,
      cidr: r.cidr,
      size: r.total,
      first: r.firstHost,
      last: r.lastHost,
      broadcast: r.broadcast,
    };
  }

  // Four lanes of different sizes inside one /24: [offset, prefix].
  const VLSM_LAYOUTS = [
    [[0, 25], [128, 26], [192, 27], [224, 27]],
    [[0, 27], [32, 27], [64, 26], [128, 25]],
    [[0, 26], [64, 27], [96, 27], [128, 25]],
    [[0, 25], [128, 27], [160, 27], [192, 26]],
  ];

  const TEMPLATES = [
    {
      name: 'Warm-up',
      tip: 'In a /24 the first three octets are the network. Match the third octet.',
      lanes(rng) {
        const a = int(rng, 1, 250);
        const thirds = shuffled(rng, range(1, 40)).slice(0, 4).sort((x, y) => x - y);
        return thirds.map((t) => lane(`10.${a}.${t}.0`, 24));
      },
    },
    {
      name: 'Halves',
      tip: 'A /25 splits a /24 in two: .0 to .127 and .128 to .255.',
      lanes(rng) {
        const cs = shuffled(rng, range(0, 99)).slice(0, 2).sort((x, y) => x - y);
        return cs.flatMap((c) => [lane(`192.168.${c}.0`, 25), lane(`192.168.${c}.128`, 25)]);
      },
    },
    {
      name: 'Quarters',
      tip: 'A /26 is 64 addresses, so blocks start at .0, .64, .128 and .192.',
      lanes(rng) {
        const c = int(rng, 0, 254);
        return [0, 64, 128, 192].map((o) => lane(`192.168.${c}.${o}`, 26));
      },
    },
    {
      name: 'Eighths',
      tip: 'A /27 is 32 addresses, so blocks start at multiples of 32.',
      lanes(rng) {
        const c = int(rng, 0, 254);
        const start = pick(rng, [0, 32, 64, 96, 128]);
        return [0, 1, 2, 3].map((i) => lane(`192.168.${c}.${start + i * 32}`, 27));
      },
    },
    {
      name: 'VLSM',
      tip: 'Mixed sizes in one network. Work out where each block starts and ends.',
      lanes(rng) {
        const c = int(rng, 0, 254);
        return pick(rng, VLSM_LAYOUTS).map(([o, p]) => lane(`10.20.${c}.${o}`, p));
      },
    },
    {
      name: 'Bigger blocks',
      tip: 'A /22 spans four values of the third octet: 0–3, 4–7, 8–11, 12–15.',
      lanes(rng) {
        const s = pick(rng, [0, 16, 32, 48, 64, 96, 128, 160, 192, 224]);
        return [0, 4, 8, 12].map((o) => lane(`172.16.${s + o}.0`, 22));
      },
    },
    {
      name: '/20 networks',
      tip: 'A /20 covers sixteen values of the third octet: 0–15, 16–31, 32–47, 48–63.',
      lanes(rng) {
        const b = int(rng, 1, 250);
        const s = pick(rng, [0, 64, 128, 192]);
        return [0, 16, 32, 48].map((o) => lane(`10.${b}.${s + o}.0`, 20));
      },
    },
  ];

  const PER_LEVEL = 6; // correct packets needed to level up

  /** Level n (1-based). After the fixed levels it's "Overdrive": random harder templates. */
  function makeRound(n, rng = Math.random) {
    let t;
    let name;
    if (n <= TEMPLATES.length) {
      t = TEMPLATES[n - 1];
      name = t.name;
    } else {
      t = pick(rng, TEMPLATES.slice(2));
      name = `Overdrive · ${t.name}`;
    }
    return { level: n, name, tip: t.tip, lanes: t.lanes(rng) };
  }

  /** How long a packet takes to reach the firewall, in ms. Faster each level and with a combo. */
  function packetTime(level, combo) {
    return Math.max(2300, Math.min(7000, 7000 - (level - 1) * 550 - Math.min(combo, 10) * 60));
  }

  function laneFor(addr, lanes) {
    return lanes.findIndex((l) => addr >= l.network && addr <= l.broadcast);
  }

  /** A packet addressed to a random usable host in a random lane. */
  function makePacket(lanes, rng = Math.random) {
    const answer = Math.floor(rng() * lanes.length);
    const l = lanes[answer];
    const addr = l.first + Math.floor(rng() * (l.last - l.first + 1));
    return { ip: addr >>> 0, ipStr: S.ipToString(addr), answer };
  }

  /** Score for a correct route: level × combo multiplier, plus a speed bonus. */
  function points(level, combo, timeLeft) {
    const mult = multiplier(combo);
    return 10 * level * mult + Math.round(Math.max(0, timeLeft) * 10 * level);
  }
  const multiplier = (combo) => Math.min(4, 1 + Math.floor(combo / 3));

  /**
   * Why does this address belong to this lane? Find the first octet that the
   * mask cuts through and show the AND in binary for that octet.
   */
  function explain(addr, l) {
    const mask = S.prefixToMask(l.prefix);
    const octet = Math.min(3, Math.floor(l.prefix / 8)); // 0-based index of the "interesting" octet
    const shift = 24 - octet * 8;
    const ipOct = (addr >>> shift) & 255;
    const maskOct = (mask >>> shift) & 255;
    const netOct = ipOct & maskOct;
    const bin = (n) => n.toString(2).padStart(8, '0');
    return {
      octetName: ['first', 'second', 'third', 'fourth'][octet],
      ip: S.ipToString(addr),
      cidr: l.cidr,
      ipOct,
      maskOct,
      netOct,
      ipBin: bin(ipOct),
      maskBin: bin(maskOct),
      netBin: bin(netOct),
      networkBits: Math.max(0, Math.min(8, l.prefix - octet * 8)),
      range: `${S.ipToString(l.network)} – ${S.ipToString(l.broadcast)}`,
    };
  }

  return { TEMPLATES, PER_LEVEL, makeRound, packetTime, makePacket, laneFor, points, multiplier, explain };
});
