import { BlockPermutation, ItemStack, system, world } from "@minecraft/server";

const WAND = "family:rail_wand";
const COOLDOWN = 5; // ticks between pieces of track per player: holding the button builds about 4 a second
const RAIL = "minecraft:rail";
const POWERED_RAIL = "minecraft:golden_rail";

// The mode says what a piece of track is made of, and it is the item in your hand: each mode is its own wand with its own picture
// (plain: a stone block and a rail; red tip: a redstone block and a powered rail, which pushes the cart on, uphill too).
// Sneak and use the wand in the air to swap it for the next one, like the Fill Bucket.
const MODES = ["rail", "powered"];
const WANDS = { rail: WAND, powered: "family:rail_wand_powered" };
/** @type {Record<string, string>} item id → mode */
const MODE_OF = Object.fromEntries(Object.entries(WANDS).map(([mode, id]) => [id, mode]));
const LABEL = { rail: "Rail", powered: "Powered rail" };
const ABOUT = { rail: "a stone block and a rail", powered: "a redstone block and a powered rail" };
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
/** @type {Map<string, number>} player id → tick of their last click on a block (the use in the air that follows it is not a mode change) */
const lastClick = new Map();

const say = (player, text) => {
  try {
    player.onScreenDisplay.setActionBar(text);
  } catch {
    // simulated players have no screen
  }
};

/** The side you are looking towards. @param {import("@minecraft/server").Vector3} view */
const facing = (view) => (Math.abs(view.x) > Math.abs(view.z) ? (view.x > 0 ? "east" : "west") : view.z > 0 ? "south" : "north");

/** Lays a rail of `type` (the block's own if left out) in a shape (rail_direction). */
const setRail = (block, railDirection, type = block.typeId) =>
  block.setPermutation(BlockPermutation.resolve(type, type === POWERED_RAIL ? { rail_direction: railDirection, rail_data_bit: true } : { rail_direction: railDirection }));

/** Swaps the wand in the player's hand for the next mode's. @param {import("@minecraft/server").Player} player @param {string} mode the mode it is in now */
function nextMode(player, mode) {
  const next = MODES[(MODES.indexOf(mode) + 1) % MODES.length];
  player.getComponent("minecraft:inventory")?.container?.setItem(player.selectedSlotIndex, new ItemStack(WANDS[next], 1));
  say(player, `§bRail Wand mode: §f${LABEL[next]} §7(${ABOUT[next]})`);
}

/** One more piece of track from the tip: a stone block with a rail on top, one step ahead, up or down. */
function extend(player, tip, dir, step, mode) {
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
  // A powered rail only gets its power from the redstone block we put under it, so it is a plain rail where the ground was already there.
  const under = dimension.getBlock({ x: at.x, y: at.y - 1, z: at.z });
  const fresh = Boolean(under && (under.isAir || under.isLiquid));
  const powered = mode === "powered" && fresh;
  if (under && fresh) under.setType(powered ? "minecraft:redstone_block" : "minecraft:stone");

  const goes = DIRS[dir];
  const newTurning = tip.dir && tip.dir !== dir;
  if (step === 1) setRail(tipBlock, goes.up); // the rail before a climb leans up towards the next one
  else if (newTurning) setRail(tipBlock, curveOf(DIRS[tip.dir].opposite, dir), RAIL); // powered rails can't curve
  else if (!tip.dir) setRail(tipBlock, goes.axis);
  // A drop: the new rail is the low one and leans up towards the old one. Otherwise it lies flat.
  setRail(next, step === -1 ? DIRS[goes.opposite].up : goes.axis, powered ? POWERED_RAIL : RAIL);

  tips.set(player.id, { dimension, ...at, dir, lastDown: step === -1 });
  try {
    dimension.playSound("dig.stone", { x: at.x + 0.5, y: at.y, z: at.z + 0.5 }, { pitch: 1.2 });
  } catch {
    // decoration only
  }
}

/** @param {import("@minecraft/server").Player} player @param {import("@minecraft/server").Block} [block] the block clicked, if any */
function build(player, block, mode) {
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
    if (!isRail) setRail(start, DIRS[dir].axis, RAIL);
    tips.set(player.id, { dimension: start.dimension, x: start.x, y: start.y, z: start.z, dir: undefined, lastDown: false });
    return extend(player, tips.get(player.id), dir, step, mode);
  }
  const tip = tips.get(player.id);
  if (!tip) return say(player, "§eRight-click a block to start the track");
  if (tip.dimension.id !== player.dimension.id) return say(player, "§eRight-click a block to start a new track here");
  extend(player, tip, dir, step, mode);
}

world.beforeEvents.playerInteractWithBlock.subscribe(({ player, block, itemStack }) => {
  const mode = itemStack ? MODE_OF[itemStack.typeId] : undefined;
  if (!player || !mode) return; // NPCs come through as undefined
  lastClick.set(player.id, system.currentTick);
  system.run(() => {
    if (player.isValid && block.isValid) build(player, block, mode);
  }); // a before event can't change the world
});

// Use it in the air: sneaking changes the mode, otherwise it goes on with the track.
world.afterEvents.itemUse.subscribe(({ source: player, itemStack }) => {
  const mode = itemStack ? MODE_OF[itemStack.typeId] : undefined;
  if (!player || !mode) return;
  if (system.currentTick === lastClick.get(player.id)) return; // that was the click on a block
  if (player.isSneaking) return nextMode(player, mode);
  system.run(() => {
    if (player.isValid) build(player, undefined, mode);
  });
});

world.afterEvents.playerLeave.subscribe(({ playerId }) => {
  nextBuild.delete(playerId);
  lastClick.delete(playerId);
  tips.delete(playerId);
});
