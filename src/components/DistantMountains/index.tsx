import { useMemo } from 'react'
import {
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  MeshBasicMaterial,
} from 'three'

export interface DistantMountainsProps {
  /** ワールドの fog 色（山の根元をこの色に溶け込ませる） */
  fogColor?: string
}

interface RidgeSpec {
  /** 山の裾の半径（地面の縁より少し内側） */
  radiusIn: number
  /** 山頂側の半径 */
  radiusOut: number
  /** 山頂の高さの基準（メートル） */
  baseHeight: number
  /** 山頂の高さに足すオフセット（遠い層を常に近い層より上に出すためのマージン） */
  heightOffset?: number
  seed: number
  /** 根元の色（fog 色に合わせる） */
  fogColor: string
  /** 山頂部の色（暗い側 / 明るい側。高さに応じて混ぜる） */
  peakColorDark: string
  peakColorLight: string
  /** 帯の断面プロファイル（半径比 / 高さ比 / fog→peak の混ぜ率）。省略時は遠い層用の緩傾斜 */
  rows?: { rT: number; yT: number; cT: number }[]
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

const SEGMENTS = 180
/** 裾を地面より下まで伸ばして地平線の隙間を塞ぐ */
const BASE_DROP = -6

/**
 * 山脈の環状メッシュを作る。
 * 山頂の高さは sin の重ね合わせ（周期関数なので 2π で継ぎ目なし）。
 * 頂点カラーで「根元=fog色 → 山頂=岩肌色」のグラデーションを焼き、
 * fog なしで描くことで「霞んだ遠景」として読ませる
 */
function buildRidge(spec: RidgeSpec): BufferGeometry {
  const { radiusIn, radiusOut, baseHeight, seed } = spec
  const rng = makeRng(seed)

  const p1 = rng() * Math.PI * 2
  const p2 = rng() * Math.PI * 2
  const p3 = rng() * Math.PI * 2
  const p4 = rng() * Math.PI * 2

  const peakDark = new Color(spec.peakColorDark)
  const peakLight = new Color(spec.peakColorLight)
  const peak = new Color()
  const fogColor = new Color(spec.fogColor)
  const rowColor = new Color()

  const positions: number[] = []
  const colors: number[] = []
  const indices: number[] = []

  // 帯の断面プロファイル。省略時は遠い層用の緩傾斜
  // （fog 色の帯は極端に薄く、すぐに山の色へ落として明部を抑える）
  const rowDefs = spec.rows ?? [
    { rT: 0.0, yT: 0, cT: 0 },
    { rT: 0.35, yT: 0.1, cT: 0.95 },
    { rT: 0.75, yT: 0.6, cT: 1 },
    { rT: 1.0, yT: 1, cT: 1 },
  ]
  const rowCount = rowDefs.length

  for (let i = 0; i <= SEGMENTS; i++) {
    const a = (i / SEGMENTS) * Math.PI * 2

    // 周期リッジノイズ（尖らせるために冪乗）
    let n =
      Math.sin(a * 3 + p1) * 0.5 +
      Math.sin(a * 7 + p2) * 0.28 +
      Math.sin(a * 13 + p3) * 0.15 +
      Math.sin(a * 23 + p4) * 0.07
    const v = Math.pow((n + 1) / 2, 1.8)

    const h = baseHeight * (0.35 + 0.65 * v) + (spec.heightOffset ?? 0)
    const cosA = Math.cos(a)
    const sinA = Math.sin(a)

    peak.lerpColors(peakDark, peakLight, v)

    rowDefs.forEach((row) => {
      const r = radiusIn + (radiusOut - radiusIn) * row.rT
      const y = row.yT === 0 ? BASE_DROP : h * row.yT
      positions.push(cosA * r, y, sinA * r)
      rowColor.lerpColors(fogColor, peak, row.cT)
      colors.push(rowColor.r, rowColor.g, rowColor.b)
    })
  }

  for (let i = 0; i < SEGMENTS; i++) {
    for (let row = 0; row < rowCount - 1; row++) {
      const a = i * rowCount + row
      const b = (i + 1) * rowCount + row
      indices.push(a, b, b + 1, a, b + 1, a + 1)
    }
  }

  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geo.setAttribute('color', new Float32BufferAttribute(colors, 3))
  geo.setIndex(indices)
  return geo
}

/**
 * 地平線の遠くに見える山脈。
 * fog を無効にした unlit のシルエット帯で、根元の色を fog 色に合わせることで
 * 「霧の向こうに山が見える」ように見せる Matte Painting 手法。
 * 2層（遠い層は明るく高く、近い層は暗く低い）で遠近感を作る
 */
export const DistantMountains: React.FC<DistantMountainsProps> = ({
  fogColor = '#636B81',
}) => {
  const layers = useMemo(() => {
    const build = (spec: RidgeSpec) => {
      const geo = buildRidge(spec)
      const mat = new MeshBasicMaterial({
        vertexColors: true,
        fog: false,
        side: DoubleSide,
      })
      return { geo, mat }
    }
    return [
      // 遠い層: 400m まで押し出した高い山脈。
      // 最悪のプレイヤー位置でも最低仰角が近い層の最高仰角を上回るため、
      // 2層の稜線が交差しない（丘と山の間に霧の帯が挟まる）
      build({
        radiusIn: 60,
        radiusOut: 400,
        baseHeight: 110,
        heightOffset: 10,
        seed: 111,
        fogColor,
        peakColorDark: '#282f40',
        peakColorLight: '#2f3747',
      }),
      // 近い層: 暗く、低い丘。最初の25%で急上昇して平らに延長する急傾斜プロファイル
      build({
        radiusIn: 39,
        radiusOut: 170,
        baseHeight: 12,
        heightOffset: 0,
        seed: 777,
        fogColor,
        peakColorDark: '#191f2e',
        peakColorLight: '#202635',
        rows: [
          { rT: 0.0, yT: 0, cT: 0 },
          { rT: 0.25, yT: 0.9, cT: 1 },
          { rT: 0.5, yT: 1, cT: 1 },
          { rT: 1.0, yT: 1, cT: 1 },
        ],
      }),
    ]
  }, [fogColor])

  return (
    <>
      {layers.map(({ geo, mat }, i) => (
        <mesh key={i} geometry={geo} material={mat} frustumCulled={false} />
      ))}
    </>
  )
}
