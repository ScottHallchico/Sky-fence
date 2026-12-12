import type { Orientation, Vector3 } from "../types/simulation";

/**
 * Convert Backend Local ENU position (meters) to Three.js Y-up world space:
 *   Three.X =  ENU.x  (East)
 *   Three.Y =  ENU.z  (Altitude Up)
 *   Three.Z = -ENU.y  (North is -Z in right-handed Three.js)
 */
export function enuToThreePosition(pos: Vector3): [number, number, number] {
  return [pos.x, pos.z, -pos.y];
}

/**
 * Convert Backend ENU velocity vector to Three.js world vector.
 */
export function enuToThreeVelocity(vel: Vector3): [number, number, number] {
  return [vel.x, vel.z, -vel.y];
}

/**
 * Convert Backend ENU Euler angles (roll, pitch, yaw in radians) to Three.js
 * Euler angles with order "YXZ":
 *   - rotation.y = yaw   (0 faces -Z/North, +pi/2 faces -X/West)
 *   - rotation.x = pitch (negative tilts nose -Z down)
 *   - rotation.z = -roll (positive roll banks right wing +X down)
 */
export function enuToThreeEulerYXZ(ori: Orientation): [number, number, number] {
  return [ori.pitch, ori.yaw, -ori.roll];
}

/**
 * Convert backend yaw (0 = North, +CCW) to compass heading in degrees [0, 360).
 * 0 deg = North, 90 deg = East, 180 deg = South, 270 deg = West.
 */
export function yawToCompassDeg(yawRad: number): number {
  const deg = ((-yawRad * 180) / Math.PI) % 360;
  return deg < 0 ? deg + 360 : deg;
}

export function compassCardinal(deg: number): string {
  const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  const idx = Math.round(deg / 45) % 8;
  return dirs[idx];
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}
