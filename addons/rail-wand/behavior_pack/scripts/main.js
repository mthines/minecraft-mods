import { BlockPermutation, system, world } from "@minecraft/server";

const WAND = "family:rail_wand";
const COOLDOWN = 5; // ticks between pieces of track per player: holding the button builds about 4 a second
const RAIL = "minecraft:rail";
const SUPPORT = "minecraft:stone";
const STEEP = 0.3; // how far up or down you must look (view direction y, 0.3 is about 17°) for the track to climb or drop

/** The four ways a track can go. `name` is how the rail block states call that side. */
const DIRS = {
  north: { x: 0, z: -1, name: "north", opposite: "south", axis: 0, up: 4 },
  south: { x: 0, z: 1, name: "south", opposite: "north", axis: 0, up: 5 },
  east: { x: 1, z: 0, name: "east", opposite: "west", axis: 1, up: 2 },
  west: { x: -1, z: 0, name: "west", opposite: "east", axis: 1, up: 3 },
};
/** rail_direction for a rail that curves between two sides. */
const CURVES = { "east,south": 6, "south,west": 7, "north,west": 8, "east,north": 9 };
const curveOf = (a, b) => CURVES[[a, b].sort().join(",")];

/** @typedef {{ dimension: import("@minecraft/server").Dimension, x: number, y: number, z: number, dir?: keyof typeof DIRS, lastDown: boolean }} Tip */
/** The end of each player's track: where the next piece goes on from. @type {Map<string, Tip>} */
const tips = new Map();
/** @type {Map<string, number>} player id → tick they may build again */
const nextBuild = new Map();

const say = (player, text) => {
  try {
    player.onScreenDisplay.setActionBar(text);
  } catch {
    // simulated players have no screen
  }
};

/** The side you are looking towards. @param {import("@minecraft/server").Vector3} view */
const facing = (view) => (Math.abs(view.x) > Math.abs(view.z) ? (view.x > 0 ? "east" : "west") : view.z > 0 ? "south" : "north");

const setRail = (block, railDirection) => block.setPermutation(BlockPermutation.resolve(RAIL, { rail_direction: railDirection }));

/** One more piece of track from the tip: a stone block with a rail on top, one step ahead, up or down. */
function extend(player, tip, dir, step) {
  const { dimension } = tip;
  const d = DIRS[dir];
  if (tip.dir && DIRS[tip.dir].opposite === dir) return say(player, "§eThe track goes the other way: look where it's going");
  // A rail that slopes down can't turn or climb straight away: it needs a flat piece first.
  const turning = tip.dir && tip.dir !== dir;
  if (tip.lastDown && (turning || step === 1)) {
    dir = tip.dir;
    step = 0;
  }
  if (turning && dir !== tip.dir) step = 0; // a curve lies flat
  const { x: dx, z: dz } = DIRS[dir];
  const at = { x: tip.x + dx, y: tip.y + step, z: tip.z + dz };
  const next = dimension.getBlock(at);
  const tipBlock = dimension.getBlock(tip);
  if (!next || !tipBlock) return;
  if (!next.isAir) return say(player, "§eSomething is in the way");
  // The stone under the new rail, only where nothing is built yet.
  const under = dimension.getBlock({ x: at.x, y: at.y - 1, z: at.z });
  if (under && (under.isAir || under.isLiquid)) under.setType(SUPPORT);

  const goes = DIRS[dir];
  const newTurning = tip.dir && tip.dir !== dir;
  if (step === 1) setRail(tipBlock, goes.up); // the rail before a climb leans up towards the next one
  else if (newTurning) setRail(tipBlock, curveOf(DIRS[tip.dir].opposite, dir));
  else if (!tip.dir) setRail(tipBlock, goes.axis);
  // A drop: the new rail is the low one and leans up towards the old one. Otherwise it lies flat.
  setRail(next, step === -1 ? DIRS[goes.opposite].up : goes.axis);

  tips.set(player.id, { dimension, ...at, dir, lastDown: step === -1 });
  try {
    dimension.playSound("dig.stone", { x: at.x + 0.5, y: at.y, z: at.z + 0.5 }, { pitch: 1.2 });
  } catch {
    // decoration only
  }
}

/** @param {import("@minecraft/server").Player} player @param {import("@minecraft/server").Block} [block] the block clicked, if any */
function build(player, block) {
  if (system.currentTick < (nextBuild.get(player.id) ?? 0)) return;
  nextBuild.set(player.id, system.currentTick + COOLDOWN);
  const view = player.getViewDirection();
  const dir = facing(view);
  const step = view.y > STEEP ? 1 : view.y < -STEEP ? -1 : 0;
  if (block) {
    // Clicking a block starts a new track on top of it, or goes on from a rail that lies flat.
    const isRail = block.typeId === RAIL;
    const start = isRail ? block : block.above();
    if (!start || (!isRail && !start.isAir)) return say(player, "§eNo room for a rail there");
    if (isRail && block.permutation.getState("rail_direction") > 1) return say(player, "§eClick a straight rail to go on from it");
    if (!isRail) setRail(start, DIRS[dir].axis);
    tips.set(player.id, { dimension: start.dimension, x: start.x, y: start.y, z: start.z, dir: undefined, lastDown: false });
    return extend(player, tips.get(player.id), dir, step);
  }
  const tip = tips.get(player.id);
  if (!tip) return say(player, "§eRight-click a block to start the track");
  if (tip.dimension.id !== player.dimension.id) return say(player, "§eRight-click a block to start a new track here");
  extend(player, tip, dir, step);
}

world.beforeEvents.playerInteractWithBlock.subscribe(({ player, block, itemStack }) => {
  if (!player || itemStack?.typeId !== WAND) return; // NPCs come through as undefined
  system.run(() => {
    if (player.isValid && block.isValid) build(player, block);
  }); // a before event can't change the world
});

world.afterEvents.itemUse.subscribe(({ source: player, itemStack }) => {
  if (!player || itemStack?.typeId !== WAND) return;
  system.run(() => {
    if (player.isValid) build(player);
  }); // queued after a click on a block, which builds first and holds this one back with the cooldown
});

world.afterEvents.playerLeave.subscribe(({ playerId }) => {
  nextBuild.delete(playerId);
  tips.delete(playerId);
});
