import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import {
  AdditiveBlending,
  BufferGeometry,
  Float32BufferAttribute,
  Points,
  ShaderMaterial,
} from 'three'

export interface FirefliesProps {
  /** 蛍の数 */
  count?: number
  /** プレイヤー周囲の散らばり半径（メートル） */
  radius?: number
  /** 飛ぶ高さの範囲（メートル） */
  heightMin?: number
  heightMax?: number
}

interface FlyData {
  angle: number
  dist: number
  height: number
  drift: number
  phase: number
  flicker: number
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

/**
 * 蛍のような光の粒子。
 * 少数のプールをプレイヤーの周囲に配置し、ゆっくり漂わせる。
 * 遠くへ飛んだ個体はプレイヤー近くに戻るため、常に自分の近くだけ描画される
 */
export const Fireflies: React.FC<FirefliesProps> = ({
  count = 32,
  radius = 22,
  heightMin = 0.4,
  heightMax = 2.2,
}) => {
  const timeRef = useRef(0)
  const pointsRef = useRef<Points>(null)

  const flyData = useMemo<FlyData[]>(
    () => {
      const rng = makeRng(1234)
      return Array.from({ length: count }, () => ({
        angle: rng() * Math.PI * 2,
        dist: radius * (0.25 + rng() * 0.75),
        height: heightMin + rng() * (heightMax - heightMin),
        drift: 0.25 + rng() * 0.6,
        phase: rng() * Math.PI * 2,
        flicker: 1.5 + rng() * 3.5,
      }))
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

    flyData.forEach((fly, i) => {
      // プレイヤー（カメラ）の周囲をゆっくり漂う
      const a = fly.angle + t * fly.drift * 0.35
      const wob = Math.sin(t * fly.drift + fly.phase) * 0.35
      pos.setXYZ(
        i,
        camera.position.x + Math.cos(a) * fly.dist + wob,
        camera.position.y - 1.4 + fly.height + Math.sin(t * fly.drift * 0.8 + fly.phase) * 0.35,
        camera.position.z + Math.sin(a) * fly.dist + wob * 0.7,
      )
      // 明滅
      alp.setX(
        i,
        0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * fly.flicker + fly.phase * 3.0)),
      )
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
    gl_PointSize = clamp(90.0 / max(-mvPosition.z, 0.1), 1.0, 7.0);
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
