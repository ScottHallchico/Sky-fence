import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import type { AirspaceZone, DroneStateMessage } from "../types/simulation";

interface ProtectedZonesProps {
  zones: AirspaceZone[];
  latestStateRef: React.MutableRefObject<DroneStateMessage | null>;
  visible: boolean;
}

interface ZoneMeshEntry {
  zone: AirspaceZone;
  fillMat: THREE.MeshBasicMaterial | null;
  edgeMat: THREE.LineBasicMaterial | null;
}

function getBaseStyle(zoneType: AirspaceZone["zone_type"]) {
  if (zoneType === "protected") {
    return {
      color: "#f43f5e",
      baseOpacity: 0.08,
      edgeOpacity: 0.45,
    };
  }
  if (zoneType === "caution") {
    return {
      color: "#f59e0b",
      baseOpacity: 0.06,
      edgeOpacity: 0.35,
    };
  }
  return {
    color: "#10b981",
    baseOpacity: 0.08,
    edgeOpacity: 0.42,
  };
}

function ZoneVolume({
  zone,
  register,
}: {
  zone: AirspaceZone;
  register: (id: string, entry: ZoneMeshEntry) => void;
}) {
  const style = getBaseStyle(zone.zone_type);
  const height = Math.max(1, zone.z_max - zone.z_min);
  const centerY = (zone.z_min + zone.z_max) * 0.5;

  const { position, boxArgs, cylArgs, edgesGeom } = useMemo(() => {
    if (zone.shape === "box") {
      const w = Math.max(1, zone.x_max - zone.x_min);
      const d = Math.max(1, zone.y_max - zone.y_min);
      const cx = (zone.x_min + zone.x_max) * 0.5;
      const cz = -((zone.y_min + zone.y_max) * 0.5);
      const geom = new THREE.BoxGeometry(w, height, d);
      const edges = new THREE.EdgesGeometry(geom);
      geom.dispose();
      return {
        position: [cx, centerY, cz] as [number, number, number],
        boxArgs: [w, height, d] as [number, number, number],
        cylArgs: null,
        edgesGeom: edges,
      };
    }

    const r = Math.max(1, zone.radius_m);
    const cx = zone.center_x;
    const cz = -zone.center_y;
    const geom = new THREE.CylinderGeometry(r, r, height, 32);
    const edges = new THREE.EdgesGeometry(geom);
    geom.dispose();
    return {
      position: [cx, centerY, cz] as [number, number, number],
      boxArgs: null,
      cylArgs: [r, r, height, 32] as [number, number, number, number],
      edgesGeom: edges,
    };
  }, [centerY, height, zone]);

  const fillMatRef = useRef<THREE.MeshBasicMaterial | null>(null);
  const edgeMatRef = useRef<THREE.LineBasicMaterial | null>(null);

  const lineObj = useMemo(() => {
    const mat = new THREE.LineBasicMaterial({
      color: style.color,
      transparent: true,
      opacity: style.edgeOpacity,
    });
    edgeMatRef.current = mat;
    return new THREE.LineSegments(edgesGeom, mat);
  }, [edgesGeom, style.color, style.edgeOpacity]);

  return (
    <group position={position}>
      <mesh>
        {boxArgs ? (
          <boxGeometry args={boxArgs} />
        ) : (
          <cylinderGeometry args={cylArgs!} />
        )}
        <meshBasicMaterial
          ref={(mat) => {
            fillMatRef.current = mat;
            register(zone.zone_id, {
              zone,
              fillMat: mat,
              edgeMat: edgeMatRef.current,
            });
          }}
          color={style.color}
          transparent
          opacity={style.baseOpacity}
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>
      <primitive object={lineObj} />
    </group>
  );
}

export function ProtectedZones({
  zones,
  latestStateRef,
  visible,
}: ProtectedZonesProps) {
  const entriesRef = useRef<Map<string, ZoneMeshEntry>>(new Map());

  const register = (id: string, entry: ZoneMeshEntry) => {
    entriesRef.current.set(id, entry);
  };

  useFrame(({ clock }) => {
    if (!visible) {
      return;
    }
    const state = latestStateRef.current;
    const violated = new Set(state?.geofence.violated_zone_ids ?? []);
    const approaching = new Set(state?.geofence.approaching_zone_ids ?? []);
    const caution = new Set(state?.geofence.caution_zone_ids ?? []);
    const recHold = state?.geofence.recommended_holding_zone_id;
    const hasActiveAlert =
      violated.size > 0 || approaching.size > 0 || caution.size > 0;

    const pulse = 0.5 + 0.5 * Math.sin(clock.elapsedTime * 5.0);

    entriesRef.current.forEach((entry, zoneId) => {
      const { zone, fillMat, edgeMat } = entry;
      if (!fillMat || !edgeMat) {
        return;
      }
      const base = getBaseStyle(zone.zone_type);
      if (violated.has(zoneId)) {
        fillMat.color.set("#ff1f4b");
        fillMat.opacity = 0.16 + 0.12 * pulse;
        edgeMat.opacity = 0.9;
      } else if (approaching.has(zoneId) || caution.has(zoneId)) {
        fillMat.color.set("#f59e0b");
        fillMat.opacity = 0.12 + 0.08 * pulse;
        edgeMat.opacity = 0.78;
      } else if (hasActiveAlert && zoneId === recHold) {
        fillMat.color.set("#10b981");
        fillMat.opacity = 0.14 + 0.08 * pulse;
        edgeMat.opacity = 0.8;
      } else {
        fillMat.color.set(base.color);
        fillMat.opacity = base.baseOpacity;
        edgeMat.opacity = base.edgeOpacity;
      }
    });
  });

  if (!visible || zones.length === 0) {
    return null;
  }

  return (
    <group>
      {zones.map((zone) => (
        <ZoneVolume key={zone.zone_id} zone={zone} register={register} />
      ))}
    </group>
  );
}
