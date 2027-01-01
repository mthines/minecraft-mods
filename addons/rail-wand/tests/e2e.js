// Played by simulated players on the test server: mc test rail-wand
import { Direction } from "@minecraft/server";

const block = (t, x, y, z) => t.dimension.getBlock(t.at(x, y, z));
const typeAt = (t, x, y, z) => block(t, x, y, z)?.typeId;
const shape = (t, x, y, z) => block(t, x, y, z)?.permutation.getState("rail_direction");
const SOUTH = 0;
const EAST = -90;

/** Look somewhere: yaw 0 is south, -90 east; a negative pitch is up. */
async function look(t, player, yaw, pitch) {
  const [yawRad, pitchRad] = [(yaw * Math.PI) / 180, (pitch * Math.PI) / 180];
  const { x, y, z } = player.getHeadLocation();
  player.lookAtLocation({ x: x - 10 * Math.sin(yawRad) * Math.cos(pitchRad), y: y - 10 * Math.sin(pitchRad), z: z + 10 * Math.cos(yawRad) * Math.cos(pitchRad) }); // simulated players can't set their pitch
  await t.wait(3);
}

/** Starts a track on a stone block 3 ahead (the first piece goes south), holding the wand. */
async function start(t, name = "Conductor") {
  t.place("minecraft:stone", 0, 0, 3);
  const player = t.player(name);
  t.hold(player, "family:rail_wand");
  await t.wait(5);
  await look(t, player, SOUTH, 0);
  t.assert(player.useItemInSlotOnBlock(0, t.at(0, 0, 3), Direction.Up), "Couldn't use the wand on the stone");
  await t.until(() => typeAt(t, 0, 1, 4) === "minecraft:rail", "No rail was placed after the first click");
  await t.wait(10); // the cooldown
  return player;
}

/** Uses the wand in the air and waits for the cooldown. */
async function more(t, player) {
  player.useItemInSlot(0);
  await t.wait(10);
}

export async function clickingABlockStartsATrackOfStoneAndRail(t) {
  await start(t);
  t.assert(typeAt(t, 0, 1, 3) === "minecraft:rail", "There's no rail on top of the clicked block");
  t.assert(typeAt(t, 0, 0, 4) === "minecraft:stone", "The next rail has no stone block under it");
  t.assert(shape(t, 0, 1, 4) === 0, "The rails should lie north to south when you look south");
}

export async function usingItInTheAirGoesOnAndLooksUpToClimb(t) {
  const player = await start(t);
  await more(t, player);
  t.assert(typeAt(t, 0, 1, 5) === "minecraft:rail" && typeAt(t, 0, 0, 5) === "minecraft:stone", "Using the wand in the air didn't add a piece of track");
  await look(t, player, SOUTH, -40);
  await more(t, player);
  t.assert(typeAt(t, 0, 2, 6) === "minecraft:rail", "Looking up didn't make the track climb a block");
  t.assert(typeAt(t, 0, 1, 6) === "minecraft:stone", "The climbing rail has no stone block under it");
  t.assert(shape(t, 0, 1, 5) === 5, `The rail before a climb should lean up to the south, but its shape is ${shape(t, 0, 1, 5)}`);
}

export async function lookingDownMakesTheTrackDrop(t) {
  const player = await start(t);
  await look(t, player, SOUTH, 40);
  await more(t, player);
  t.assert(typeAt(t, 0, 0, 5) === "minecraft:rail", "Looking down didn't make the track drop a block");
  t.assert(!block(t, 0, -1, 5)?.isAir, "The dropping rail has nothing under it"); // the test floor is already there
  t.assert(shape(t, 0, 0, 5) === 4, `A dropping rail should lean up towards where it came from (north), but its shape is ${shape(t, 0, 0, 5)}`);
}

export async function turningMakesACurve(t) {
  const player = await start(t);
  await look(t, player, EAST, 0);
  await more(t, player);
  t.assert(typeAt(t, 1, 1, 4) === "minecraft:rail", "The track didn't turn east");
  t.assert(shape(t, 0, 1, 4) === 9, `The corner should curve between north and east, but its shape is ${shape(t, 0, 1, 4)}`);
  t.assert(shape(t, 1, 1, 4) === 1, "The rail after the corner should lie east to west");
}

export async function itDoesNotBuildInsideOtherBuilds(t) {
  const player = await start(t);
  t.place("minecraft:gold_block", 0, 1, 5);
  await more(t, player);
  t.assert(typeAt(t, 0, 1, 5) === "minecraft:gold_block", "The wand built over a gold block that was in the way");
}

export async function otherItemsBuildNothing(t) {
  t.place("minecraft:stone", 0, 0, 3);
  const player = t.player("Conductor");
  t.hold(player, "minecraft:stick");
  await t.wait(5);
  player.lookAtBlock(t.at(0, 0, 3));
  player.useItemInSlotOnBlock(0, t.at(0, 0, 3), Direction.Up);
  await t.wait(30);
  t.assert(typeAt(t, 0, 1, 3) !== "minecraft:rail", "A stick laid a rail");
}

/** Sneak and use in the air once: the wand in the hand changes mode. */
async function changeMode(t, player) {
  player.isSneaking = true;
  await t.wait(10);
  t.assert(player.useItemInSlot(0), "Couldn't use the wand in the air");
  await t.wait(10);
  player.isSneaking = false;
}
const held = (player) => player.getComponent("minecraft:inventory").container.getItem(0)?.typeId;

export async function sneakAndUseInTheAirChangesModeAndBuildsNothing(t) {
  const player = await start(t);
  await changeMode(t, player);
  t.assert(held(player) === "family:rail_wand_powered", `Sneak and use should swap in the powered wand, but the player holds ${held(player)}`);
  t.assert(typeAt(t, 0, 1, 5) !== "minecraft:rail", "Changing mode laid a rail");
  await changeMode(t, player);
  t.assert(held(player) === "family:rail_wand", `A second change should go back to the plain wand, but the player holds ${held(player)}`);
}

export async function poweredModeLaysPoweredRailOnRedstone(t) {
  const player = await start(t);
  await changeMode(t, player);
  await more(t, player);
  t.assert(typeAt(t, 0, 1, 5) === "minecraft:golden_rail", `Expected a powered rail, found ${typeAt(t, 0, 1, 5)}`);
  t.assert(typeAt(t, 0, 0, 5) === "minecraft:redstone_block", "The powered rail has no redstone block under it");
  t.assert(block(t, 0, 1, 5)?.permutation.getState("rail_data_bit") === true, "The powered rail isn't powered");
}

export async function poweredModeStillTurnsWithAPlainCurve(t) {
  const player = await start(t);
  await changeMode(t, player);
  await more(t, player);
  await look(t, player, EAST, 0);
  await more(t, player);
  t.assert(typeAt(t, 0, 1, 5) === "minecraft:rail" && shape(t, 0, 1, 5) === 9, "The corner should be a plain curved rail");
  t.assert(typeAt(t, 1, 1, 5) === "minecraft:golden_rail", "The track after the corner should be powered rail");
}
