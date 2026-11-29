import { system, world } from "@minecraft/server";

const WAND = "family:christmas_wand";
const LOG = "minecraft:spruce_log";
const LEAVES = "minecraft:spruce_leaves";
const LIGHT = "minecraft:glowstone";
const STAR = "minecraft:gold_block";
const PRESENTS = ["minecraft:red_wool", "minecraft:white_wool", "minecraft:lime_wool", "minecraft:blue_wool"];
const COOLDOWN = 20; // ticks between trees per player (20 ticks = 1 second)
const LAYER_TICKS = 3; // a tree grows one layer every 3 ticks
const MAX_GROWING = 3; // trees growing at once, for everyone together
const PER_STEP = 12; // blocks placed per step: a wide layer goes in a few steps

const TRUNK_HEIGHT = 7;
/** Leaf layers from the bottom: [y, reach] (reach = how far out the layer goes along each axis). */
const TIERS = [[2, 3], [3, 3], [4, 2], [5, 2], [6, 1], [7, 0]];

/** Every other leaf on the outside of a tier that sits at this spot is a light, in a fixed pattern. */
const isLight = (x, y, z) => (x * 3 + z * 5 + y) % 7 === 0 && (Math.abs(x) + Math.abs(z)) > 1;

/** The tree, step by step from the bottom: [x, y, z, type] offsets from the block above the clicked one. */
const STEPS = [];
for (let y = 0; y < TRUNK_HEIGHT; y++) STEPS.push([[0, y, 0, LOG]]);
// Presents at the foot of the tree.
STEPS.push(PRESENTS.map((type, i) => [i % 2 ? -2 : 2, 0, i < 2 ? 0 : 1 + (i % 2), type]));
for (const [y, reach] of TIERS) {
  const layer = [];
  for (let x = -reach; x <= reach; x++) {
    for (let z = -reach; z <= reach; z++) {
      if (x === 0 && z === 0 && y < TRUNK_HEIGHT) continue; // the trunk
      if (Math.abs(x) + Math.abs(z) > reach + 1) continue; // rounded corners
      layer.push([x, y, z, isLight(x, y, z) ? LIGHT : LEAVES]);
    }
  }
  for (let i = 0; i < layer.length; i += PER_STEP) STEPS.push(layer.slice(i, i + PER_STEP));
}
STEPS.push([[0, TRUNK_HEIGHT + 1, 0, STAR]]);

/** @type {{ dimension: import("@minecraft/server").Dimension, base: import("@minecraft/server").Vector3, step: number }[]} */
const growing = [];
/** @type {Map<string, number>} player id → tick they may grow another tree */
const nextGrow = new Map();
let ticker;

/** Puts one step of the tree in place, only where there's air, so it never breaks a build. */
function growStep(job) {
  const { dimension, base } = job;
  for (const [x, y, z, type] of STEPS[job.step]) {
    try {
      const block = dimension.getBlock({ x: base.x + x, y: base.y + y, z: base.z + z });
      if (block?.isAir) block.setType(type);
    } catch {
      // outside the world or not loaded
    }
  }
  job.step++;
}

function tick() {
  for (let i = growing.length - 1; i >= 0; i--) {
    const job = growing[i];
    growStep(job);
    if (job.step >= STEPS.length) {
      growing.splice(i, 1);
      try {
        const top = { x: job.base.x + 0.5, y: job.base.y + TRUNK_HEIGHT + 2, z: job.base.z + 0.5 };
        job.dimension.playSound("random.levelup", top, { pitch: 1.2 });
        job.dimension.spawnParticle("minecraft:totem_particle", top);
      } catch {
        // decoration only
      }
    }
  }
  if (!growing.length) {
    system.clearRun(ticker);
    ticker = undefined;
  }
}

/** @param {import("@minecraft/server").Player} player @param {import("@minecraft/server").Block} block */
function grow(player, block) {
  if (growing.length >= MAX_GROWING) return;
  growing.push({ dimension: block.dimension, base: { x: block.x, y: block.y + 1, z: block.z }, step: 0 });
  ticker ??= system.runInterval(tick, LAYER_TICKS);
  try {
    player.dimension.playSound("item.bone_meal.use", block.location);
  } catch {
    // decoration only
  }
}

// Right-click the ground with the wand: a Christmas tree grows on top of that block.
world.beforeEvents.playerInteractWithBlock.subscribe(({ player, block, itemStack }) => {
  if (!player || itemStack?.typeId !== WAND) return; // NPCs come through as undefined
  if (system.currentTick < (nextGrow.get(player.id) ?? 0)) return;
  nextGrow.set(player.id, system.currentTick + COOLDOWN);
  system.run(() => {
    if (block.isValid) grow(player, block);
  }); // a before event can't change the world
});

world.afterEvents.playerLeave.subscribe(({ playerId }) => nextGrow.delete(playerId));
