// Played by simulated players on the test server: mc test mushroom-wand
import { Direction } from "@minecraft/server";

const typeAt = (t, x, y, z) => t.dimension.getBlock(t.at(x, y, z))?.typeId;

/** A player with the wand right-clicks the top of a stone block 3 blocks ahead. */
async function useWand(t, name = "Gardener") {
  t.place("minecraft:stone", 0, 0, 3);
  const player = t.player(name);
  t.hold(player, "family:mushroom_wand");
  await t.wait(5);
  player.lookAtBlock(t.at(0, 0, 3));
  t.assert(player.useItemInSlotOnBlock(0, t.at(0, 0, 3), Direction.Up), "Couldn't use the wand on the stone");
  return player;
}

export async function theWandGrowsAGiantMushroom(t) {
  await useWand(t);
  await t.until(() => typeAt(t, 0, 1, 3) === "minecraft:mushroom_stem", "No mushroom stem grew on the stone");
  // The cap is red and wide, high above the ground.
  await t.until(() => typeAt(t, 0, 7, 3) === "minecraft:red_mushroom_block", "The mushroom got no cap on top of its stem", 200);
  await t.until(() => typeAt(t, 3, 7, 3) === "minecraft:red_mushroom_block", "The mushroom's cap isn't wide", 200);
  t.assert(typeAt(t, 3, 5, 3) === "minecraft:red_mushroom_block", "The mushroom's cap has no rim hanging down");
}

export async function theMushroomDoesNotBreakABuild(t) {
  t.place("minecraft:gold_block", 2, 7, 3);
  await useWand(t);
  await t.until(() => typeAt(t, -2, 7, 3) === "minecraft:red_mushroom_block", "The mushroom got no cap", 200);
  t.assert(typeAt(t, 2, 7, 3) === "minecraft:gold_block", "The mushroom grew over a gold block that was in the way");
}

export async function otherItemsGrowNothing(t) {
  t.place("minecraft:stone", 0, 0, 3);
  const player = t.player("Gardener");
  t.hold(player, "minecraft:stick");
  await t.wait(5);
  player.lookAtBlock(t.at(0, 0, 3));
  player.useItemInSlotOnBlock(0, t.at(0, 0, 3), Direction.Up);
  await t.wait(40);
  t.assert(typeAt(t, 0, 1, 3) !== "minecraft:mushroom_stem", "A stick grew a mushroom");
}
