// Played by simulated players on the test server: mc test drone
import { Direction, ItemStack } from "@minecraft/server";

const DRONE = "family:drone";
const SEAT = "family:drone_seat";

const holdsDrone = (player) => player.getComponent("minecraft:inventory")?.container?.getItem(0)?.typeId === DRONE;
const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
/** Holds the movement keys: a simulated player's own keys don't reach scripts while riding. */
const keys = (player, forward, left = 0) => player.runCommand(`scriptevent family:drone_input ${forward} ${left}`);

/** Presses use once. */
async function press(t, player) {
  t.assert(player.useItemInSlot(0), "Couldn't press Use");
  await t.wait(2);
  player.stopUsingItem();
}

/** A player in the middle who just launched a drone, looking along +z. */
async function launch(t, dx = 0, dz = 0) {
  const player = t.player("Pilot", dx, dz);
  t.hold(player, DRONE);
  await t.wait(10);
  const home = { ...player.location };
  player.lookAtLocation(t.at(dx + 0.5, 1.62, dz + 20.5));
  await t.wait(5);
  await press(t, player);
  const drone = await t.until(() => t.entities(DRONE)[0], "No drone appeared after using the item");
  await t.wait(20); // a simulated player can't use an item again for a moment
  return { player, drone, home };
}

export async function itFliesWhereYouLookAndYouStay(t) {
  const { player, drone, home } = await launch(t, 0, -10);
  const start = { ...drone.location };
  await t.wait(20);
  t.assert(far(drone.location, start) < 0.5, `With no keys held the drone should hover, but it moved ${far(drone.location, start).toFixed(1)} blocks`);
  player.lookAtLocation(t.at(0.5, 10, 10.5)); // ahead and up
  await t.wait(2);
  keys(player, 1);
  await t.wait(25);
  keys(player, 0);
  await t.wait(15);
  const now = { ...drone.location };
  t.assert(now.z - start.z > 5 && now.y - start.y > 1, `Forward should fly ahead and up, but the drone moved ${(now.z - start.z).toFixed(1)} ahead and ${(now.y - start.y).toFixed(1)} up`);
  t.assert(Math.abs(now.x - start.x) < 1, `The drone drifted ${(now.x - start.x).toFixed(1)} blocks sideways`);
  keys(player, 0, 1); // looking along +z, left is +x
  await t.wait(20);
  t.assert(drone.location.x - now.x > 3, `Left should fly to +x, but the drone moved ${(drone.location.x - now.x).toFixed(1)}`);
  t.assert(far(player.location, home) < 1, `The pilot should stay where they are, but moved ${far(player.location, home).toFixed(1)} blocks`);
}

export async function itShootsFromTheDroneNotFromYou(t) {
  const { player, drone } = await launch(t, 0, -10);
  // A wall right in front of the pilot, with the drone and a husk on the other side.
  for (let dx = -2; dx <= 2; dx++) for (let dy = 0; dy < 4; dy++) t.place("minecraft:stone", dx, dy, -6);
  drone.teleport(t.at(0.5, 1, 0.5));
  const mob = t.dimension.spawnEntity("minecraft:husk", t.at(0.5, 0, 8.5));
  const health = () => (mob.isValid ? (mob.getComponent("minecraft:health")?.currentValue ?? 0) : 0);
  await t.wait(10);
  const full = health();
  player.attack();
  await t.until(() => health() < full, `The husk in front of the drone still has full health (${full})`);
}

export async function aParkedPlaneSurvivesItsBullets(t) {
  const { player, drone } = await launch(t, 0, -10);
  drone.teleport(t.at(0.5, 0.2, 0.5)); // low: the plane is only a block high
  const plane = t.dimension.spawnEntity("family:fighter", t.at(0.5, 0, 8.5));
  await t.wait(10);
  for (let tap = 0; tap < 3; tap++) {
    player.attack();
    await t.wait(20);
  }
  t.assert(plane.isValid, "The drone's bullets destroyed a parked plane");
}

