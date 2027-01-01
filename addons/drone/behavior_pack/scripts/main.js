import { ButtonState, EasingType, EntityDamageCause, EntitySwingSource, GameMode, InputButton, Player, system, world } from "@minecraft/server";

// A drone you fly from where you are. Use it to launch: you sit down, and see through its camera. It flies where you look.
// Tap (left-click) or hold jump to shoot, use the item again to blow the drone up, sneak to bring it home.
const DRONE = "family:drone"; // the item and the entity share their name
// You sit on an invisible seat while flying: your body stays put, and sneak gets you up, as on any ride. Turning
// walking off instead (inputPermissions) could leave a player stuck if the server stops while they fly.
const SEAT = "family:drone_seat";

const SPEED = 0.6; // blocks a tick at full speed (20 ticks = 1 second)
const SMOOTH = 0.2; // how quickly it gets to the speed you ask for (1 = at once)
// Blocks from you to the drone. The server only runs the world 4 chunks (64 blocks) around a player (tick-distance in
// server.properties), and your device only gets the world around your body: further out the drone would disappear.
const RANGE = 56;
const EYE = 0.3; // the camera's height in the drone
const LAUNCH_REACH = 2; // how far ahead of you to look for a wall when launching

// The same as the machine gun (addons/weapons) and the bazooka's missile (addons/bazooka).
const DAMAGE = 7;
const GUN_RANGE = 60;
const COOLDOWN = 3; // ticks between shots
const BURST = 5; // shots from one tap
const BLAST = 10;
const SHAKE_RANGE = 60; // blocks from the explosion where players feel it

const NEW_PRESS = 10; // ticks: uses closer together than this are one press held down, so holding it never blows up the drone you just launched

/**
 * @typedef {{ x: number, y: number, z: number }} Vector3
 * @typedef {{ drone: import("@minecraft/server").Entity, seat: import("@minecraft/server").Entity, home: Vector3, slot: number, velocity: Vector3, nextShot: number, burst: number, atEdge: boolean }} Flight
 */
/** @type {Map<string, Flight>} player id → the drone they're flying */
const flights = new Map();
/** @type {Map<string, number>} player id → the tick they last used a drone */
const lastUse = new Map();

// Simulated players' movement keys don't reach scripts while riding, so the tests hold them with
// /scriptevent family:drone_input <forward> <left> (and let go with "").
/** @type {Map<string, { x: number, y: number }>} */
const testInput = new Map();
system.afterEvents.scriptEventReceive.subscribe(({ id, message, sourceEntity }) => {
  if (id !== "family:drone_input" || !sourceEntity) return;
  const [y, x = 0] = message.split(" ").map(Number);
  if (message === "") testInput.delete(sourceEntity.id);
  else testInput.set(sourceEntity.id, { x, y });
});

