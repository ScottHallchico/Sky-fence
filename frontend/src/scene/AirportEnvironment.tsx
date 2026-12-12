import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";

function createRunwayTexture(): THREE.CanvasTexture {
  const width = 512;
  const height = 2048;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return new THREE.CanvasTexture(canvas);
  }

  // Asphalt base
  ctx.fillStyle = "#1c222b";
  ctx.fillRect(0, 0, width, height);

  // Subtle asphalt grain & tire wear along centerline
  for (let i = 0; i < 3200; i += 1) {
    const x = Math.random() * width;
    const y = Math.random() * height;
    const shade = 24 + Math.floor(Math.random() * 18);
    ctx.fillStyle = `rgb(${shade}, ${shade + 4}, ${shade + 9})`;
    ctx.fillRect(x, y, 2, 4);
  }

  // Rubber touchdown streaks
  const streakGrad = ctx.createLinearGradient(width * 0.35, 0, width * 0.65, 0);
  streakGrad.addColorStop(0, "rgba(10, 12, 16, 0)");
  streakGrad.addColorStop(0.5, "rgba(10, 12, 16, 0.45)");
  streakGrad.addColorStop(1, "rgba(10, 12, 16, 0)");
  ctx.fillStyle = streakGrad;
  ctx.fillRect(width * 0.32, height * 0.14, width * 0.36, height * 0.16);
  ctx.fillRect(width * 0.32, height * 0.7, width * 0.36, height * 0.16);

  // Runway edge lines
  ctx.fillStyle = "#e2e8f0";
  ctx.fillRect(22, 16, 8, height - 32);
  ctx.fillRect(width - 30, 16, 8, height - 32);

  // Threshold piano keys at North (top) and South (bottom)
  const drawThreshold = (yStart: number) => {
    const numKeys = 8;
    const keyWidth = 18;
    const spacing = (width - 110) / numKeys;
    for (let i = 0; i < numKeys; i += 1) {
      const x = 60 + i * spacing + (spacing - keyWidth) * 0.5;
      if (Math.abs(x + keyWidth / 2 - width / 2) < 14) continue;
      ctx.fillRect(x, yStart, keyWidth, 88);
    }
  };
  drawThreshold(34);
  drawThreshold(height - 122);

  // Runway numbers: 18 at North (top, rotated 180 deg) and 36 at South (bottom)
  ctx.fillStyle = "#f1f5f9";
  ctx.font = "bold 76px monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // South threshold "36" (facing North / -Z)
  ctx.fillText("36", width / 2, height - 205);

  // North threshold "18" (rotated for southbound landing)
  ctx.save();
  ctx.translate(width / 2, 205);
  ctx.rotate(Math.PI);
  ctx.fillText("18", 0, 0);
  ctx.restore();

  // Aiming point blocks
  ctx.fillRect(108, 320, 48, 120);
  ctx.fillRect(width - 156, 320, 48, 120);
  ctx.fillRect(108, height - 440, 48, 120);
  ctx.fillRect(width - 156, height - 440, 48, 120);

  // Dashed centerline
  for (let y = 275; y < height - 275; y += 92) {
    ctx.fillRect(width / 2 - 6, y, 12, 52);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 8;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createHelipadTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return new THREE.CanvasTexture(canvas);

  ctx.fillStyle = "#334155";
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = "#facc15";
  ctx.lineWidth = 20;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, 195, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = "#f8fafc";
  ctx.font = "bold 240px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("H", size / 2, size / 2 + 10);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function RunwayLighting() {
  const edgeZPositions = useMemo(() => {
    const pts: number[] = [];
    for (let z = -210; z <= 210; z += 30) {
      pts.push(z);
    }
    return pts;
  }, []);

  const alsZPositions = useMemo(() => [234, 248, 262, 276], []);

  return (
    <group>
      {edgeZPositions.map((z) => {
        const isAmberZone = Math.abs(z) >= 150;
        const color = isAmberZone ? "#fbbf24" : "#fef3c7";
        return (
          <group key={`rwy-edge-${z}`}>
            <mesh position={[-19.2, 0.25, z]}>
              <boxGeometry args={[0.45, 0.45, 0.45]} />
              <meshStandardMaterial
                color={color}
                emissive={color}
                emissiveIntensity={2.2}
              />
            </mesh>
            <mesh position={[19.2, 0.25, z]}>
              <boxGeometry args={[0.45, 0.45, 0.45]} />
              <meshStandardMaterial
                color={color}
                emissive={color}
                emissiveIntensity={2.2}
              />
            </mesh>
          </group>
        );
      })}

      {/* Green threshold lights (South Runway 36) & Red end lights (North) */}
      {[-14, -7, 0, 7, 14].map((x) => (
        <group key={`thresh-${x}`}>
          <mesh position={[x, 0.24, 221]}>
            <sphereGeometry args={[0.32, 8, 8]} />
            <meshStandardMaterial
              color="#22c55e"
              emissive="#22c55e"
              emissiveIntensity={2.8}
            />
          </mesh>
          <mesh position={[x, 0.24, -221]}>
            <sphereGeometry args={[0.32, 8, 8]} />
            <meshStandardMaterial
              color="#ef4444"
              emissive="#ef4444"
              emissiveIntensity={2.5}
            />
          </mesh>
        </group>
      ))}

      {/* Approach Lighting System (ALS) South of Threshold 36 */}
      {alsZPositions.map((z, idx) => (
        <group key={`als-${z}`} position={[0, 0.35, z]}>
          <mesh position={[0, -0.15, 0]}>
            <boxGeometry args={[idx === 1 ? 14 : 7, 0.14, 0.4]} />
            <meshStandardMaterial color="#475569" />
          </mesh>
          {[-2.5, 0, 2.5].map((dx) => (
            <mesh key={`als-l-${dx}`} position={[dx, 0.05, 0]}>
              <sphereGeometry args={[0.28, 8, 8]} />
              <meshStandardMaterial
                color="#f8fafc"
                emissive="#e0f2fe"
                emissiveIntensity={2.8}
              />
            </mesh>
          ))}
        </group>
      ))}

      {/* PAPI approach slope indicators left of Runway 36 touchdown zone */}
      {[-29, -26.5, -24, -21.5].map((x, idx) => {
        const isRed = idx >= 2;
        const lightColor = isRed ? "#ef4444" : "#f8fafc";
        return (
          <group key={`papi-${x}`} position={[x, 0.4, 155]}>
            <mesh>
              <boxGeometry args={[1.4, 0.65, 1.2]} />
              <meshStandardMaterial color="#1e293b" />
            </mesh>
            <mesh position={[0, 0.05, 0.62]}>
              <planeGeometry args={[0.9, 0.36]} />
              <meshStandardMaterial
                color={lightColor}
                emissive={lightColor}
                emissiveIntensity={3.0}
              />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

function TaxiwaysAndApron() {
  const connectorZs = [-190, 10, 190];
  const taxiLightZs = useMemo(() => {
    const pts: number[] = [];
    for (let z = -200; z <= 200; z += 40) pts.push(z);
    return pts;
  }, []);

  return (
    <group>
      {/* Parallel East Taxiway (x = +62m) */}
      <mesh position={[62, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[16, 420]} />
        <meshStandardMaterial color="#252d3a" roughness={0.9} />
      </mesh>
      <mesh position={[62, 0.035, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[0.45, 412]} />
        <meshStandardMaterial color="#facc15" />
      </mesh>

      {/* Connector Taxiways linking Runway (x=18) to Parallel Taxiway (x=54) */}
      {connectorZs.map((z) => (
        <group key={`conn-${z}`}>
          <mesh position={[36, 0.022, z]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <planeGeometry args={[38, 16]} />
            <meshStandardMaterial color="#252d3a" roughness={0.9} />
          </mesh>
          <mesh position={[38, 0.038, z]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[46, 0.45]} />
            <meshStandardMaterial color="#facc15" />
          </mesh>
          {/* Hold-short bars near runway edge */}
          <mesh position={[23.5, 0.04, z]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[0.5, 14]} />
            <meshStandardMaterial color="#facc15" />
          </mesh>
        </group>
      ))}

      {/* Blue taxiway edge lights */}
      {taxiLightZs.map((z) => (
        <group key={`twy-light-${z}`}>
          <mesh position={[53.2, 0.22, z]}>
            <sphereGeometry args={[0.2, 6, 6]} />
            <meshStandardMaterial
              color="#38bdf8"
              emissive="#38bdf8"
              emissiveIntensity={2.5}
            />
          </mesh>
          <mesh position={[70.8, 0.22, z]}>
            <sphereGeometry args={[0.2, 6, 6]} />
            <meshStandardMaterial
              color="#38bdf8"
              emissive="#38bdf8"
              emissiveIntensity={2.5}
            />
          </mesh>
        </group>
      ))}

      {/* Main Apron / Concrete Ramp */}
      <mesh position={[116, 0.025, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[92, 140]} />
        <meshStandardMaterial color="#364152" roughness={0.85} />
      </mesh>
      {/* Taxiway lead-in to Apron */}
      <mesh position={[68, 0.025, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[18, 96]} />
        <meshStandardMaterial color="#2e3847" roughness={0.88} />
      </mesh>

      {/* Apron Parking Stand markings (3 Stands) */}
      {[-36, 0, 36].map((z) => (
        <group key={`stand-${z}`} position={[118, 0.04, z]}>
          <mesh rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[26, 0.4]} />
            <meshStandardMaterial color="#facc15" />
          </mesh>
          <mesh position={[10, 0, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[0.5, 9]} />
            <meshStandardMaterial color="#facc15" />
          </mesh>
        </group>
      ))}
    </group>
  );
}

function ControlTower() {
  const radarRef = useRef<THREE.Group>(null);
  const beaconRef = useRef<THREE.MeshStandardMaterial>(null);

  useFrame(({ clock }) => {
    if (radarRef.current) {
      radarRef.current.rotation.y = clock.elapsedTime * 1.4;
    }
    if (beaconRef.current) {
      const pulse = Math.sin(clock.elapsedTime * 4.2) > 0.35 ? 3.5 : 0.3;
      beaconRef.current.emissiveIntensity = pulse;
    }
  });

  // Located at ENU (125, +75) -> Three.js (125, 0, -75)
  return (
    <group position={[125, 0, -75]}>
      {/* Base Operations Building */}
      <mesh position={[0, 3, 0]} castShadow receiveShadow>
        <boxGeometry args={[22, 6, 18]} />
        <meshStandardMaterial color="#475569" roughness={0.75} />
      </mesh>
      <mesh position={[0, 6.2, 0]} castShadow>
        <boxGeometry args={[23, 0.6, 19]} />
        <meshStandardMaterial color="#334155" metalness={0.3} roughness={0.5} />
      </mesh>

      {/* Tapered Octagonal Concrete Shaft */}
      <mesh position={[0, 19, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[3.4, 5.2, 26, 8]} />
        <meshStandardMaterial color="#64748b" roughness={0.7} />
      </mesh>
      {/* Shaft Structural Collar */}
      <mesh position={[0, 31.8, 0]} castShadow>
        <cylinderGeometry args={[6.4, 3.6, 2.2, 8]} />
        <meshStandardMaterial color="#334155" metalness={0.4} roughness={0.5} />
      </mesh>

      {/* Flared Glass Observation Deck */}
      <mesh position={[0, 35.2, 0]} castShadow>
        <cylinderGeometry args={[7.4, 6.2, 4.6, 10]} />
        <meshStandardMaterial
          color="#0284c7"
          emissive="#0c4a6e"
          emissiveIntensity={0.45}
          metalness={0.85}
          roughness={0.12}
          transparent
          opacity={0.78}
        />
      </mesh>
      {/* Inner Warm Control Room Core */}
      <mesh position={[0, 35.0, 0]}>
        <cylinderGeometry args={[4.4, 4.4, 3.4, 10]} />
        <meshStandardMaterial
          color="#fef08a"
          emissive="#f59e0b"
          emissiveIntensity={0.75}
        />
      </mesh>

      {/* Overhanging Roof Canopy */}
      <mesh position={[0, 38.0, 0]} castShadow>
        <cylinderGeometry args={[8.4, 8.0, 1.0, 10]} />
        <meshStandardMaterial color="#1e293b" metalness={0.5} roughness={0.4} />
      </mesh>

      {/* Rotating Primary Surveillance Radar */}
      <group ref={radarRef} position={[0, 39.6, 0]}>
        <mesh position={[0, -0.4, 0]}>
          <cylinderGeometry args={[0.45, 0.55, 1.6, 8]} />
          <meshStandardMaterial color="#94a3b8" metalness={0.6} />
        </mesh>
        <mesh position={[0, 0.5, 0]}>
          <boxGeometry args={[7.2, 0.85, 0.55]} />
          <meshStandardMaterial color="#e2e8f0" metalness={0.5} roughness={0.3} />
        </mesh>
      </group>

      {/* Aviation Obstruction Beacon */}
      <mesh position={[4.5, 39.2, 4.5]}>
        <cylinderGeometry args={[0.12, 0.16, 1.4, 6]} />
        <meshStandardMaterial color="#64748b" />
      </mesh>
      <mesh position={[4.5, 40.0, 4.5]}>
        <sphereGeometry args={[0.35, 10, 10]} />
        <meshStandardMaterial
          ref={beaconRef}
          color="#ef4444"
          emissive="#ef4444"
          emissiveIntensity={2.5}
        />
      </mesh>
    </group>
  );
}

function TerminalAndHangars() {
  return (
    <group>
      {/* Main Terminal Building East of Apron (ENU x=166, y=0) */}
      <group position={[166, 0, 0]}>
        {/* Main Concourse Volume */}
        <mesh position={[0, 5.5, 0]} castShadow receiveShadow>
          <boxGeometry args={[28, 11, 104]} />
          <meshStandardMaterial color="#334155" roughness={0.6} metalness={0.2} />
        </mesh>
        {/* Illuminated Glass Facade facing Apron */}
        <mesh position={[-14.1, 5.8, 0]}>
          <boxGeometry args={[0.2, 6.8, 96]} />
          <meshStandardMaterial
            color="#38bdf8"
            emissive="#0369a1"
            emissiveIntensity={0.4}
            metalness={0.8}
            roughness={0.15}
          />
        </mesh>
        {/* Cantilevered Roof Canopy */}
        <mesh position={[-2.5, 11.4, 0]} castShadow>
          <boxGeometry args={[35, 1.0, 108]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.45} roughness={0.35} />
        </mesh>
        {/* Rooftop HVAC Units */}
        {[-30, 0, 30].map((z) => (
          <mesh key={`hvac-${z}`} position={[4, 12.6, z]} castShadow>
            <boxGeometry args={[7, 1.5, 10]} />
            <meshStandardMaterial color="#64748b" />
          </mesh>
        ))}

        {/* 3 Passenger Jetbridges */}
        {[-36, 0, 36].map((z) => (
          <group key={`jetbridge-${z}`} position={[-22, 4.6, z]}>
            <mesh castShadow>
              <boxGeometry args={[18, 2.6, 2.6]} />
              <meshStandardMaterial color="#94a3b8" metalness={0.4} roughness={0.4} />
            </mesh>
            <mesh position={[-8.5, -2.3, 0]}>
              <cylinderGeometry args={[0.35, 0.45, 4.6, 8]} />
              <meshStandardMaterial color="#475569" />
            </mesh>
          </group>
        ))}
      </group>

      {/* Two Arched Aviation Hangars South-East of Apron */}
      {[115, 165].map((z, idx) => (
        <group key={`hangar-${z}`} position={[136, 0, z]}>
          {/* Hangar Side Walls */}
          <mesh position={[0, 5, -17]} castShadow receiveShadow>
            <boxGeometry args={[38, 10, 2]} />
            <meshStandardMaterial color="#475569" />
          </mesh>
          <mesh position={[0, 5, 17]} castShadow receiveShadow>
            <boxGeometry args={[38, 10, 2]} />
            <meshStandardMaterial color="#475569" />
          </mesh>
          <mesh position={[18, 5, 0]} castShadow receiveShadow>
            <boxGeometry args={[2, 10, 36]} />
            <meshStandardMaterial color="#475569" />
          </mesh>
          {/* Warm Interior Bay Glow */}
          <mesh position={[4, 4.5, 0]}>
            <boxGeometry args={[28, 8.8, 31]} />
            <meshStandardMaterial
              color="#1e293b"
              emissive="#b45309"
              emissiveIntensity={0.22}
            />
          </mesh>
          {/* Corrugated Arch Roof */}
          <mesh
            position={[0, 10, 0]}
            rotation={[0, 0, Math.PI / 2]}
            castShadow
            receiveShadow
          >
            <cylinderGeometry args={[18, 18, 38, 16, 1, false, 0, Math.PI]} />
            <meshStandardMaterial
              color={idx === 0 ? "#64748b" : "#526071"}
              metalness={0.5}
              roughness={0.45}
            />
          </mesh>
          {/* Hangar Apron Connector */}
          <mesh position={[-42, 0.022, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[52, 34]} />
            <meshStandardMaterial color="#2e3847" roughness={0.9} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

function HelipadAndUtilities() {
  const helipadTexture = useMemo(() => createHelipadTexture(), []);
  const windsockRef = useRef<THREE.Group>(null);

  useFrame(({ clock }) => {
    if (windsockRef.current) {
      windsockRef.current.rotation.y = 0.4 + Math.sin(clock.elapsedTime * 1.8) * 0.14;
      windsockRef.current.rotation.z = Math.sin(clock.elapsedTime * 3.1) * 0.08;
    }
  });

  return (
    <group>
      {/* Helipad at ENU (95, -75) -> Three.js (95, 0, +75) */}
      <group position={[95, 0.03, 75]}>
        <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <planeGeometry args={[22, 22]} />
          <meshStandardMaterial map={helipadTexture} roughness={0.85} />
        </mesh>
        {[
          [-10.5, -10.5],
          [10.5, -10.5],
          [-10.5, 10.5],
          [10.5, 10.5],
          [0, -10.8],
          [0, 10.8],
          [-10.8, 0],
          [10.8, 0],
        ].map(([lx, lz], i) => (
          <mesh key={`heli-light-${i}`} position={[lx, 0.22, lz]}>
            <sphereGeometry args={[0.25, 6, 6]} />
            <meshStandardMaterial
              color="#facc15"
              emissive="#facc15"
              emissiveIntensity={2.6}
            />
          </mesh>
        ))}
      </group>

      {/* Fuel Farm & Comms Mast West of Runway (ENU -95, +90 -> Three -95, -90) */}
      <group position={[-95, 0, -90]}>
        <mesh position={[0, 0.25, 0]} receiveShadow>
          <boxGeometry args={[26, 0.5, 24]} />
          <meshStandardMaterial color="#334155" roughness={0.85} />
        </mesh>
        {[-6, 0, 6].map((z) => (
          <mesh
            key={`tank-${z}`}
            position={[-2, 2.4, z]}
            rotation={[0, 0, Math.PI / 2]}
            castShadow
          >
            <cylinderGeometry args={[1.9, 1.9, 12, 16]} />
            <meshStandardMaterial color="#e2e8f0" roughness={0.4} metalness={0.3} />
          </mesh>
        ))}
        {/* Weather / Telemetry Mast */}
        <mesh position={[8, 7, 5]} castShadow>
          <cylinderGeometry args={[0.18, 0.32, 14, 8]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.6} />
        </mesh>
        <mesh position={[8, 14.2, 5]}>
          <sphereGeometry args={[0.3, 8, 8]} />
          <meshStandardMaterial
            color="#f97316"
            emissive="#f97316"
            emissiveIntensity={2.5}
          />
        </mesh>
      </group>

      {/* Animated Windsock near Midfield West */}
      <group position={[-38, 0, 15]}>
        <mesh position={[0, 3.2, 0]} castShadow>
          <cylinderGeometry args={[0.1, 0.14, 6.4, 8]} />
          <meshStandardMaterial color="#e2e8f0" />
        </mesh>
        <group ref={windsockRef} position={[0, 6.2, 0]}>
          <mesh position={[1.4, -0.15, 0]} rotation={[0, 0, Math.PI / 2 - 0.12]}>
            <coneGeometry args={[0.45, 2.8, 10, 1, true]} />
            <meshStandardMaterial
              color="#f97316"
              emissive="#ea580c"
              emissiveIntensity={0.25}
              side={THREE.DoubleSide}
            />
          </mesh>
        </group>
      </group>
    </group>
  );
}

function AirspaceBoundaryMarkers() {
  // Authoritative simulation world bounds: x in [-300, 300], z_three in [-300, 300]
  const corners: [number, number][] = [
    [-300, -300],
    [300, -300],
    [300, 300],
    [-300, 300],
  ];

  const boundaryGeometry = useMemo(() => {
    const pts = [
      new THREE.Vector3(-300, 0.15, -300),
      new THREE.Vector3(300, 0.15, -300),
      new THREE.Vector3(300, 0.15, 300),
      new THREE.Vector3(-300, 0.15, 300),
      new THREE.Vector3(-300, 0.15, -300),
    ];
    return new THREE.BufferGeometry().setFromPoints(pts);
  }, []);

  const lineObject = useMemo(() => {
    const mat = new THREE.LineBasicMaterial({
      color: "#0ea5e9",
      transparent: true,
      opacity: 0.45,
    });
    return new THREE.Line(boundaryGeometry, mat);
  }, [boundaryGeometry]);

  return (
    <group>
      <primitive object={lineObject} />
      {corners.map(([cx, cz], i) => (
        <group key={`bound-corner-${i}`} position={[cx, 0, cz]}>
          <mesh position={[0, 4, 0]}>
            <cylinderGeometry args={[0.35, 0.45, 8, 8]} />
            <meshStandardMaterial color="#1e293b" />
          </mesh>
          <mesh position={[0, 8.2, 0]}>
            <sphereGeometry args={[0.6, 8, 8]} />
            <meshStandardMaterial
              color="#38bdf8"
              emissive="#38bdf8"
              emissiveIntensity={2.0}
            />
          </mesh>
        </group>
      ))}
    </group>
  );
}

export function AirportEnvironment() {
  const runwayTexture = useMemo(() => createRunwayTexture(), []);

  return (
    <group>
      {/* Airfield Terrain Base */}
      <mesh position={[0, -0.04, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[1200, 1200]} />
        <meshStandardMaterial color="#13221c" roughness={0.96} metalness={0.02} />
      </mesh>

      {/* Graded Airfield Turf Inner Apron */}
      <mesh position={[20, -0.01, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[480, 560]} />
        <meshStandardMaterial color="#182b23" roughness={0.95} />
      </mesh>

      {/* Subtle Coordinate Grid aligned to 50m intervals over 600x600m world */}
      <gridHelper args={[600, 12, "#1e3a5f", "#172538"]} position={[0, 0.01, 0]} />

      {/* Main Runway 36 / 18 */}
      <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[36, 440]} />
        <meshStandardMaterial map={runwayTexture} roughness={0.85} metalness={0.05} />
      </mesh>

      {/* Runway Graded Shoulders */}
      <mesh position={[0, 0.015, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[44, 448]} />
        <meshStandardMaterial color="#1e242c" roughness={0.92} />
      </mesh>

      <RunwayLighting />
      <TaxiwaysAndApron />
      <ControlTower />
      <TerminalAndHangars />
      <HelipadAndUtilities />
      <AirspaceBoundaryMarkers />
    </group>
  );
}
