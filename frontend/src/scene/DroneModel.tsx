import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import type { DroneStateMessage } from "../types/simulation";
import { enuToThreeEulerYXZ, enuToThreePosition } from "./coordinates";

interface DroneModelProps {
  latestStateRef: React.MutableRefObject<DroneStateMessage | null>;
  visualPosRef: React.MutableRefObject<THREE.Vector3>;
}

const ARM_OFFSETS: {
  x: number;
  z: number;
  armAngle: number;
  spinDir: number;
  ledColor: string;
}[] = [
  // Front-Left (Port)
  { x: -1.15, z: -1.15, armAngle: -Math.PI / 4, spinDir: 1, ledColor: "#ef4444" },
  // Front-Right (Starboard)
  { x: 1.15, z: -1.15, armAngle: Math.PI / 4, spinDir: -1, ledColor: "#22c55e" },
  // Rear-Left
  { x: -1.15, z: 1.15, armAngle: Math.PI / 4, spinDir: -1, ledColor: "#ef4444" },
  // Rear-Right
  { x: 1.15, z: 1.15, armAngle: -Math.PI / 4, spinDir: 1, ledColor: "#22c55e" },
];

function lerpAngle(current: number, target: number, alpha: number): number {
  const diff = Math.atan2(Math.sin(target - current), Math.cos(target - current));
  return current + diff * alpha;
}

