import React, { useEffect, useMemo } from 'react';
import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber';
import { Edges, Line, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { getViseJawBoxes } from '../domain/fixtures';
import type {
  GougeSample,
  HolderConfig,
  MotionSegment,
  StlMesh,
  StockHeightfield,
  Vec3,
  VerifyHeatmap,
  ViseConfig,
} from '../domain/types';

export interface ViewerProps {
  mesh: StlMesh;
  width: number;
  height: number;
  stockHeight: number;
  toolDiameter: number;
  holder: HolderConfig;
  vise: ViseConfig;
  motions: MotionSegment[];
  visibleCount: number;
  top: boolean;
  partVisible: boolean;
  pathVisible: boolean;
  toolVisible: boolean;
  stockSimVisible: boolean;
  verifyMode: boolean;
  heightfield: StockHeightfield | null;
  verifyHeatmap: VerifyHeatmap | null;
  gougeSamples: GougeSample[];
  clipPercent: number;
  measureMode: boolean;
  measurePoints: Vec3[];
  onMeasureClick: (pt: Vec3) => void;
}

function computeBounds(props: ViewerProps) {
  const pts: Vec3[] = [
    [0, 0, -props.stockHeight],
    [props.width, props.height, 10],
    ...props.motions.flatMap((m) => [m.from, m.to]),
  ];
  const min: Vec3 = [0, 0, -props.stockHeight];
  const max: Vec3 = [props.width, props.height, 10];
  for (const p of pts) {
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], p[i]);
      max[i] = Math.max(max[i], p[i]);
    }
  }
  const center: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  const size = Math.max(20, max[0] - min[0], max[1] - min[1], max[2] - min[2]);
  return { min, max, center, size };
}

function TopViewSvg(props: ViewerProps) {
  const bounds = computeBounds(props);
  const pad = bounds.size * 0.15;
  const vbWidth = bounds.max[0] - bounds.min[0] + pad * 2;
  const vbHeight = bounds.max[1] - bounds.min[1] + pad * 2;
  const active = props.motions.slice(0, props.visibleCount);
  const lastSeg = active.at(-1);
  const tip = lastSeg?.to;
  const activeD = lastSeg?.toolDiameter ?? props.toolDiameter;
  const jaws = props.vise.enabled
    ? getViseJawBoxes(props.width, props.height, props.stockHeight, props.vise)
    : null;

  return (
    <svg
      className="top-view"
      role="img"
      aria-label="Werkzeugbahn in Draufsicht"
      viewBox={`${bounds.min[0] - pad} ${-bounds.max[1] - pad} ${vbWidth} ${vbHeight}`}
    >
      <defs>
        <pattern id="grid2d" width="10" height="10" patternUnits="userSpaceOnUse">
          <path d="M 10 0 L 0 0 0 10" fill="none" stroke="#253540" strokeWidth="0.25" />
        </pattern>
      </defs>
      <rect
        x={bounds.min[0] - pad}
        y={-bounds.max[1] - pad}
        width={vbWidth}
        height={vbHeight}
        fill="url(#grid2d)"
      />
      {jaws
        ? jaws.map((j, idx) => (
            <rect
              key={`jaw-${idx}`}
              x={j.minX}
              y={-j.maxY}
              width={j.maxX - j.minX}
              height={j.maxY - j.minY}
              fill="#3d4b56"
              fillOpacity="0.45"
              stroke="#6c7f8e"
              strokeWidth="0.8"
              vectorEffect="non-scaling-stroke"
            />
          ))
        : null}
      <rect
        x="0"
        y={-props.height}
        width={props.width}
        height={props.height}
        fill="#2c424e"
        fillOpacity="0.45"
        stroke="#c3a87a"
        strokeWidth="1"
        vectorEffect="non-scaling-stroke"
      />
      {props.pathVisible
        ? active.map((m, idx) => {
            const color =
              m.kind === 'rapid' ? '#d7ad73' : m.kind === 'cut' ? '#8be4cf' : '#6ec6f5';
            return (
              <path
                key={idx}
                d={`M${m.from[0]},${-m.from[1]}L${m.to[0]},${-m.to[1]}`}
                stroke={color}
                strokeWidth={m.kind === 'rapid' ? 0.85 : 1.7}
                strokeDasharray={m.kind === 'rapid' ? '3 3' : undefined}
                vectorEffect="non-scaling-stroke"
              />
            );
          })
        : null}
      {props.gougeSamples.map((g, idx) => (
        <circle
          key={`g-${idx}`}
          cx={g.point[0]}
          cy={-g.point[1]}
          r={bounds.size * 0.011}
          fill="#f07a7a"
          fillOpacity="0.8"
        />
      ))}
      {tip && props.toolVisible ? (
        <g>
          <circle
            cx={tip[0]}
            cy={-tip[1]}
            r={activeD / 2}
            fill="rgba(255, 242, 196, 0.18)"
            stroke="#fff2c4"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
          />
          <circle cx={tip[0]} cy={-tip[1]} r={bounds.size * 0.008} fill="#fff2c4" />
        </g>
      ) : null}
    </svg>
  );
}

