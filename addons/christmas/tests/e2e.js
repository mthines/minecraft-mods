// Played by simulated players on the test server: mc test christmas
import { Direction } from "@minecraft/server";

const typeAt = (t, x, y, z) => t.dimension.getBlock(t.at(x, y, z))?.typeId;
const isLeafy = (type) => type === "minecraft:spruce_leaves" || type === "minecraft:glowstone";

/** A player with the wand right-clicks the top of a stone block 3 blocks ahead. */
async function useWand(t, name = "Santa") {
  t.place("minecraft:stone", 0, 0, 3);
  const player = t.player(name);
  t.hold(player, "family:christmas_wand");
  await t.wait(5);
  player.lookAtBlock(t.at(0, 0, 3));
  t.assert(player.useItemInSlotOnBlock(0, t.at(0, 0, 3), Direction.Up), "Couldn't use the wand on the stone");
  return player;
}

export async function theWandGrowsADecoratedTree(t) {
  await useWand(t);
  await t.until(() => typeAt(t, 0, 1, 3) === "minecraft:spruce_log", "No trunk grew on the stone");
  await t.until(() => isLeafy(typeAt(t, 3, 3, 3)), "The tree's bottom branches are missing", 300);
  await t.until(() => typeAt(t, 0, 9, 3) === "minecraft:gold_block", "The tree has no golden star on top", 300);
  t.assert(isLeafy(typeAt(t, 0, 8, 3)), "The tree has no green tip under the star");
  t.assert(typeAt(t, 2, 1, 3) === "minecraft:red_wool", "There's no present at the foot of the tree");
}

export async function theTreeHasLights(t) {
  await useWand(t);
  await t.until(() => typeAt(t, 0, 9, 3) === "minecraft:gold_block", "The tree didn't finish growing", 300);
  let lights = 0;
  for (let x = -3; x <= 3; x++) for (let y = 3; y <= 8; y++) for (let z = 0; z <= 6; z++) if (typeAt(t, x, y, z) === "minecraft:glowstone") lights++;
  t.assert(lights > 0, "The tree has no lights");
}

export async function theTreeDoesNotBreakABuild(t) {
  t.place("minecraft:diamond_block", 2, 3, 3);
  await useWand(t);
  await t.until(() => typeAt(t, 0, 9, 3) === "minecraft:gold_block", "The tree didn't finish growing", 300);
  t.assert(typeAt(t, 2, 3, 3) === "minecraft:diamond_block", "The tree grew over a diamond block that was in the way");
}

export async function otherItemsGrowNothing(t) {
  t.place("minecraft:stone", 0, 0, 3);
  const player = t.player("Santa");
  t.hold(player, "minecraft:stick");
  await t.wait(5);
  player.lookAtBlock(t.at(0, 0, 3));
  player.useItemInSlotOnBlock(0, t.at(0, 0, 3), Direction.Up);
  await t.wait(40);
  t.assert(typeAt(t, 0, 1, 3) !== "minecraft:spruce_log", "A stick grew a tree");
}
