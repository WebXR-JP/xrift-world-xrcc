import { useState } from "react";
import { Interactable, Mirror } from "@xrift/world-components";

export interface MirrorWithSwitchProps {
  /** スイッチの Interactable id（ワールド内で一意） */
  switchId?: string;
  position?: [number, number, number];
  rotation?: [number, number, number];
  size?: [number, number];
  textureResolution?: number;
  /** Mirror コンポーネントの LOD 切り替え距離（メートル） */
  lodDistance?: number;
  /** 反射の色（数値形式） */
  color?: number;
}

/**
 * オンオフスイッチ付きの鏡。
 * スイッチ状態はローカル（このユーザーだけ）に反映され、デフォルトはオフ。
 * オフの間は鏡面が灰色の板になる。
 */
export const MirrorWithSwitch: React.FC<MirrorWithSwitchProps> = ({
  switchId = "mirror-switch",
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  size = [1.5, 2],
  textureResolution,
  lodDistance = 30,
  color,
}) => {
  const [power, setPower] = useState(false);

  return (
    <group position={position} rotation={rotation}>
      {power ? (
        <Mirror
          position={[0, 0, 0]}
          rotation={[0, 0, 0]}
          size={size}
          textureResolution={textureResolution}
          lodDistance={lodDistance}
          color={color}
        />
      ) : (
        <mesh>
          <planeGeometry args={size} />
          <meshBasicMaterial color="#636B81" />
        </mesh>
      )}
      <MirrorSwitch
        id={`${switchId}-switch`}
        offset={[size[0] / 2 - 0.13, -size[1] / 2 + 0.18]}
        power={power}
        onToggle={() => setPower(!power)}
      />
    </group>
  );
};

const SWITCH_PLATE: [number, number, number] = [0.14, 0.21, 0.02];
const KNOB_SIZE: [number, number, number] = [0.08, 0.08, 0.04];
const KNOB_TRAVEL = 0.045;

const MirrorSwitch: React.FC<{
  id: string;
  offset: [number, number];
  power: boolean;
  onToggle: () => void;
}> = ({ id, offset, power, onToggle }) => {
  return (
    <Interactable
      id={id}
      onInteract={onToggle}
      interactionText={power ? "鏡をオフにする" : "鏡をオンにする"}
    >
      <group position={[offset[0], offset[1], 0.01]}>
        {/* スイッチ板 */}
        <mesh>
          <boxGeometry args={SWITCH_PLATE} />
          <meshStandardMaterial color="#3a3f4a" metalness={0.2} roughness={0.6} />
        </mesh>
        {/* ノブ（オンで上、オフで下に動く） */}
        <mesh position={[0, power ? KNOB_TRAVEL : -KNOB_TRAVEL, 0.03]}>
          <boxGeometry args={KNOB_SIZE} />
          <meshStandardMaterial
            color={power ? "#4ade80" : "#94a3b8"}
            emissive={power ? "#22c55e" : "#000000"}
            emissiveIntensity={power ? 0.5 : 0}
            metalness={0.4}
            roughness={0.4}
          />
        </mesh>
      </group>
    </Interactable>
  );
};
