import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import {
  AdditiveBlending,
  BufferGeometry,
  Float32BufferAttribute,
  Points,
  ShaderMaterial,
  Vector3,
} from 'three'

export interface FirefliesProps {
  /** 蛍の数（ワールド全体に散りばめる） */
  count?: number
  /** 散りばめる範囲（中心からの半径・メートル） */
  radius?: number
  /** 飛ぶ高さの範囲（メートル） */
  heightMin?: number
  heightMax?: number
  /** この距離より遠い蛍は光らせない（メートル） */
  visibleDistance?: number
}

interface FlyData {
  /** 固定のアンカー（ワールド座標） */
  anchor: [number, number, number]
  /** 徘徊のパラメータ（軸ごとに異なる周波数・位相でランダムに見せる） */
  freq: [number, number, number, number, number]
  phase: [number, number, number, number, number]
  wander: number
  flicker: number
  flickerPhase: number
}

const makeRng = (seed: number) => {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const _camPos = new Vector3()

/**
 * 蛍のような光の粒子。
 * ワールド全体に固定位置で散りばめ、それぞれがランダムに徘徊する。
 * プレイヤーから遠い個体は光らせない（近くの個体だけ見える）
 */
export const Fireflies: React.FC<FirefliesProps> = ({
  count = 80,
  radius = 34,
  heightMin = 0.4,
  heightMax = 2.4,
  visibleDistance = 26,
}) => {
  const timeRef = useRef(0)
  const pointsRef = useRef<Points>(null)

  const flyData = useMemo<FlyData[]>(
    () => {
      const rng = makeRng(5678)
      return Array.from({ length: count }, () => {
        const angle = rng() * Math.PI * 2
        const dist = radius * (0.15 + rng() * 0.85)
        return {
          anchor: [
            Math.cos(angle) * dist,
            heightMin + rng() * (heightMax - heightMin),
            Math.sin(angle) * dist,
          ] as [number, number, number],
          freq: [
            0.25 + rng() * 0.7,
            0.2 + rng() * 0.6,
            0.25 + rng() * 0.7,
            0.15 + rng() * 0.5,
            0.3 + rng() * 0.5,
          ],
          phase: [
            rng() * Math.PI * 2,
            rng() * Math.PI * 2,
            rng() * Math.PI * 2,
            rng() * Math.PI * 2,
            rng() * Math.PI * 2,
          ],
          wander: 0.8 + rng() * 1.6,
          flicker: 1.2 + rng() * 2.8,
          flickerPhase: rng() * Math.PI * 2,
        }
      })
    },
    [count, radius, heightMin, heightMax],
  )

  const geometry = useMemo(() => {
    const geo = new BufferGeometry()
    geo.setAttribute(
      'position',
      new Float32BufferAttribute(new Float32Array(count * 3), 3),
    )
    geo.setAttribute(
      'aAlpha',
      new Float32BufferAttribute(new Float32Array(count), 1),
    )
    return geo
  }, [count])

  const material = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: {},
        vertexShader: vertexShader,
        fragmentShader: fragmentShader,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        fog: false,
      }),
    [],
  )

  useFrame(({ camera }, delta) => {
    timeRef.current += delta
    const t = timeRef.current

    const geo = pointsRef.current?.geometry
    if (!geo) return
    const pos = geo.attributes.position
    const alp = geo.attributes.aAlpha

    _camPos.copy(camera.position)

    flyData.forEach((fly, i) => {
      const [ax, ay, az] = fly.anchor
      const [f1, f2, f3, f4, f5] = fly.freq
      const [p1, p2, p3, p4, p5] = fly.phase
      const w = fly.wander

      // 円運動ではなく、軸ごとに異なる周波数の揺らぎでランダムに徘徊
      const x = ax + Math.sin(t * f1 + p1) * w + Math.sin(t * f2 + p2) * w * 0.5
      const y = ay + Math.sin(t * f3 + p3) * 0.45 + Math.sin(t * f4 + p4) * 0.2
      const z = az + Math.cos(t * f2 + p4) * w + Math.sin(t * f5 + p5) * w * 0.5
      pos.setXYZ(i, x, y, z)

      // プレイヤーから遠い個体は光らせない（近くの個体だけ見える）
      const dx = x - _camPos.x
      const dy = y - _camPos.y
      const dz = z - _camPos.z
      const distSq = dx * dx + dy * dy + dz * dz
      const near = distSq < visibleDistance * visibleDistance ? 1 : 0

      // 明滅
      const flicker =
        0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * fly.flicker + fly.flickerPhase))
      alp.setX(i, flicker * near)
    })

    pos.needsUpdate = true
    alp.needsUpdate = true
  })

  return (
    <points ref={pointsRef} geometry={geometry} material={material} frustumCulled={false} />
  )
}

const vertexShader = /* glsl */ `
  attribute float aAlpha;

  varying float vAlpha;

  void main() {
    vAlpha = aAlpha;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    // 距離で減衰するポイントサイズ（上限・下限をクランプ）
    gl_PointSize = clamp(110.0 / max(-mvPosition.z, 0.1), 1.5, 9.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`

const fragmentShader = /* glsl */ `
  varying float vAlpha;

  void main() {
    // 柔らかい円形のグロー
    float d = length(gl_PointCoord - 0.5);
    float glow = smoothstep(0.5, 0.05, d);
    // 中心は明るく
    float core = smoothstep(0.22, 0.0, d);

    vec3 col = mix(vec3(0.55, 0.85, 0.35), vec3(0.85, 1.0, 0.7), core);
    float alpha = glow * vAlpha;

    if (alpha < 0.01) discard;
    gl_FragColor = vec4(col * alpha, alpha);

    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`
