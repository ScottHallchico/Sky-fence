import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { DroneStateMessage } from "../types/simulation";
import { enuToThreePosition } from "./coordinates";

interface TrackLayersProps {
  latestStateRef: React.MutableRefObject<DroneStateMessage | null>;
  resetNonce: number;
  showObservations: boolean;
  showEstimate: boolean;
}

const MAX_OBS_POINTS = 180;
const MAX_EST_POINTS = 400;

export function TrackLayers({
  latestStateRef,
  resetNonce,
  showObservations,
  showEstimate,
}: TrackLayersProps) {
  const obsMeshRef = useRef<THREE.InstancedMesh>(null);
  const estMarkerRef = useRef<THREE.Mesh>(null);
  const uncertaintySphereRef = useRef<THREE.Mesh>(null);

  const obsHeadRef = useRef(0);
  const obsCountRef = useRef(0);
  const estCountRef = useRef(0);
  const lastFrameRef = useRef(-1);
  const lastEstRecordedRef = useRef(new THREE.Vector3());

  const dummyObj = useMemo(() => new THREE.Object3D(), []);
  const tempVec = useMemo(() => new THREE.Vector3(), []);

  const { estLine, estPositions, estGeom } = useMemo(() => {
    const buf = new Float32Array(MAX_EST_POINTS * 3);
    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.BufferAttribute(buf, 3));
    geom.setDrawRange(0, 0);
    const mat = new THREE.LineBasicMaterial({
      color: "#a855f7",
      transparent: true,
      opacity: 0.85,
    });
    const line = new THREE.Line(geom, mat);
    line.frustumCulled = false;
    return { estLine: line, estPositions: buf, estGeom: geom };
  }, []);

  useEffect(() => {
    obsHeadRef.current = 0;
    obsCountRef.current = 0;
    estCountRef.current = 0;
    lastFrameRef.current = -1;
    estGeom.setDrawRange(0, 0);
    if (obsMeshRef.current) {
      obsMeshRef.current.count = 0;
    }
  }, [estGeom, resetNonce]);

  useFrame(() => {
    const state = latestStateRef.current;
    if (!state) {
      return;
    }

    const frameChanged = state.frame !== lastFrameRef.current;
    if (state.frame < lastFrameRef.current) {
      obsHeadRef.current = 0;
      obsCountRef.current = 0;
      estCountRef.current = 0;
      estGeom.setDrawRange(0, 0);
      if (obsMeshRef.current) {
        obsMeshRef.current.count = 0;
      }
    }

    // Update live Kalman estimate marker & uncertainty sphere smoothly
    const [ex, ey, ez] = enuToThreePosition(state.estimate.position);
    if (estMarkerRef.current) {
      estMarkerRef.current.position.set(ex, ey, ez);
    }
    if (uncertaintySphereRef.current) {
      uncertaintySphereRef.current.position.set(ex, ey, ez);
      const radius = Math.max(0.8, state.estimate.uncertainty_radius_m);
      uncertaintySphereRef.current.scale.set(radius, radius, radius);
    }

    if (frameChanged) {
      lastFrameRef.current = state.frame;

      // Record raw noisy observation dot (if valid)
      if (
        obsMeshRef.current &&
        state.observation.valid &&
        state.observation.position
      ) {
        const [ox, oy, oz] = enuToThreePosition(state.observation.position);
        dummyObj.position.set(ox, oy, oz);
        dummyObj.scale.setScalar(1);
        dummyObj.updateMatrix();
        obsMeshRef.current.setMatrixAt(obsHeadRef.current, dummyObj.matrix);
        obsHeadRef.current = (obsHeadRef.current + 1) % MAX_OBS_POINTS;
        obsCountRef.current = Math.min(MAX_OBS_POINTS, obsCountRef.current + 1);
        obsMeshRef.current.count = obsCountRef.current;
        obsMeshRef.current.instanceMatrix.needsUpdate = true;
      }

      // Record estimated path point
      tempVec.set(ex, ey, ez);
      if (
        estCountRef.current === 0 ||
        tempVec.distanceTo(lastEstRecordedRef.current) >= 0.75
      ) {
        if (estCountRef.current < MAX_EST_POINTS) {
          const idx = estCountRef.current * 3;
          estPositions[idx] = ex;
          estPositions[idx + 1] = ey;
          estPositions[idx + 2] = ez;
          estCountRef.current += 1;
        } else {
          estPositions.copyWithin(0, 3, MAX_EST_POINTS * 3);
          const idx = (MAX_EST_POINTS - 1) * 3;
          estPositions[idx] = ex;
          estPositions[idx + 1] = ey;
          estPositions[idx + 2] = ez;
        }
        lastEstRecordedRef.current.copy(tempVec);
        estGeom.attributes.position.needsUpdate = true;
        estGeom.setDrawRange(0, estCountRef.current);
      }
    }
  });

  return (
    <group>
      {/* Noisy Raw Sensor Observation Pings (Amber) */}
      <instancedMesh
        ref={obsMeshRef}
        args={[undefined, undefined, MAX_OBS_POINTS]}
        visible={showObservations}
        frustumCulled={false}
      >
        <sphereGeometry args={[0.48, 8, 8]} />
        <meshBasicMaterial color="#f59e0b" transparent opacity={0.78} />
      </instancedMesh>

      {/* Kalman Filter Estimated Track + Uncertainty Halo (Violet) */}
      <group visible={showEstimate}>
        <primitive object={estLine} />
        <mesh ref={estMarkerRef}>
          <octahedronGeometry args={[0.75, 0]} />
          <meshStandardMaterial
            color="#c084fc"
            emissive="#a855f7"
            emissiveIntensity={2.0}
          />
        </mesh>
        <mesh ref={uncertaintySphereRef}>
          <sphereGeometry args={[1, 20, 16]} />
          <meshBasicMaterial
            color="#a855f7"
            transparent
            opacity={0.14}
            wireframe
          />
        </mesh>
      </group>
    </group>
  );
}
