// The half second's rule: how the clock counts drawn frames, what starts a button anew and what
// doesn't, which presses count, and, over thousands of random orders of moves, frames, gaps and
// presses, that a button is ready and a press counts only as the rule said simply allows.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { LONGEST_FRAME, SLACK, Standing, STANDS } from "../../src/components/standing.ts";
import type { Place, Point, Press, Seen } from "../../src/components/standing.ts";

const FRAME = 20;
const NO_SCROLL: Point = { x: 0, y: 0 };

const at = (y: number, scrolled = NO_SCROLL, isFocused = false): Seen => {
  const place: Place = { x: 0, y, width: 100, height: 30 };
  return { place, scrolled, areas: [place], isFocused };
};

class World {
  standing = new Standing<string>();
  now = 1000;
  seen = new Map<string, Seen>();

  constructor(...names: string[]) {
    for (const [index, name] of names.entries()) {
      this.standing.hold(name, name);
      this.seen.set(name, at(index * 200));
    }
  }

  frame(after = FRAME): void {
    this.now += after;
    this.standing.frame(this.now, this.seen);
    for (const [name, seen] of this.seen) this.seen.set(name, { ...seen, scrolled: NO_SCROLL });
  }

  stand(ms = STANDS): void {
    this.frame(0);
    for (let stood = 0; stood < ms; stood += FRAME) this.frame();
  }

  put(name: string, seen: Seen | undefined): void {
    if (seen) this.seen.set(name, seen);
    else this.seen.delete(name);
  }

  look(): void {
    this.standing.look(this.seen);
  }

  begin(on: string | undefined, press: Partial<Press<string>> = {}): void {
    this.look();
    this.standing.begin({ by: "pointer", on, time: this.now, ...press });
    this.look();
  }

  end(on: string | undefined, by: Press<string>["by"] = "pointer"): boolean {
    this.look();
    return this.standing.end({ by, on, time: this.now });
  }

  click(on: string): boolean {
    this.look();
    return this.standing.takesClick(on, this.now);
  }

  isReady(name = "a"): boolean {
    return this.standing.isReady(name);
  }
}

describe("the half second", () => {
  test("is up at its last frame and not at the one before", () => {
    assert.equal(STANDS, 500);
    const world = new World("a");
    world.stand(STANDS - FRAME);
    assert.equal(world.isReady(), false);
    world.frame();
    assert.equal(world.isReady(), true);
  });

  test("counts a gap as a tenth of a second at most", () => {
    assert.equal(LONGEST_FRAME, 100);
    const world = new World("a");
    world.frame();
    for (let gaps = 1; gaps < STANDS / LONGEST_FRAME; gaps += 1) {
      world.frame(10_000);
      assert.equal(world.isReady(), false);
    }
    world.frame(10_000);
    assert.equal(world.isReady(), true);
  });

  test("counts nothing for a clock that goes back, nor the way it then makes again", () => {
    const world = new World("a");
    world.stand(STANDS - FRAME);
    world.frame(-300);
    world.frame(300);
    assert.equal(world.isReady(), false);
    world.frame();
    assert.equal(world.isReady(), true);
  });

  test("starts anew when the button moves, is resized, goes, or means something else", () => {
    const changes: Record<string, (world: World) => void> = {
      moved: (world) => world.put("a", at(5)),
      resized: (world) =>
        world.put("a", { ...at(0), place: { x: 0, y: 0, width: 110, height: 30 } }),
      covered: (world) => {
        world.put("a", undefined);
        world.frame();
        world.put("a", at(0));
      },
      other: (world) => world.standing.hold("a", "approve and send all"),
      hidden: (world) => world.standing.restart(),
    };
    for (const [name, change] of Object.entries(changes)) {
      const world = new World("a");
      world.stand();
      change(world);
      world.look();
      assert.equal(world.isReady(), false, name);
      world.stand(STANDS - FRAME);
      assert.equal(world.isReady(), false, name);
      world.frame();
      assert.equal(world.isReady(), true, name);
    }
  });

  test("goes on while the button means the same", () => {
    const world = new World("a");
    world.stand();
    world.standing.hold("a", "a");
    assert.equal(world.isReady(), true);
  });

  test("starts anew by a drift that no two frames show", () => {
    const world = new World("a");
    world.stand();
    for (let y = 0; y <= SLACK + 0.2; y += 0.2) {
      world.put("a", at(y));
      world.frame();
    }
    assert.equal(world.isReady(), false);
  });

  test("goes on through the person's own scrolling, but not through more than that", () => {
    const world = new World("a");
    world.stand();
    for (let y = -7; y >= -70; y -= 7) {
      world.put("a", at(y, { x: 0, y: -7 }));
      world.frame();
    }
    assert.equal(world.isReady(), true);
    world.put("a", at(-80, { x: 0, y: -7 }));
    world.frame();
    assert.equal(world.isReady(), false);
  });

  test("goes on where the person moved it, for two frames, whole and as large", () => {
    const world = new World("a");
    world.stand();
    world.standing.movedByPerson();
    world.put("a", at(90));
    world.frame();
    world.put("a", at(40));
    world.frame();
    assert.equal(world.isReady(), true);
    world.put("a", at(90));
    world.frame();
    assert.equal(world.isReady(), false);
  });
});

