# Packet Runner

**A fast subnetting game.** Packets race towards the firewall carrying a destination IP address. Route each one to the subnet it belongs to before it hits. Miss three and the firewall is breached.

**Play:** [packet-runner-manjil.vercel.app](https://packet-runner-manjil.vercel.app)

![Packet Runner gameplay](docs/gameplay.jpg)

## How it plays

- Each level gives you four subnet **lanes**. Tap the one that contains the packet's address, or press <kbd>1</kbd>–<kbd>4</kbd>.
- Route 6 packets correctly to level up. Packets get faster each level.
- Chain correct routes for a combo multiplier, up to **×4**, plus a speed bonus for quick answers.
- Get one wrong and the game **shows you why in binary**: the IP octet AND the mask gives the network.
- **Practice mode** has no timer and no lives, for learning at your own pace.

| Level | Lanes | What it teaches |
|---|---|---|
| 1 · Warm-up | four /24s | the first three octets are the network |
| 2 · Halves | /25s | .0–.127 and .128–.255 |
| 3 · Quarters | /26s | blocks of 64 |
| 4 · Eighths | /27s | blocks of 32 |
| 5 · VLSM | mixed /25, /26, /27 | different sizes in one network |
| 6 · Bigger blocks | /22s | the boundary moves into the third octet |
| 7 · /20 networks | /20s | sixteen third-octet values per block |
| 8+ · Overdrive | random harder levels | everything, faster |

![Explanation after a miss](docs/explain.jpg)

## How it's built

Plain HTML, CSS and JavaScript, with no libraries, no build step and no image or sound files.

```
js/subnet.js     IPv4 maths engine, reused from my SubnetScope project (40 tests there)
js/levels.js     pure game logic: lane generation, packets, scoring, binary explanations
js/game.js       game loop (requestAnimationFrame), rendering, input, Web Audio sound
tests/           21 tests for the level logic, run by GitHub Actions on every push
```

A few details:
- **Reused engine:** the address maths is the same `subnet.js` that powers [SubnetScope](https://subnetscope.vercel.app), so the game is built on code that's already tested.
- **Every packet has exactly one right answer.** The tests generate thousands of random levels with a seeded random number generator and check that lanes never overlap, every block is aligned, and every packet is a usable host in exactly one lane.
- **Frame-rate independent:** packet movement uses the real time between frames, and a hidden tab pauses the game instead of jumping ahead.
- **Sound** is synthesised with the Web Audio API, so there are no audio files to download, and it can be muted.
- **Touch, mouse and keyboard** all work. It respects Reduce Motion, and phones get a small vibration on hits and misses.

## Run locally

```bash
python3 -m http.server 8000      # then open http://localhost:8000
node tests/levels.test.js        # run the tests
```

## Author

**Manjil Khatiwada** · [portfolio](https://manjilkhatiwada.vercel.app) · [github.com/Manjil100](https://github.com/Manjil100)

## Licence

[MIT](LICENSE)
