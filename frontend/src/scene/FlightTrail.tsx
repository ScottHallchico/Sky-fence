import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";

interface FlightTrailProps {
  visualPosRef: React.MutableRefObject<THREE.Vector3>;
  resetNonce: number;
}

const MAX_TRAIL_POINTS = 400;
const MIN_SAMPLE_DIST = 0.75;

export function FlightTrail({ visualPosRef, resetNonce }: FlightTrailProps) {
  const countRef = useRef(0);
  const lastRecordedRef = useRef(new THREE.Vector3());

  const { lineObject, positions, geometry } = useMemo(() => {
    const buffer = new Float32Array(MAX_TRAIL_POINTS * 3);
    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.BufferAttribute(buffer, 3));
    geom.setDrawRange(0, 0);
    const mat = new THREE.LineBasicMaterial({
      color: "#22d3ee",
      transparent: true,
      opacity: 0.78,
    });
    const line = new THREE.Line(geom, mat);
    line.frustumCulled = false;
    return { lineObject: line, positions: buffer, geometry: geom };
  }, []);

  useEffect(() => {
    countRef.current = 0;
    geometry.setDrawRange(0, 0);
  }, [geometry, resetNonce]);

  useFrame(() => {
    const pos = visualPosRef.current;
    if (pos.lengthSq() === 0 && countRef.current === 0) {
      return;
    }

    if (countRef.current === 0) {
      positions[0] = pos.x;
      positions[1] = pos.y;
      positions[2] = pos.z;
      countRef.current = 1;
      lastRecordedRef.current.copy(pos);
      geometry.attributes.position.needsUpdate = true;
      geometry.setDrawRange(0, 1);
      return;
    }

    if (pos.distanceTo(lastRecordedRef.current) < MIN_SAMPLE_DIST) {
      return;
    }

    if (countRef.current < MAX_TRAIL_POINTS) {
      const idx = countRef.current * 3;
      positions[idx] = pos.x;
      positions[idx + 1] = pos.y;
      positions[idx + 2] = pos.z;
      countRef.current += 1;
    } else {
      // Shift window by 1 point to keep fixed GPU buffer allocation
      positions.copyWithin(0, 3, MAX_TRAIL_POINTS * 3);
      const idx = (MAX_TRAIL_POINTS - 1) * 3;
      positions[idx] = pos.x;
      positions[idx + 1] = pos.y;
      positions[idx + 2] = pos.z;
    }

    lastRecordedRef.current.copy(pos);
    geometry.attributes.position.needsUpdate = true;
    geometry.setDrawRange(0, countRef.current);
  });

  return <primitive object={lineObject} />;
}