describe("a press", () => {
  test("counts once, begun and ended on one ready button", () => {
    const world = new World("a", "b");
    world.stand();
    world.begin("a");
    assert.equal(world.end("a"), true);
    assert.equal(world.click("a"), true);
    assert.equal(world.click("a"), false);
  });

  test("doesn't count when it began elsewhere, too soon, or ended elsewhere", () => {
    for (const [from, to] of [
      [undefined, "a"],
      ["b", "a"],
      ["a", undefined],
    ]) {
      const world = new World("a", "b");
      world.stand();
      world.begin(from);
      assert.equal(world.end(to), false);
      assert.equal(world.click("a"), false);
    }
    const world = new World("a");
    world.stand(STANDS - FRAME);
    world.begin("a");
    world.stand();
    assert.equal(world.end("a"), false);
    assert.equal(world.click("a"), false);
  });

  test("doesn't count when the button came to mean something else beneath it", () => {
    const world = new World("a");
    world.stand();
    world.begin("a");
    world.standing.hold("a", "other");
    world.stand();
    assert.equal(world.isReady(), true);
    assert.equal(world.end("a"), false);
  });

  test("doesn't count when it was made before the button was ready, and heard later", () => {
    const world = new World("a");
    world.stand();
    world.begin("a", { time: world.now - FRAME });
    assert.equal(world.end("a"), false);
  });

  test("doesn't count by a held key, nor by a key with a modifier", () => {
    const world = new World("a");
    world.stand();
    world.begin("a", { by: "Enter" });
    world.standing.repeat("Enter");
    assert.equal(world.end("a", "Enter"), false);
    world.begin("a", { by: "Enter", isOther: true });
    assert.equal(world.end("a", "Enter"), false);
    world.begin("a", { by: " " });
    assert.equal(world.end("a", " "), true);
  });

  test("holds back a button that the person's own change brings beneath the pointer", () => {
    const world = new World("a", "b");
    world.stand();
    world.standing.movedByPerson();
    world.begin("a", { at: { x: 50, y: 15, slop: 4 } });
    world.end("a");
    world.click("a");
    world.put("a", undefined);
    world.put("b", at(0));
    world.frame();
    assert.equal(world.isReady("b"), false);
    world.begin("b", { at: { x: 50, y: 15, slop: 4 } });
    assert.equal(world.end("b"), false);
    world.stand();
    assert.equal(world.isReady("b"), true);
  });

  test("holds back a button that the focus was put on, but not one that the person went to", () => {
    for (const isPersons of [false, true]) {
      const world = new World("a", "b");
      world.stand();
      world.begin("a", { by: "Enter" });
      world.end("a", "Enter");
      if (isPersons) world.standing.movesFocus();
      world.put("b", at(200, NO_SCROLL, true));
      world.frame();
      world.begin("b", { by: "Enter" });
      assert.equal(world.end("b", "Enter"), isPersons);
    }
  });

  test("a click with none before it counts once the button is ready", () => {
    const world = new World("a");
    world.stand(STANDS - FRAME);
    assert.equal(world.click("a"), false);
    world.frame();
    assert.equal(world.click("a"), true);
  });

  test("a click with none before it counts again a while after another press", () => {
    const world = new World("a");
    world.stand();
    world.begin(undefined);
    world.end(undefined);
    assert.equal(world.click("a"), false);
    for (let frames = 0; frames < 60; frames += 1) world.frame();
    assert.equal(world.click("a"), true);
  });
});