class WebGlErrorBoundary extends React.Component<
  { fallback: React.ReactNode; children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed) {
      return (
        <>
          <div className="webgl-note">WebGL nicht verfügbar · nutzbare 2D-Draufsicht</div>
          {this.props.fallback}
        </>
      );
    }
    return this.props.children;
  }
}

function CameraRig({ center, size }: { center: Vec3; size: number }) {
  const { camera } = useThree();
  useEffect(() => {
    camera.up.set(0, 0, 1);
    camera.position.set(center[0] + size * 1.05, center[1] - size * 1.3, center[2] + size * 1.05);
    camera.lookAt(center[0], center[1], center[2]);
    camera.updateProjectionMatrix();
  }, [camera, center, size]);

  return (
    <OrbitControls
      makeDefault
      target={center}
      enableDamping
      minDistance={1}
      maxDistance={size * 12}
    />
  );
}

function CarvedStockMesh({
  hf,
  verifyMode,
  heatmap,
  clipPlanes,
  onPointClick,
}: {
  hf: StockHeightfield;
  verifyMode: boolean;
  heatmap: VerifyHeatmap | null;
  clipPlanes: THREE.Plane[];
  onPointClick?: (e: ThreeEvent<MouseEvent>) => void;
}) {
  const geometry = useMemo(() => {
    const { nx, ny, width, height, stockHeight, zValues } = hf;
    const dx = width / nx;
    const dy = height / ny;

    const geom = new THREE.PlaneGeometry(width, height, nx - 1, ny - 1);
    const pos = geom.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);

    const colTop = new THREE.Color('#7a909e');
    const colCut = new THREE.Color('#56bda5');
    const colDeep = new THREE.Color('#2c7d78');
    // Verify Heatmap colors
    const colOnTarget = new THREE.Color('#42d68a');
    const colExcess = new THREE.Color('#4aa3f0');
    const colGouge = new THREE.Color('#f05d5e');
    const colOutside = new THREE.Color('#52636e');

    for (let i = 0; i < pos.count; i++) {
      const gx = pos.getX(i) + width / 2;
      const gy = pos.getY(i) + height / 2;
      const ix = Math.min(nx - 1, Math.max(0, Math.floor(gx / dx)));
      const iy = Math.min(ny - 1, Math.max(0, Math.floor(gy / dy)));
      const cellIdx = iy * nx + ix;
      const z = zValues[cellIdx];
      pos.setXYZ(i, gx, gy, z);

      let c: THREE.Color;
      if (verifyMode && heatmap) {
        const diff = heatmap.diffValues[cellIdx];
        if (!Number.isFinite(diff)) {
          c = colOutside;
        } else if (diff < -heatmap.toleranceMm) {
          c = colGouge;
        } else if (diff > heatmap.toleranceMm) {
          c = colExcess;
        } else {
          c = colOnTarget;
        }
      } else {
        const depthFrac = Math.min(1, Math.max(0, -z / Math.max(1, stockHeight * 0.5)));
        c = z < -0.05 ? colCut.clone().lerp(colDeep, depthFrac) : colTop;
      }

      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }

    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geom.computeVertexNormals();
    return geom;
  }, [hf, verifyMode, heatmap]);

  useEffect(() => () => geometry.dispose(), [geometry]);

  return (
    <mesh geometry={geometry} onClick={onPointClick}>
      <meshStandardMaterial
        vertexColors
        metalness={0.3}
        roughness={0.5}
        side={THREE.DoubleSide}
        clippingPlanes={clipPlanes}
      />
    </mesh>
  );
}

