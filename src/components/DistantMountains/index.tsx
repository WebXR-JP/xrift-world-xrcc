import { useMemo } from 'react'
import { BackSide, Color, ShaderMaterial, UniformsUtils } from 'three'

export interface DistantMountainsProps {
  /** ワールドの fog 色（地平線のグローに使う） */
  fogColor?: string
}

/**
 * 地平線の遠くに見える山脈。
 *
 * Skybox と同じ「方向ベース」のシェーダーで描く:
 * 半径 480 の球の内側に、視線方向（方位角・仰角）から山のシルエットを
 * ピクセル単位で計算して描く。
 * - メッシュは滑らかな球だけ（山の形はシェーダーが担当）
 * - 距離や位置に応じて見た目は変わらない（Skybox と同じ安定性）
 * - 稜線より上は discard して Skybox（星空）を見せる
 * - 地平線際だけ控えめな霧のグローを入れ、fog で霞む地面に溶け込ませる
 */
export const DistantMountains: React.FC<DistantMountainsProps> = ({
  fogColor = '#636B81',
}) => {
  const material = useMemo(() => {
    const uniforms = UniformsUtils.merge([
      {
        uFogColor: { value: new Color(fogColor) },
        uPeakDark: { value: new Color('#232b3d') },
        uPeakLight: { value: new Color('#2f3747') },
        uHillColor: { value: new Color('#1c2434') },
      },
    ])
    return new ShaderMaterial({
      uniforms,
      vertexShader: vertexShader,
      fragmentShader: fragmentShader,
      side: BackSide,
      fog: false,
      depthWrite: true,
    })
  }, [fogColor])

  return (
    <mesh material={material} frustumCulled={false} renderOrder={-1}>
      <sphereGeometry args={[480, 48, 24]} />
    </mesh>
  )
}

const vertexShader = /* glsl */ `
  varying vec3 vWorldPosition;

  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPosition = worldPosition.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`

const fragmentShader = /* glsl */ `
  uniform vec3 uFogColor;
  uniform vec3 uPeakDark;
  uniform vec3 uPeakLight;
  uniform vec3 uHillColor;

  varying vec3 vWorldPosition;

  /** 方位角ごとの山頂プロファイル（0..1）。sin の重ね合わせで 2π 連続 */
  float ridgeProfile(float az, float seed) {
    float n =
      sin(az * 3.0 + seed) * 0.5 +
      sin(az * 7.0 + seed * 1.7) * 0.28 +
      sin(az * 13.0 + seed * 2.1) * 0.15 +
      sin(az * 23.0 - seed * 0.7) * 0.07;
    return pow((n + 1.0) / 2.0, 1.8);
  }

  /** 丘の稜線直上の霧の帯の幅（仰角スロープ比） */
  const float HAZE_BAND = 0.02;

  void main() {
    // 視線方向（Skybox と同じく方向だけで決まる → 位置・距離で見た目が変わらない）
    vec3 dir = normalize(vWorldPosition - cameraPosition);
    float az = atan(dir.x, dir.z);
    float elev = dir.y; // 仰角の sin

    // 稜線の仰角スロープ（tan 近似）。
    // 遠い山: 落ち着いた高さ（約6.9°〜16.7°）/ 近い丘: 低く（約1.1°〜4°）
    float farSlope = mix(0.12, 0.29, ridgeProfile(az, 111.0));
    float nearSlope = mix(0.02, 0.07, ridgeProfile(az, 777.0));

    if (elev > farSlope) {
      // 稜線より上は空 → 破棄して Skybox（星空）を見せる
      discard;
    }

    // 霧の基本色（fog 色を山に馴染むよう一段暗く落としたもの）
    vec3 hazeCol = mix(uFogColor, uPeakDark, 0.45);

    // 遠い山の山体: 裾は霧に溶け、稜線に向かってゆっくり濃くなる
    float mT = clamp(
      (elev - nearSlope) / max(farSlope - nearSlope, 0.001),
      0.0,
      1.0
    );
    float mountainDensity = smoothstep(0.0, 0.6, mT);
    vec3 mountainCol = mix(uPeakDark, uPeakLight, pow(mT, 1.6) * 0.6);
    vec3 col = mix(hazeCol, mountainCol, mountainDensity);

    // 近い丘: 稜線より下に暗いシルエット（縁は霧に緩やかに溶ける）
    float hillDensity = 1.0 - smoothstep(nearSlope - 0.02, nearSlope + 0.015, elev);
    col = mix(col, uHillColor, hillDensity * 0.9);

    gl_FragColor = vec4(col, 1.0);

    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`