export function DroneModel({ latestStateRef, visualPosRef }: DroneModelProps) {
  const droneGroupRef = useRef<THREE.Group>(null);
  const rotorRefs = useRef<(THREE.Group | null)[]>([]);
  const groundMarkerRef = useRef<THREE.Group>(null);
  const dropLineRef = useRef<THREE.Mesh>(null);
  const statusLedRef = useRef<THREE.MeshStandardMaterial>(null);
  const strobeLedRef = useRef<THREE.MeshStandardMaterial>(null);
  const initializedRef = useRef(false);
  const lastFrameRef = useRef(-1);

  const targetVec = useMemo(() => new THREE.Vector3(), []);

  useFrame(({ clock }, delta) => {
    const state = latestStateRef.current;
    const group = droneGroupRef.current;
    if (!state || !group) {
      return;
    }

    const [tx, ty, tz] = enuToThreePosition(state.ground_truth.position);
    const [rx, ry, rz] = enuToThreeEulerYXZ(state.ground_truth.orientation);
    targetVec.set(tx, ty, tz);

    const jumpedOrReset =
      !initializedRef.current ||
      state.frame < lastFrameRef.current ||
      group.position.distanceTo(targetVec) > 12;

    if (jumpedOrReset) {
      group.position.copy(targetVec);
      group.rotation.order = "YXZ";
      group.rotation.set(rx, ry, rz);
      initializedRef.current = true;
    } else {
      const smoothAlpha = 1 - Math.exp(-24 * Math.min(delta, 0.1));
      group.position.lerp(targetVec, smoothAlpha);
      group.rotation.order = "YXZ";
      group.rotation.x = THREE.MathUtils.lerp(group.rotation.x, rx, smoothAlpha);
      group.rotation.y = lerpAngle(group.rotation.y, ry, smoothAlpha);
      group.rotation.z = THREE.MathUtils.lerp(group.rotation.z, rz, smoothAlpha);
    }

    lastFrameRef.current = state.frame;
    visualPosRef.current.copy(group.position);

    // Update ground projection ring and vertical altitude drop line
    if (groundMarkerRef.current) {
      groundMarkerRef.current.position.set(group.position.x, 0.08, group.position.z);
    }
    if (dropLineRef.current) {
      const height = Math.max(0.1, group.position.y);
      dropLineRef.current.position.set(
        group.position.x,
        height * 0.5,
        group.position.z,
      );
      dropLineRef.current.scale.set(1, height, 1);
    }

    // Spin rotors only while simulation is running
    const isRunning = state.status === "running";
    const rotorRate = isRunning ? 28 + state.ground_truth.speed * 0.8 : 0;
    for (let i = 0; i < rotorRefs.current.length; i += 1) {
      const rotor = rotorRefs.current[i];
      if (rotor && rotorRate > 0) {
        rotor.rotation.y += ARM_OFFSETS[i].spinDir * rotorRate * delta;
      }
    }

    // Status LED & anti-collision strobe
    if (statusLedRef.current) {
      statusLedRef.current.color.set(isRunning ? "#38bdf8" : "#f59e0b");
      statusLedRef.current.emissive.set(isRunning ? "#38bdf8" : "#f59e0b");
      statusLedRef.current.emissiveIntensity = isRunning ? 2.4 : 1.8;
    }
    if (strobeLedRef.current) {
      const strobeOn = isRunning && Math.sin(clock.elapsedTime * 7.5) > 0.72;
      strobeLedRef.current.emissiveIntensity = strobeOn ? 4.5 : 0.4;
    }
  });

  return (
    <group>
      {/* Articulated Quadcopter Model (scaled for crisp airfield visibility) */}
      <group ref={droneGroupRef} scale={[1.35, 1.35, 1.35]}>
        {/* Main Carbon-Fiber Fuselage */}
        <mesh castShadow>
          <boxGeometry args={[0.95, 0.34, 1.55]} />
          <meshStandardMaterial color="#1e293b" metalness={0.55} roughness={0.35} />
        </mesh>

        {/* Top Avionics & Battery Canopy */}
        <mesh position={[0, 0.24, 0.05]} castShadow>
          <boxGeometry args={[0.68, 0.2, 1.12]} />
          <meshStandardMaterial color="#334155" metalness={0.45} roughness={0.3} />
        </mesh>

        {/* Top Status Beacon Bar */}
        <mesh position={[0, 0.35, 0.15]}>
          <boxGeometry args={[0.36, 0.06, 0.55]} />
          <meshStandardMaterial
            ref={statusLedRef}
            color="#38bdf8"
            emissive="#38bdf8"
            emissiveIntensity={2.4}
          />
        </mesh>

        {/* Rear White Strobe */}
        <mesh position={[0, 0.26, 0.78]}>
          <sphereGeometry args={[0.08, 8, 8]} />
          <meshStandardMaterial
            ref={strobeLedRef}
            color="#f8fafc"
            emissive="#f8fafc"
            emissiveIntensity={2.5}
          />
        </mesh>

        {/* Forward Optical Camera Gimbal (-Z is Nose) */}
        <group position={[0, -0.22, -0.68]}>
          <mesh castShadow>
            <sphereGeometry args={[0.18, 12, 12]} />
            <meshStandardMaterial color="#0f172a" metalness={0.7} roughness={0.2} />
          </mesh>
          <mesh position={[0, 0, -0.15]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.08, 0.08, 0.08, 12]} />
            <meshStandardMaterial
              color="#38bdf8"
              emissive="#0284c7"
              emissiveIntensity={1.2}
            />
          </mesh>
        </group>

        {/* Landing Skids */}
        {[-0.48, 0.48].map((sx, idx) => (
          <group key={`skid-${idx}`} position={[sx, -0.34, 0]}>
            <mesh rotation={[Math.PI / 2, 0, 0]} castShadow>
              <cylinderGeometry args={[0.04, 0.04, 1.45, 8]} />
              <meshStandardMaterial color="#475569" metalness={0.5} />
            </mesh>
            <mesh position={[0, 0.16, -0.38]} rotation={[0, 0, sx > 0 ? -0.35 : 0.35]}>
              <cylinderGeometry args={[0.03, 0.03, 0.36, 6]} />
              <meshStandardMaterial color="#475569" />
            </mesh>
            <mesh position={[0, 0.16, 0.38]} rotation={[0, 0, sx > 0 ? -0.35 : 0.35]}>
              <cylinderGeometry args={[0.03, 0.03, 0.36, 6]} />
              <meshStandardMaterial color="#475569" />
            </mesh>
          </group>
        ))}

        {/* Four Rotor Arms + Motors + Spinning Propellers */}
        {ARM_OFFSETS.map((arm, idx) => (
          <group key={`arm-${idx}`}>
            {/* Diagonal Carbon Arm */}
            <mesh
              position={[arm.x * 0.5, 0.04, arm.z * 0.5]}
              rotation={[0, arm.armAngle, 0]}
              castShadow
            >
              <boxGeometry args={[0.12, 0.1, 1.65]} />
              <meshStandardMaterial color="#334155" metalness={0.5} roughness={0.4} />
            </mesh>

            {/* Motor Housing & Navigation LED */}
            <group position={[arm.x, 0.12, arm.z]}>
              <mesh castShadow>
                <cylinderGeometry args={[0.17, 0.15, 0.24, 12]} />
                <meshStandardMaterial color="#0f172a" metalness={0.7} roughness={0.25} />
              </mesh>
              <mesh position={[0, -0.15, 0]}>
                <sphereGeometry args={[0.075, 8, 8]} />
                <meshStandardMaterial
                  color={arm.ledColor}
                  emissive={arm.ledColor}
                  emissiveIntensity={3.2}
                />
              </mesh>

              {/* Spinning Propeller Blades & Translucent Rotor Disc */}
              <group
                ref={(el) => {
                  rotorRefs.current[idx] = el;
                }}
                position={[0, 0.16, 0]}
              >
                <mesh>
                  <boxGeometry args={[1.3, 0.025, 0.1]} />
                  <meshStandardMaterial color="#cbd5e1" metalness={0.3} />
                </mesh>
                <mesh>
                  <cylinderGeometry args={[0.66, 0.66, 0.01, 20]} />
                  <meshStandardMaterial
                    color="#94a3b8"
                    transparent
                    opacity={0.18}
                    depthWrite={false}
                  />
                </mesh>
              </group>
            </group>
          </group>
        ))}
      </group>

      {/* Vertical Altitude Drop-Line */}
      <mesh ref={dropLineRef}>
        <cylinderGeometry args={[0.04, 0.04, 1, 6]} />
        <meshBasicMaterial color="#38bdf8" transparent opacity={0.4} />
      </mesh>

      {/* Ground Target Reticle Directly Beneath Drone */}
      <group ref={groundMarkerRef} rotation={[-Math.PI / 2, 0, 0]}>
        <mesh>
          <ringGeometry args={[1.6, 2.05, 32]} />
          <meshBasicMaterial color="#38bdf8" transparent opacity={0.72} />
        </mesh>
        <mesh>
          <circleGeometry args={[0.45, 16]} />
          <meshBasicMaterial color="#38bdf8" transparent opacity={0.5} />
        </mesh>
      </group>
    </group>
  );
}