function randomOf(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

interface Told {
  counted: number;
  y: number;
  byHand: number;
  isSeen: boolean;
  means: number;
  touched: number;
}

class Said {
  frames: Told[] = [];
  y = 0;
  byHand = 0;
  isSeen = true;
  means = 0;
  touched = 0;

  drawn(counted: number): void {
    const { y, byHand, isSeen, means, touched } = this;
    this.frames.push({ counted, y, byHand, isSeen, means, touched });
  }

  over(ms: number): Told[] | undefined {
    let sum = 0;
    for (let index = this.frames.length - 1; index > 0; index -= 1) {
      sum += this.frames[index].counted;
      if (sum >= ms) return this.frames.slice(index - 1);
    }
    return undefined;
  }

  mayBeReady(): boolean {
    const own = [...(this.over(STANDS) ?? []), { ...this, counted: 0 }];
    if (own.length === 1) return false;
    const places = own.map(({ y, byHand }) => y - byHand);
    return (
      own.every(({ isSeen, means }) => isSeen && means === this.means) &&
      Math.max(...places) - Math.min(...places) <= 2 * SLACK + 1e-6
    );
  }

  mustBeReady(): boolean {
    const own = this.over(STANDS + LONGEST_FRAME);
    return own?.every(({ touched, isSeen }) => isSeen && touched === this.touched) ?? false;
  }
}

test("in any order, a button is ready and a press counts only as the rule says", () => {
  const NAMES = ["a", "b"];
  let readied = 0;
  let counted = 0;
  let refused = 0;
  for (let seed = 1; seed <= 4000; seed += 1) {
    const random = randomOf(seed);
    const pick = (most: number) => Math.floor(random() * most);
    const world = new World();
    const said = new Map(NAMES.map((name) => [name, new Said()]));
    let begun: { on: string | undefined; means: number; wasAllowed: boolean } | undefined;
    const place = (name: string, scrolled = 0) => {
      const own = said.get(name)!;
      const before = world.seen.get(name)?.scrolled.y ?? 0;
      world.put(name, own.isSeen ? at(own.y, { x: 0, y: before + scrolled }) : undefined);
    };
    for (const [index, name] of NAMES.entries()) {
      said.get(name)!.y = index * 5000;
      world.standing.hold(name, "0");
      place(name);
    }
    for (let step = 0; step < 60; step += 1) {
      const name = NAMES[pick(2)];
      const own = said.get(name)!;
      const what = pick(16);
      if (what < 8) {
        const gap = pick(6) === 0 ? pick(3000) - 500 : 16;
        for (let frames = what < 5 ? 1 + pick(40) : 1; frames > 0; frames -= 1) {
          const last = world.now;
          world.frame(Math.max(gap, 0));
          const counts = Math.min(world.now - last, LONGEST_FRAME);
          for (const it of NAMES) said.get(it)!.drawn(counts);
        }
      } else if (what === 8) {
        own.y += pick(2) === 0 ? 0.4 : 40;
        own.touched += 1;
        place(name);
      } else if (what === 9) {
        const by = pick(61) - 30;
        for (const it of NAMES) {
          said.get(it)!.y += by;
          said.get(it)!.byHand += by;
          place(it, by);
        }
        world.look();
        for (const it of NAMES)
          world.put(it, said.get(it)!.isSeen ? at(said.get(it)!.y) : undefined);
      } else if (what === 10) {
        own.isSeen = !own.isSeen;
        own.touched += 1;
        place(name);
      } else if (what === 11) {
        own.means += 1;
        own.touched += 1;
        world.standing.hold(name, String(own.means));
      } else if (what === 12 || what === 13) {
        const on = pick(4) === 0 ? undefined : name;
        world.begin(on);
        begun = { on, means: own.means, wasAllowed: on !== undefined && own.mayBeReady() };
      } else if (begun) {
        const counts = world.end(name) && world.click(name);
        if (counts) {
          counted += 1;
          assert.equal(begun.on, name, `seed ${seed}: it began elsewhere`);
          assert.ok(begun.wasAllowed, `seed ${seed}: it began too soon`);
          assert.equal(begun.means, own.means, `seed ${seed}: it began on another meaning`);
        } else {
          refused += 1;
        }
        begun = undefined;
      }
      world.look();
      for (const it of NAMES) {
        const its = said.get(it)!;
        if (world.isReady(it)) {
          readied += 1;
          assert.ok(its.mayBeReady(), `seed ${seed}, step ${step}: ${it} is ready too soon`);
        } else {
          assert.ok(!its.mustBeReady(), `seed ${seed}, step ${step}: ${it} isn't ready yet`);
        }
      }
    }
  }
  assert.ok(readied > 1000 && counted > 100 && refused > 100, `${readied} ${counted} ${refused}`);
});
