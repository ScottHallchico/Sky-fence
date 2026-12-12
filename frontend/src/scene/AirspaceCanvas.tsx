import { OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import type {
  AirspaceZone,
  CameraMode,
  DroneStateMessage,
  LayerVisibility,
} from "../types/simulation";
import { AirportEnvironment } from "./AirportEnvironment";
import { enuToThreePosition } from "./coordinates";
import { DroneModel } from "./DroneModel";
import { FlightTrail } from "./FlightTrail";
import { ProtectedZones } from "./ProtectedZones";
import { TrackLayers } from "./TrackLayers";

interface CameraRigProps {
  cameraMode: CameraMode;
  latestStateRef: React.MutableRefObject<DroneStateMessage | null>;
  visualPosRef: React.MutableRefObject<THREE.Vector3>;
  recenterNonce: number;
}

const TOWER_EYE_POS = new THREE.Vector3(125, 42, -75);

function CameraRig({
  cameraMode,
  latestStateRef,
  visualPosRef,
  recenterNonce,
}: CameraRigProps) {
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const { camera } = useThree();
  const prevTargetRef = useRef(new THREE.Vector3(-75, 25, 130));
  const initializedRef = useRef(false);

  useEffect(() => {
    const controls = controlsRef.current;
    if (!controls) {
      return;
    }

    const latest = latestStateRef.current;
    const dronePos = latest
      ? new THREE.Vector3(...enuToThreePosition(latest.ground_truth.position))
      : visualPosRef.current.clone();

    if (cameraMode === "chase") {
      controls.target.copy(dronePos);
      camera.position.set(dronePos.x - 26, dronePos.y + 18, dronePos.z + 34);
      prevTargetRef.current.copy(dronePos);
      controls.update();
    } else if (cameraMode === "orbit") {
      controls.target.set(35, 6, 0);
      camera.position.set(-155, 105, 225);
      controls.update();
    } else if (cameraMode === "tower") {
      camera.position.copy(TOWER_EYE_POS);
      controls.target.copy(dronePos);
      controls.update();
    }
  }, [camera, cameraMode, latestStateRef, recenterNonce, visualPosRef]);

  useFrame(() => {
    const controls = controlsRef.current;
    const dronePos = visualPosRef.current;
    if (!controls) {
      return;
    }

    if (!initializedRef.current && dronePos.lengthSq() > 0) {
      prevTargetRef.current.copy(dronePos);
      controls.target.copy(dronePos);
      camera.position.set(dronePos.x - 26, dronePos.y + 18, dronePos.z + 34);
      controls.update();
      initializedRef.current = true;
      return;
    }

    if (cameraMode === "chase") {
      const deltaX = dronePos.x - prevTargetRef.current.x;
      const deltaY = dronePos.y - prevTargetRef.current.y;
      const deltaZ = dronePos.z - prevTargetRef.current.z;
      controls.target.copy(dronePos);
      camera.position.x += deltaX;
      camera.position.y += deltaY;
      camera.position.z += deltaZ;
      prevTargetRef.current.copy(dronePos);
      controls.update();
    } else if (cameraMode === "tower") {
      camera.position.copy(TOWER_EYE_POS);
      controls.target.lerp(dronePos, 0.18);
      controls.update();
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.08}
      maxPolarAngle={Math.PI * 0.485}
      minDistance={8}
      maxDistance={520}
    />
  );
}

interface AirspaceCanvasProps {
  latestStateRef: React.MutableRefObject<DroneStateMessage | null>;
  zones: AirspaceZone[];
  layers: LayerVisibility;
  cameraMode: CameraMode;
  trailResetNonce: number;
  recenterNonce: number;
}

export function AirspaceCanvas({
  latestStateRef,
  zones,
  layers,
  cameraMode,
  trailResetNonce,
  recenterNonce,
}: AirspaceCanvasProps) {
  const visualPosRef = useRef(new THREE.Vector3(-75, 25, 130));

  return (
    <div className="viewport-canvas-wrapper">
      <Canvas
        shadows
        dpr={[1, 2]}
        camera={{ position: [-101, 43, 164], fov: 52, near: 0.5, far: 1600 }}
        gl={{ antialias: true, toneMapping: THREE.ACESFilmicToneMapping }}
      >
        <color attach="background" args={["#0b1526"]} />
        <fog attach="fog" args={["#0b1526", 300, 960]} />

        <hemisphereLight args={["#93c5fd", "#1e293b", 1.05]} />
        <directionalLight
          position={[180, 240, 140]}
          intensity={1.75}
          color="#fff7ed"
          castShadow
          shadow-mapSize={[1024, 1024]}
          shadow-camera-left={-260}
          shadow-camera-right={260}
          shadow-camera-top={260}
          shadow-camera-bottom={-260}
          shadow-camera-near={20}
          shadow-camera-far={720}
        />
        <directionalLight position={[-160, 90, -140]} intensity={0.45} color="#38bdf8" />

        <AirportEnvironment />
        <ProtectedZones
          zones={zones}
          latestStateRef={latestStateRef}
          visible={layers.zones}
        />
        <DroneModel latestStateRef={latestStateRef} visualPosRef={visualPosRef} />
        {layers.groundTruth && (
          <FlightTrail visualPosRef={visualPosRef} resetNonce={trailResetNonce} />
        )}
        <TrackLayers
          latestStateRef={latestStateRef}
          resetNonce={trailResetNonce}
          showObservations={layers.observations}
          showEstimate={layers.estimate}
        />
        <CameraRig
          cameraMode={cameraMode}
          latestStateRef={latestStateRef}
          visualPosRef={visualPosRef}
          recenterNonce={recenterNonce}
        />
      </Canvas>
    </div>
  );
}