const eyeOf = (/** @type {Flight} */ { drone }) => ({ x: drone.location.x, y: drone.location.y + EYE, z: drone.location.z });
const distance = (/** @type {Vector3} */ a, /** @type {Vector3} */ b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const along = (/** @type {Vector3} */ from, /** @type {Vector3} */ direction, /** @type {number} */ d) => ({ x: from.x + direction.x * d, y: from.y + direction.y * d, z: from.z + direction.z * d });

/** A drone was used: launch it, or blow up the one in the air. @param {Player} player */
function use(player) {
  const before = lastUse.get(player.id) ?? -Infinity;
  lastUse.set(player.id, system.currentTick);
  if (system.currentTick - before < NEW_PRESS) return;
  const flight = flights.get(player.id);
  if (flight) detonate(player, flight);
  else launch(player);
}

/** @param {Player} player */
function launch(player) {
  if (player.getComponent("minecraft:riding")) {
    player.onScreenDisplay.setActionBar("§cGet off first, then launch the drone.");
    return;
  }
  const { dimension, location: home } = player;
  const head = player.getHeadLocation();
  const look = player.getViewDirection();
  const wall = dimension.getBlockFromRay(head, look, { maxDistance: LAUNCH_REACH });
  const room = wall ? distance(head, { x: wall.block.x + wall.faceLocation.x, y: wall.block.y + wall.faceLocation.y, z: wall.block.z + wall.faceLocation.z }) : LAUNCH_REACH;
  const start = along(head, look, Math.max(0, room - 0.7)); // in front of you, but not in a wall
  const seat = dimension.spawnEntity(SEAT, home);
  if (!seat.getComponent("minecraft:rideable")?.addRider(player)) return seat.remove();
  const drone = dimension.spawnEntity(DRONE, { x: start.x, y: start.y - EYE, z: start.z });
  const flight = { drone, seat, home, slot: player.selectedSlotIndex, velocity: { x: 0, y: 0, z: 0 }, nextShot: 0, burst: 0, atEdge: false };
  flights.set(player.id, flight);
  watch(player, flight);
  dimension.playSound("beacon.activate", start, { pitch: 1.8 });
  player.sendMessage("§bDrone!§r It flies where you look. Tap or hold jump to shoot, use the drone again to blow it up, sneak to bring it home.");
}

/** Shows the player what the drone sees. @param {Player} player @param {Flight} flight @param {number} [easeTime] seconds to glide there */
function watch(player, flight, easeTime) {
  const { x, y } = player.getRotation();
  try {
    player.camera.setCamera("minecraft:free", { location: eyeOf(flight), rotation: { x, y }, ...(easeTime && { easeOptions: { easeTime, easeType: EasingType.Linear } }) });
  } catch {
    // no screen, like the test server's simulated players: the drone still flies
  }
}

/** Ends a flight: the drone goes, and the player (if they're still here) gets their own eyes back, where they sat. */
function land(/** @type {string} */ id, /** @type {Flight} */ { drone, seat, home }, /** @type {Player | undefined} */ player) {
  flights.delete(id);
  testInput.delete(id);
  if (drone.isValid) drone.remove();
  if (seat.isValid) {
    seat.getComponent("minecraft:rideable")?.ejectRiders(); // first, or other mods still see the player riding a seat that's gone
    seat.remove();
  }
  if (!player) return;
  try {
    player.camera.clear();
  } catch {
    // no screen
  }
  // Getting up can put you a step away, even through a wall. (Further away you died or were teleported: stay there.)
  system.run(() => {
    if (player.isValid && distance(player.location, home) < 4) player.teleport(home);
  });
}

/** Blows a hole as big as a house where the drone is, which uses it up. @param {Player} player @param {Flight} flight */
function detonate(player, flight) {
  const { dimension } = flight.drone;
  const at = eyeOf(flight);
  if (player.getGameMode() !== GameMode.Creative) player.getComponent("minecraft:inventory")?.container?.setItem(flight.slot, undefined);
  land(player.id, flight, player);
  const options = { breaksBlocks: true, causesFire: false };
  try {
    dimension.createExplosion(at, BLAST, { ...options, source: player }); // the pilot gets the credit for what it hits
  } catch {
    dimension.createExplosion(at, BLAST, options); // the pilot isn't a normal player
  }
  dimension.spawnParticle("minecraft:huge_explosion_emitter", at);
  for (const near of dimension.getPlayers({ location: at, maxDistance: SHAKE_RANGE })) {
    if (!near) continue; // NPCs (simulated players from the npc mod) come through as undefined in other mods
    near.runCommand(`camerashake add @s ${(1 - (distance(near.location, at) / SHAKE_RANGE) * 0.7).toFixed(2)} 1.5 positional`);
  }
}

// Flying and shooting, every tick, for each pilot (only a few players, so this stays small).
system.runInterval(() => {
  for (const [id, flight] of flights) {
    const player = world.getEntity(id);
    if (!(player instanceof Player)) {
      land(id, flight, undefined); // left the game
      continue;
    }
    try {
      fly(player, flight);
    } catch (e) {
      // End only this flight, so the other pilots' drones fly on and the error doesn't come back every tick.
      console.error(`The drone of ${player.name} stopped: ${e}`);
      land(id, flight, player);
    }
  }
});

/** One tick of a flight. @param {Player} player @param {Flight} flight */
function fly(player, flight) {
  if (!stillFlying(player, flight)) return land(player.id, flight, player);
  steer(player, flight);
  if (jumps(player) || flight.burst > 0) shoot(player, flight);
  watch(player, flight, 0.1);
  if (system.currentTick % 10 === 0) {
    player.onScreenDisplay.setActionBar(flight.atEdge ? "§eThe drone can't fly any further from you." : "§bDrone§r  tap or jump: shoot · use: blow up · sneak: come home");
  }
}

/** Sneaking, dying and teleporting all get you off the seat, and throwing the drone away ends it too. @param {Player} player @param {Flight} flight */
function stillFlying(player, { drone, seat, slot }) {
  if (!drone.isValid || !seat.isValid || player.getComponent("minecraft:riding")?.entityRidingOn?.id !== seat.id) return false;
  if (player.selectedSlotIndex !== slot) player.selectedSlotIndex = slot; // the drone stays in your hand, so use always blows it up
  return player.getComponent("minecraft:inventory")?.container?.getItem(slot)?.typeId === DRONE;
}

/** Forward flies where you look (up and down too), left and right go sideways. @param {Player} player @param {Flight} flight */
function steer(player, flight) {
  const { drone, velocity } = flight;
  const keys = testInput.get(player.id) ?? player.inputInfo.getMovementVector(); // x is left
  const look = player.getViewDirection();
  const yaw = player.getRotation().y;
  const turn = (yaw * Math.PI) / 180;
  const want = {
    x: (look.x * keys.y + Math.cos(turn) * keys.x) * SPEED,
    y: look.y * keys.y * SPEED,
    z: (look.z * keys.y + Math.sin(turn) * keys.x) * SPEED,
  };
  // At the edge, take away the part of the speed that leads further out.
  const out = { x: drone.location.x - player.location.x, y: drone.location.y - player.location.y, z: drone.location.z - player.location.z };
  const far = Math.hypot(out.x, out.y, out.z);
  const outward = far > 0 ? (want.x * out.x + want.y * out.y + want.z * out.z) / far : 0;
  flight.atEdge = far > RANGE && outward > 0;
  if (flight.atEdge) for (const axis of /** @type {const} */ (["x", "y", "z"])) want[axis] -= (out[axis] / far) * outward;
  for (const axis of /** @type {const} */ (["x", "y", "z"])) velocity[axis] += (want[axis] - velocity[axis]) * SMOOTH;
  drone.setRotation({ x: 0, y: yaw });
  drone.clearVelocity();
  drone.applyImpulse(velocity); // no speed: it hovers
}

/** @param {Player} player */
function jumps(player) {
  try {
    return player.inputInfo.getButtonState(InputButton.Jump) === ButtonState.Pressed;
  } catch {
    return false; // no buttons to read
  }
}

/** One bullet, from the drone. It's instant: the first mob or player along the aim, unless a wall is closer. @param {Player} player @param {Flight} flight */
function shoot(player, flight) {
  if (system.currentTick < flight.nextShot) return;
  flight.nextShot = system.currentTick + COOLDOWN;
  flight.burst = Math.max(0, flight.burst - 1);
  const { dimension } = flight.drone;
  const eye = eyeOf(flight);
  const look = player.getViewDirection();
  try {
    const wall = dimension.getBlockFromRay(eye, look, { maxDistance: GUN_RANGE });
    const reach = wall ? distance(eye, { x: wall.block.x + wall.faceLocation.x, y: wall.block.y + wall.faceLocation.y, z: wall.block.z + wall.faceLocation.z }) : GUN_RANGE;
    const hit = dimension
      .getEntitiesFromRay(eye, look, { maxDistance: reach, excludeTypes: ["minecraft:item", "minecraft:xp_orb", DRONE, SEAT] })
      .find(({ entity }) => entity && entity.id !== player.id);
    if (hit) hurt(hit.entity, player);
    dimension.playSound("firework.blast", eye, { pitch: 1.5, volume: 0.8 });
    for (let d = 2; d < Math.min(hit?.distance ?? reach, 30); d += 3) dimension.spawnParticle("minecraft:basic_crit_particle", along(eye, look, d));
  } catch {
    // the shot went out of the loaded world
  }
}

/** A mob that was just hurt can't be hurt again for half a second, which would waste most bullets: then take the health directly. */
function hurt(/** @type {import("@minecraft/server").Entity} */ entity, /** @type {Player} */ shooter) {
  const health = entity.getComponent("minecraft:health");
  const before = health?.currentValue ?? 0;
  entity.applyDamage(DAMAGE, { cause: EntityDamageCause.entityAttack, damagingEntity: shooter });
  if (!health || !entity.isValid || health.currentValue < before || health.currentValue <= 0) return;
  if (entity instanceof Player) return; // players get their normal hurt time (and creative players aren't hurt)
  if (entity.matches({ families: ["inanimate"], excludeFamilies: ["horde_nest"] })) return; // vehicles and furniture can't be hurt (a horde nest can: it's there to be shot)
  if (health.currentValue > DAMAGE) health.setCurrentValue(health.currentValue - DAMAGE);
  else entity.kill();
}

world.afterEvents.itemUse.subscribe(({ source: player, itemStack }) => {
  if (player && itemStack.typeId === DRONE) use(player);
});

// Tap (left-click) while flying: a short burst.
world.afterEvents.playerSwingStart.subscribe(({ player, swingSource }) => {
  const flight = player && flights.get(player.id);
  if (flight && swingSource === EntitySwingSource.Attack) flight.burst = BURST;
});

// Your hands are on the remote: what your body happens to look at doesn't break, open or get used. Use still blows up the drone.
world.beforeEvents.playerBreakBlock.subscribe((event) => {
  if (event.player && flights.has(event.player.id)) event.cancel = true;
});
/** @param {{ player: Player, cancel: boolean }} event */
function useInstead(event) {
  const { player } = event;
  if (!player || !flights.has(player.id)) return;
  event.cancel = true;
  system.run(() => use(player));
}
world.beforeEvents.playerInteractWithBlock.subscribe(useInstead);
world.beforeEvents.playerInteractWithEntity.subscribe(useInstead);

world.afterEvents.playerLeave.subscribe(({ playerId }) => lastUse.delete(playerId));

// After a /reload the flights are forgotten: clear away their drones, and give the pilots their own eyes back.
world.afterEvents.worldLoad.subscribe(() => {
  for (const name of ["overworld", "nether", "the_end"]) {
    const dimension = world.getDimension(name);
    for (const seat of dimension.getEntities({ type: SEAT })) {
      const rideable = seat.getComponent("minecraft:rideable");
      for (const rider of rideable?.getRiders() ?? []) {
        try {
          if (rider instanceof Player) rider.camera.clear();
        } catch {
          // no screen
        }
      }
      rideable?.ejectRiders(); // first, as in land
      seat.remove();
    }
    for (const drone of dimension.getEntities({ type: DRONE })) drone.remove();
  }
});
