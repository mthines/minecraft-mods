import { system, world } from "@minecraft/server";

const WAND = "family:mushroom_wand";
const STEM = "minecraft:mushroom_stem";
const CAP = "minecraft:red_mushroom_block";
const COOLDOWN = 20; // ticks between mushrooms per player (20 ticks = 1 second)
const LAYER_TICKS = 3; // a mushroom grows one layer every 3 ticks
const MAX_GROWING = 3; // mushrooms growing at once, for everyone together: at most 3 × 21 blocks a step

const STEM_HEIGHT = 6;
/** The giant mushroom, layer by layer from the bottom: [x, y, z] offsets from the block above the clicked one. */
const LAYERS = [];
for (let y = 0; y < STEM_HEIGHT; y++) LAYERS.push([[0, y, 0, STEM]]);
// A skirt around the top of the stem, then a wide round cap.
const skirt = [];
const cap = [];
for (let x = -3; x <= 3; x++) {
  for (let z = -3; z <= 3; z++) {
    const corner = Math.abs(x) === 3 && Math.abs(z) === 3;
    if (!corner && (Math.abs(x) === 3 || Math.abs(z) === 3)) skirt.push([x, STEM_HEIGHT - 2, z, CAP]);
    if (Math.abs(x) + Math.abs(z) <= 4) cap.push([x, STEM_HEIGHT, z, CAP]);
  }
}
LAYERS[STEM_HEIGHT - 2].push(...skirt);
// The cap is big, so it goes in a few steps of at most PER_STEP blocks.
const PER_STEP = 12;
for (let i = 0; i < cap.length; i += PER_STEP) LAYERS.push(cap.slice(i, i + PER_STEP));

/** @type {{ dimension: import("@minecraft/server").Dimension, base: import("@minecraft/server").Vector3, layer: number }[]} */
const growing = [];
/** @type {Map<string, number>} player id → tick they may grow another mushroom */
const nextGrow = new Map();
let ticker;

/** Puts one layer of the mushroom in place, only where there's air, so it never breaks a build. */
function growLayer(job) {
  const { dimension, base } = job;
  for (const [x, y, z, type] of LAYERS[job.layer]) {
    try {
      const block = dimension.getBlock({ x: base.x + x, y: base.y + y, z: base.z + z });
      if (block?.isAir) block.setType(type);
    } catch {
      // outside the world or not loaded
    }
  }
  job.layer++;
}

function tick() {
  for (let i = growing.length - 1; i >= 0; i--) {
    const job = growing[i];
    growLayer(job);
    if (job.layer >= LAYERS.length) {
      growing.splice(i, 1);
      try {
        const top = { x: job.base.x + 0.5, y: job.base.y + STEM_HEIGHT + 1, z: job.base.z + 0.5 };
        job.dimension.playSound("random.pop", top, { pitch: 0.6 });
        job.dimension.spawnParticle("minecraft:huge_explosion_emitter", top);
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
  growing.push({ dimension: block.dimension, base: { x: block.x, y: block.y + 1, z: block.z }, layer: 0 });
  ticker ??= system.runInterval(tick, LAYER_TICKS);
  try {
    player.dimension.playSound("item.bone_meal.use", block.location);
  } catch {
    // decoration only
  }
}

// Right-click the ground with the wand: a giant mushroom grows on top of that block.
world.beforeEvents.playerInteractWithBlock.subscribe(({ player, block, itemStack }) => {
  if (!player || itemStack?.typeId !== WAND) return; // NPCs come through as undefined
  if (system.currentTick < (nextGrow.get(player.id) ?? 0)) return;
  nextGrow.set(player.id, system.currentTick + COOLDOWN);
  system.run(() => {
    if (block.isValid) grow(player, block);
  }); // a before event can't change the world
});

world.afterEvents.playerLeave.subscribe(({ playerId }) => nextGrow.delete(playerId));
