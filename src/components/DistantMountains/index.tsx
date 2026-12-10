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

  varying vec3 vWorldPosition;

  /** 方位角ごとの山頂プロファイル（0..1）。sin の重ね合わせで 2π 連続 */
  float ridgeProfile(float az, float seed) {
    float n =
      sin(az * 5.0 + seed) * 0.45 +
      sin(az * 11.0 - seed * 1.3) * 0.25 +
      sin(az * 23.0 + seed * 2.1) * 0.15 +
      sin(az * 47.0 - seed * 0.7) * 0.08 +
      sin(az * 89.0 + seed * 0.4) * 0.05;
    return pow((n + 1.0) / 2.0, 2.2);
  }

  void main() {
    // 視線方向（Skybox と同じく方向だけで決まる → 位置・距離で見た目が変わらない）
    vec3 dir = normalize(vWorldPosition - cameraPosition);
    float az = atan(dir.x, dir.z);
    float elev = dir.y; // 仰角の sin

    // 稜線の仰角スロープ（tan 近似）。木々の背に少し見える高さに
    float slope = mix(0.07, 0.30, ridgeProfile(az, 111.0));

    if (elev > slope) {
      // 稜線より上は空 → 破棄して Skybox（星空）を見せる
      discard;
    }

    // 山の山体: 稜線に向かってわずかに明るく（月光）
    float t = clamp(elev / max(slope, 0.001), 0.0, 1.0);
    vec3 col = mix(uPeakDark, uPeakLight, pow(t, 2.0));

    // 地平線際だけ控えめな霧のグロー（fog で霞む地面に溶け込ませる）
    float horizonGlow = smoothstep(0.06, 0.0, elev);
    col = mix(col, uFogColor, horizonGlow * 0.45);

    gl_FragColor = vec4(col, 1.0);

    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`
