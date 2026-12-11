import { useMemo } from 'react'
import { BackSide, Color, ShaderMaterial, UniformsUtils } from 'three'

/**
 * 地平線の遠くに見える山脈。
 *
 * Skybox と同じ「方向ベース」のシェーダーで描く:
 * 半径 480 の球の内側に、視線方向（方位角・仰角）から山のシルエットを
 * ピクセル単位で計算して描く。
 * - メッシュは滑らかな球だけ（山の形はシェーダーが担当）
 * - 距離や位置に応じて見た目は変わらない
 * - 奥の山（暗い単色）と手前の山（少し明るい単色）の2枚
 * - 稜線より上は discard して Skybox（星空）を見せる
 */
export const DistantMountains: React.FC = () => {
  const material = useMemo(() => {
    const uniforms = UniformsUtils.merge([
      {
        uNearColor: { value: new Color('#232b3d') },  // 手前の山（一番暗い）
        uMidColor: { value: new Color('#2f3747') },   // 中間の山（中間の明るさ）
        uFarColor: { value: new Color('#39435a') },   // 最奥の山（明るめ）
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
  }, [])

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
  uniform vec3 uNearColor;
  uniform vec3 uMidColor;
  uniform vec3 uFarColor;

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

  void main() {
    // 視線方向（Skybox と同じく方向だけで決まる → 位置・距離で見た目が変わらない）
    vec3 dir = normalize(vWorldPosition - cameraPosition);
    float az = atan(dir.x, dir.z);
    float elev = dir.y; // 仰角の sin

    // 3層の稜線の仰角スロープ（tan 近似）。
    // 手前: 約0.6°〜2.0°（とても低い）/ 中間: 約1.7°〜9.1°（起伏大）/ 最奥: 約7.4°〜12.4°
    float nearSlope = mix(0.01, 0.035, ridgeProfile(az, 777.0));
    float midSlope = mix(0.03, 0.16, ridgeProfile(az, 111.0));
    float farSlope = mix(0.13, 0.22, ridgeProfile(az, 42.0));

    if (elev > farSlope) {
      // 最奥の稜線より上は空 → 破棄して Skybox（星空）を見せる
      discard;
    }

    // 手前の山をベースに、奥の山を順に重ねる（いずれも単色）
    vec3 col = uNearColor;
    // 手前の層の稜線で、その奥の層の色に切り替える（各層の山体が見える範囲になる）
    col = mix(col, uMidColor, smoothstep(nearSlope - 0.0015, nearSlope + 0.0015, elev));
    col = mix(col, uFarColor, smoothstep(midSlope - 0.0015, midSlope + 0.0015, elev));

    gl_FragColor = vec4(col, 1.0);

    // トーンマッピングは適用しない（ACES が山を余計に暗くし、fog や木との
    // 明るさがズレて見えるため）。colorspace_fragment で sRGB 出力にする
    #include <colorspace_fragment>
  }
`