function Scene3D(props: ViewerProps) {
  const bounds = useMemo(() => computeBounds(props), [props]);

  const clipPlanes = useMemo(() => {
    if (props.clipPercent >= 100) return [];
    const cutX = (props.clipPercent / 100) * props.width;
    return [new THREE.Plane(new THREE.Vector3(-1, 0, 0), cutX)];
  }, [props.clipPercent, props.width]);

  const geometry = useMemo(() => {
    const geom = new THREE.BufferGeometry();
    const pos = props.mesh.positions.slice();
    for (let i = 0; i < pos.length; i += 3) {
      pos[i] -= props.mesh.min[0];
      pos[i + 1] -= props.mesh.min[1];
      pos[i + 2] -= props.mesh.max[2];
    }
    geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geom.computeVertexNormals();
    return geom;
  }, [props.mesh]);

  useEffect(() => () => geometry.dispose(), [geometry]);

  const grouped = useMemo(() => {
    const cut: Vec3[] = [];
    const arc: Vec3[] = [];
    const rapid: Vec3[] = [];
    for (const m of props.motions.slice(0, props.visibleCount)) {
      if (m.kind === 'rapid') rapid.push(m.from, m.to);
      else if (m.kind === 'cut') cut.push(m.from, m.to);
      else arc.push(m.from, m.to);
    }
    return { cut, arc, rapid };
  }, [props.motions, props.visibleCount]);

  const activeSeg = props.motions[Math.max(0, props.visibleCount - 1)];
  const tip = activeSeg?.to;
  const activeDiameter = activeSeg?.toolDiameter ?? props.toolDiameter;
  const toolRadius = Math.max(0.5, activeDiameter / 2);
  const stickout = Math.max(12, props.holder.stickout);
  const holderRadius = Math.max(toolRadius + 2, props.holder.holderDiameter / 2);

  const jaws = useMemo(
    () =>
      props.vise.enabled
        ? getViseJawBoxes(props.width, props.height, props.stockHeight, props.vise)
        : null,
    [props.vise, props.width, props.height, props.stockHeight],
  );

  const handleClick = props.measureMode
    ? (e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
        props.onMeasureClick([e.point.x, e.point.y, e.point.z]);
      }
    : undefined;

  return (
    <>
      <color attach="background" args={['#101b25']} />
      <ambientLight intensity={1.5} />
      <directionalLight position={[50, -80, 150]} intensity={3} />
      <directionalLight position={[-100, 80, 80]} color="#8bb8d8" intensity={2} />
      <CameraRig center={bounds.center} size={bounds.size} />

      <gridHelper
        args={[Math.max(200, bounds.size * 3), 30, '#38505d', '#21333f']}
        rotation={[Math.PI / 2, 0, 0]}
        position={[props.width / 2, props.height / 2, -props.stockHeight - 0.5]}
      />

      {/* Physical Vise Jaws */}
      {jaws
        ? jaws.map((j, idx) => (
            <mesh
              key={`jaw3d-${idx}`}
              position={[(j.minX + j.maxX) / 2, (j.minY + j.maxY) / 2, (j.minZ + j.maxZ) / 2]}
            >
              <boxGeometry args={[j.maxX - j.minX, j.maxY - j.minY, j.maxZ - j.minZ]} />
              <meshStandardMaterial
                color="#4d5d6b"
                metalness={0.7}
                roughness={0.35}
                transparent
                opacity={0.45}
              />
              <Edges color="#7b90a0" lineWidth={0.7} />
            </mesh>
          ))
        : null}

      {/* Stock wireframe */}
      <mesh position={[props.width / 2, props.height / 2, -props.stockHeight / 2]}>
        <boxGeometry args={[props.width, props.height, props.stockHeight]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        <Edges color="#a68c68" lineWidth={0.85} />
      </mesh>

      {/* Carved 2.5D Heightfield Stock Simulation / Soll-Ist Verify Heatmap */}
      {(props.stockSimVisible || props.verifyMode) && props.heightfield ? (
        <CarvedStockMesh
          hf={props.heightfield}
          verifyMode={props.verifyMode}
          heatmap={props.verifyHeatmap}
          clipPlanes={clipPlanes}
          onPointClick={handleClick}
        />
      ) : null}

      {/* Aligned STL Mesh */}
      {props.partVisible ? (
        <mesh geometry={geometry} onClick={handleClick}>
          <meshStandardMaterial
            color="#8bafc0"
            metalness={0.55}
            roughness={0.35}
            transparent
            opacity={props.stockSimVisible || props.verifyMode ? 0.18 : 0.34}
            depthWrite={false}
            side={THREE.DoubleSide}
            clippingPlanes={clipPlanes}
          />
          <Edges threshold={25} color="#91a7ae" lineWidth={0.65} />
        </mesh>
      ) : null}

      {/* Toolpath Lines */}
      {props.pathVisible ? (
        <>
          {grouped.cut.length > 1 ? (
            <Line points={grouped.cut} segments color="#8be4cf" lineWidth={1.7} />
          ) : null}
          {grouped.arc.length > 1 ? (
            <Line points={grouped.arc} segments color="#6ec6f5" lineWidth={1.9} />
          ) : null}
          {grouped.rapid.length > 1 ? (
            <Line
              points={grouped.rapid}
              segments
              color="#d0a572"
              lineWidth={0.85}
              dashed
              dashSize={2}
              gapSize={1.4}
            />
          ) : null}
        </>
      ) : null}

      {/* Gouge sample markers */}
      {props.gougeSamples.map((g, idx) => (
        <mesh key={`g3d-${idx}`} position={g.point}>
          <sphereGeometry args={[bounds.size * 0.009, 10, 10]} />
          <meshBasicMaterial color="#f07a7a" />
        </mesh>
      ))}

      {/* 3D Measurement Pins & Line */}
      {props.measurePoints.map((pt, idx) => (
        <mesh key={`mp-${idx}`} position={pt}>
          <sphereGeometry args={[bounds.size * 0.012, 12, 12]} />
          <meshBasicMaterial color="#ffe066" />
        </mesh>
      ))}
      {props.measurePoints.length === 2 ? (
        <Line points={props.measurePoints} color="#ffe066" lineWidth={2.5} />
      ) : null}

      {/* Live 3D Endmill + Collet Holder */}
      {tip && props.toolVisible ? (
        <group position={tip}>
          <mesh position={[0, 0, stickout / 2]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[toolRadius, toolRadius, stickout, 24]} />
            <meshStandardMaterial
              color="#e8dfb8"
              metalness={0.75}
              roughness={0.25}
              transparent
              opacity={0.88}
            />
          </mesh>
          <mesh position={[0, 0, stickout + 12]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[holderRadius, holderRadius * 0.85, 24, 24]} />
            <meshStandardMaterial color="#4c6473" metalness={0.65} roughness={0.35} transparent opacity={0.85} />
          </mesh>
        </group>
      ) : null}

      <axesHelper args={[Math.min(props.width, props.height) * 0.4]} />
    </>
  );
}

export default function Viewer(props: ViewerProps) {
  if (props.top) {
    return <TopViewSvg {...props} />;
  }
  return (
    <WebGlErrorBoundary fallback={<TopViewSvg {...props} />}>
      <Canvas
        camera={{ fov: 40, near: 0.1, far: 1e6, up: [0, 0, 1] }}
        dpr={[1, 1.8]}
        gl={{ antialias: true, localClippingEnabled: true }}
        fallback={<TopViewSvg {...props} />}
      >
        <Scene3D {...props} />
      </Canvas>
    </WebGlErrorBoundary>
  );
}
