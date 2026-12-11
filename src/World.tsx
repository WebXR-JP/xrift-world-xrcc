import {
  SpawnPoint,
  ScreenShareDisplay,
  useXRift,
} from "@xrift/world-components";
import { RigidBody } from "@react-three/rapier";
import { useThree } from "@react-three/fiber";
import { useLayoutEffect } from "react";
import { Fog } from "three";
import { BackgroundAudio } from "./components/BackgroundAudio";
import { Bonfire } from "./components/Bonfire";
import { DistantMountains } from "./components/DistantMountains";
import { EntranceSignboard } from "./components/EntranceSignboard";
import { Fireflies } from "./components/Fireflies";
import { Grass } from "./components/Grass";
import { Ground } from "./components/Ground";
import { Skybox } from "./components/Skybox";
import { StreetLight } from "./components/StreetLight";
import { Trees } from "./components/Trees";
import { TrendingPortals } from "./components/TrendingPortals";
import { VideoWall } from "./components/VideoWall";
import { WoodenSignboard } from "./components/WoodenSignboard";
import { COLORS, WORLD_CONFIG } from "./constants";

// 同じ角に並ぶポータル同士の間隔
const PORTAL_SPACING = 2.5;

// x, z は角の方向（±1）、rotationY はワールド中心を向く回転
// 行き先は XRift の「トレンド」上位ワールド（/api/worlds?sort=trending）。
// 北東に1〜3位、南西に4〜6位を並べる
const PORTAL_CORNERS = [
  {
    // 北東（スポーンから歩くと1位から順に見えるよう行内を反転）
    x: 1,
    z: -1,
    rotationY: -Math.PI / 4,
    startIndex: 0,
    reversed: true,
  },
  {
    // 南西
    x: -1,
    z: 1,
    rotationY: (Math.PI * 3) / 4,
    startIndex: 3,
    reversed: false,
  },
] as const;

export interface WorldProps {
  position?: [number, number, number];
  scale?: number;
}

export const World: React.FC<WorldProps> = ({
  position = [0, 0, 0],
  scale = 1,
}) => {
  const worldSize = WORLD_CONFIG.size * scale;

  const { scene } = useThree();
  const { baseUrl } = useXRift();
  useLayoutEffect(() => {
    // fog は一番暗い色の山（#232b3d）に合わせる
    scene.fog = new Fog("#232b3d", 20, 80);
    return () => {
      scene.fog = null;
    };
  }, [scene]);

  return (
    <group position={position} scale={scale}>
      {/* Skybox - 360度パノラマ背景 */}
      <Skybox radius={500} />

      {/* 遠景の山（方向ベースのシェーダー。奥の山=暗い単色 / 手前の山=少し明るい単色） */}
      <DistantMountains />

      {/* 蛍（プレイヤーの周囲に少数だけ漂う） */}
      <Fireflies count={32} />

      {/* 環境光 */}
      <ambientLight intensity={0.4} color="#b6e4ff" />

      {/* BGM - 虫の鳴き声 */}
      <BackgroundAudio src="insects_sing_in_fall.mp3" volume={0.01} loop />

      {/* プレイヤーのスポーン地点（小道の先） */}
      <SpawnPoint position={[worldSize * 1.2, 0, worldSize * 1.2]} yaw={45} />

      {/* 地面（茶色・全面） */}
      <RigidBody type="fixed" colliders="trimesh" restitution={0} friction={0}>
        <Ground
          radius={worldSize * 2}
          color="#B5651D"
          outerColor="#4a8f3c"
          colorRadius={worldSize * 1.05}
          position={[0, 0, 0]}
          noiseScale={0.3}
          noiseIntensity={0.5}
        />
      </RigidBody>

      {/* 木（ impostor 化で本数コストがほぼゼロなので密度を上げている）
          ※独自カリング（impostor LOD）を一時的にオフ: 全木を実ジオメトリで描く */}
      <Trees
        count={500}
        innerRadius={worldSize * 1.1}
        outerRadius={worldSize * 1.9}
        impostorDistance={10000}
      />

      {/* 草 */}
      <Grass
        count={10000}
        innerRadius={worldSize * 1.05}
        outerRadius={worldSize * 1.95}
      />

      {/* たき火（中央） */}
      <Bonfire />

      {/* 木の看板（画面共有用） */}
      <WoodenSignboard position={[-5, 0, -5]} rotation={[0, Math.PI / 4, 0]}>
        <ScreenShareDisplay
          id="screen-share-board"
          width={4.5}
          placeholderImageUrl={`${baseUrl}thumbnail-placeholder.jpg`}
        />
      </WoodenSignboard>

      {/* 壁 + VideoPlayer */}
      <VideoWall
        id="video-north"
        position={[0, 0, -worldSize * 0.85]}
        color={COLORS.wall}
      />
      <VideoWall
        id="video-south"
        position={[0, 0, worldSize * 0.85]}
        rotation={[0, Math.PI, 0]}
        color={COLORS.wall}
      />
      <VideoWall
        id="video-east"
        position={[worldSize * 0.85, 0, 0]}
        rotation={[0, -Math.PI / 2, 0]}
        color={COLORS.wall}
      />
      <VideoWall
        id="video-west"
        position={[-worldSize * 0.85, 0, 0]}
        rotation={[0, Math.PI / 2, 0]}
        color={COLORS.wall}
      />

      {/* ポータル（北東・南西の照明の間に3基ずつ） */}
      {PORTAL_CORNERS.map(({ startIndex, reversed, x, z, rotationY }) => (
        <TrendingPortals
          key={startIndex}
          startIndex={startIndex}
          count={3}
          reversed={reversed}
          spacing={PORTAL_SPACING}
          position={[x * worldSize * 0.6, 0, z * worldSize * 0.6]}
          rotation={[0, rotationY, 0]}
        />
      ))}

      {/* 入口の看板（ロゴ・TagBoard・ミラー） */}
      <EntranceSignboard
        position={[worldSize * 1.05 - 2, 0, worldSize * 1.05 + 2]}
        rotation={[0, Math.PI * 0.75, 0]}
      />

      {/* 道沿いの照明 */}
      <StreetLight position={[worldSize * 0.85 - 2, 0, worldSize * 0.85 + 2]} />
      <StreetLight position={[worldSize * 1.05 + 2, 0, worldSize * 1.05 - 2]} />

      {/* 照明（北東） */}
      <StreetLight position={[worldSize * 0.45, 0, -worldSize * 0.75]} />
      <StreetLight position={[worldSize * 0.75, 0, -worldSize * 0.45]} />

      {/* 照明（北西） */}
      <StreetLight position={[-worldSize * 0.45, 0, -worldSize * 0.75]} />
      <StreetLight position={[-worldSize * 0.75, 0, -worldSize * 0.45]} />

      {/* 照明（南東） */}
      <StreetLight position={[worldSize * 0.45, 0, worldSize * 0.75]} />
      <StreetLight position={[worldSize * 0.75, 0, worldSize * 0.45]} />

      {/* 照明（南西） */}
      <StreetLight position={[-worldSize * 0.45, 0, worldSize * 0.75]} />
      <StreetLight position={[-worldSize * 0.75, 0, worldSize * 0.45]} />

    </group>
  );
};
