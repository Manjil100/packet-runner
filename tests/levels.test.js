// Run with: node tests/levels.test.js
const assert = require('assert');
const S = require('../js/subnet.js');
const L = require('../js/levels.js');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  \u2713 ' + name);
  } catch (err) {
    console.error('  \u2717 ' + name + '\n    ' + err.message);
    process.exitCode = 1;
  }
}

// Seeded random so failures can be reproduced.
function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

console.log('Lanes');
for (let level = 1; level <= 12; level++) {
  test(`level ${level}: 4 aligned lanes that never overlap (300 rounds)`, () => {
    const rng = mulberry32(level * 1000);
    for (let i = 0; i < 300; i++) {
      const r = L.makeRound(level, rng);
      assert.strictEqual(r.lanes.length, 4);
      for (const l of r.lanes) {
        assert.strictEqual(l.network % l.size, 0, `${l.cidr} is not aligned`);
        assert.strictEqual(S.calculate(l.network, l.prefix).network, l.network);
      }
      const sorted = [...r.lanes].sort((a, b) => a.network - b.network);
      for (let j = 1; j < sorted.length; j++) {
        assert.ok(sorted[j].network > sorted[j - 1].broadcast, `${sorted[j - 1].cidr} overlaps ${sorted[j].cidr}`);
      }
    }
  });
}

console.log('Packets');
test('every packet belongs to exactly its answer lane (5,000 packets)', () => {
  const rng = mulberry32(42);
  for (let i = 0; i < 5000; i++) {
    const r = L.makeRound(1 + (i % 12), rng);
    const p = L.makePacket(r.lanes, rng);
    const hits = r.lanes.filter((l) => p.ip >= l.network && p.ip <= l.broadcast).length;
    assert.strictEqual(hits, 1);
    assert.strictEqual(L.laneFor(p.ip, r.lanes), p.answer);
  }
});
test('packets are usable hosts, never network or broadcast addresses', () => {
  const rng = mulberry32(7);
  for (let i = 0; i < 3000; i++) {
    const r = L.makeRound(1 + (i % 9), rng);
    const p = L.makePacket(r.lanes, rng);
    const l = r.lanes[p.answer];
    assert.ok(p.ip !== l.network && p.ip !== l.broadcast, `${p.ipStr} in ${l.cidr}`);
  }
});
test('ipStr matches ip', () => {
  const r = L.makeRound(3, mulberry32(1));
  const p = L.makePacket(r.lanes, mulberry32(2));
  assert.strictEqual(S.parseIp(p.ipStr), p.ip);
});

console.log('Explanations');
test('192.168.10.77 in /26: fourth octet AND gives 64', () => {
  const lanes = [0, 64, 128, 192].map((o) => {
    const c = S.calculate(S.parseIp(`192.168.10.${o}`), 26);
    return { network: c.network, prefix: 26, cidr: c.cidr, broadcast: c.broadcast };
  });
  const e = L.explain(S.parseIp('192.168.10.77'), lanes[1]);
  assert.strictEqual(e.octetName, 'fourth');
  assert.strictEqual(e.ipBin, '01001101');
  assert.strictEqual(e.maskBin, '11000000');
  assert.strictEqual(e.netBin, '01000000');
  assert.strictEqual(e.netOct, 64);
});
test('172.16.6.200 in /22: third octet AND gives 4', () => {
  const c = S.calculate(S.parseIp('172.16.4.0'), 22);
  const e = L.explain(S.parseIp('172.16.6.200'), { network: c.network, prefix: 22, cidr: c.cidr, broadcast: c.broadcast });
  assert.strictEqual(e.octetName, 'third');
  assert.strictEqual(e.maskOct, 252);
  assert.strictEqual(e.netOct, 4);
});
test('/24 lane explains the fourth octet with a zero mask', () => {
  const c = S.calculate(S.parseIp('10.5.9.0'), 24);
  const e = L.explain(S.parseIp('10.5.9.33'), { network: c.network, prefix: 24, cidr: c.cidr, broadcast: c.broadcast });
  assert.strictEqual(e.octetName, 'fourth');
  assert.strictEqual(e.maskOct, 0);
});

console.log('Scoring and speed');
test('multiplier steps up every 3 in a row, capped at x4', () => {
  assert.deepStrictEqual([0, 2, 3, 5, 6, 9, 30].map(L.multiplier), [1, 1, 2, 2, 3, 4, 4]);
});
test('packets speed up but never drop below 2.3 seconds', () => {
  assert.strictEqual(L.packetTime(1, 0), 7000);
  assert.ok(L.packetTime(4, 0) < L.packetTime(1, 0));
  assert.strictEqual(L.packetTime(30, 30), 2300);
});
test('points grow with level and combo', () => {
  assert.ok(L.points(3, 0, 0) > L.points(1, 0, 0));
  assert.ok(L.points(1, 6, 0) > L.points(1, 0, 0));
});

console.log(`\n${passed} tests passed${process.exitCode ? ' — some FAILED' : ''}`);