export async function usingItAgainBlowsItUpWhereItIs(t) {
  const { player, drone, home } = await launch(t, 0, -14);
  drone.teleport(t.at(0.5, 0.5, 8.5));
  await t.wait(5);
  await press(t, player);
  await t.until(() => t.dimension.getBlock(t.at(0, -1, 8))?.isAir, "The ground under the drone is still there");
  t.assert(t.entities(DRONE).length === 0 && t.entities(SEAT).length === 0, "The drone or the seat is still there after it blew up");
  t.assert(!holdsDrone(player), "Blowing the drone up should use it up");
  await t.wait(5);
  t.assert(!player.getComponent("minecraft:riding") && far(player.location, home) < 1, "The pilot should be back on their feet where they were");
}

export async function useStillBlowsItUpWithABlockInReach(t) {
  const { player, drone } = await launch(t, 0, -14);
  t.place("minecraft:chest", 0, 1, -12);
  drone.teleport(t.at(0.5, 0.5, 8.5));
  await t.wait(5);
  player.useItemInSlotOnBlock(0, t.at(0, 1, -12), Direction.North);
  await t.until(() => t.dimension.getBlock(t.at(0, -1, 8))?.isAir, "The drone didn't blow up when the pilot's body faced a chest");
}

export async function gettingUpBringsItHome(t) {
  const { player, home } = await launch(t);
  const [seat] = t.entities(SEAT);
  seat.getComponent("minecraft:rideable").ejectRider(player); // what sneaking does
  await t.until(() => t.entities(DRONE).length === 0 && t.entities(SEAT).length === 0, "The drone is still flying after the pilot got up");
  await t.wait(5);
  t.assert(holdsDrone(player), "The pilot should keep the drone when it comes home");
  t.assert(far(player.location, home) < 1, "The pilot should be where they started");
}

export async function throwingTheDroneAwayEndsTheFlight(t) {
  const { player } = await launch(t);
  player.setItem(new ItemStack("minecraft:stick", 1), 0);
  await t.until(() => t.entities(DRONE).length === 0 && !player.getComponent("minecraft:riding"), "The drone still flies without the item");
}

export async function leavingTheGameRemovesTheDrone(t) {
  const { player } = await launch(t);
  player.disconnect();
  await t.until(() => t.entities(DRONE).length === 0 && t.entities(SEAT).length === 0, "The drone is still there after its pilot left");
}

export async function dyingEndsTheFlight(t) {
  const { player } = await launch(t);
  player.kill();
  await t.until(() => t.entities(DRONE).length === 0 && t.entities(SEAT).length === 0, "The drone is still there after its pilot died");
}

export async function aTeleportedPilotStaysWhereTheyWereSent(t) {
  const { player } = await launch(t, 0, -10);
  const sentTo = t.at(0.5, 0, 10.5);
  player.teleport(sentTo);
  await t.until(() => t.entities(DRONE).length === 0 && t.entities(SEAT).length === 0, "The drone is still there after its pilot was teleported");
  await t.wait(10);
  t.assert(far(player.location, sentTo) < 2, `The pilot should stay where they were sent, but is ${far(player.location, sentTo).toFixed(1)} blocks away`);
}

export async function itStopsAtTheEdgeOfItsRange(t) {
  const { player, drone } = await launch(t, 0, -14);
  player.lookAtLocation(t.at(0.5, 200, -13.5)); // straight up, where the world is loaded all the way
  await t.wait(2);
  keys(player, 1);
  await t.wait(160);
  t.assert(drone.isValid, "The drone disappeared");
  const reached = far(drone.location, player.location);
  await t.wait(40);
  t.assert(reached > 30 && far(drone.location, player.location) - reached < 2, `The drone should stop at its range, but went on from ${reached.toFixed(0)} to ${far(drone.location, player.location).toFixed(0)} blocks away`);
  player.lookAtLocation(t.at(0.5, -20, -13.5));
  await t.wait(40);
  t.assert(far(drone.location, player.location) < reached - 5, "The drone should be able to fly back from the edge");
}
