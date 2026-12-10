import {
  BufferGeometry,
  CanvasTexture,
  Euler,
  Float32BufferAttribute,
  Matrix4,
  PlaneGeometry,
  Quaternion,
  Vector3,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

export interface TreeGeometrySet {
  /** 幹＋枝（position / color） */
  trunk: BufferGeometry
  /** 葉カード（position / uv / normal / color / aPhase） */
  foliage: BufferGeometry
}

// ========== 乱数 ==========

const makeRng = (seed: number) => {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ========== 幹・枝（チューブ） ==========

interface TubeSpec {
  points: Vector3[]
  radii: number[]
  /** 各点の色（表示空間の unlit 値） */
  colors: [number, number, number][]
  sides?: number
}

/**
 * ポリラインに沿って先細りのチューブを作る。
 * unlit 頂点カラーで描くため法線は不要
 */
function buildTube(spec: TubeSpec): BufferGeometry {
  const { points, radii, colors } = spec
  const sides = spec.sides ?? 6
  const segCount = points.length - 1

  const positions: number[] = []
  const cols: number[] = []
  const indices: number[] = []

  const up = new Vector3(0, 1, 0)
  const tangent = new Vector3()
  const normal = new Vector3()
  const binormal = new Vector3()

  for (let i = 0; i <= segCount; i++) {
    const p = points[i]
    // 接線（端点は隣接セグメントで代用）
    if (i === 0) tangent.subVectors(points[1], points[0])
    else if (i === segCount) tangent.subVectors(points[segCount], points[segCount - 1])
    else tangent.subVectors(points[i + 1], points[i - 1])
    tangent.normalize()

    // 接線にほぼ平行な up は使わない
    if (Math.abs(tangent.dot(up)) > 0.95) up.set(1, 0, 0)
    normal.crossVectors(up, tangent).normalize()
    binormal.crossVectors(tangent, normal).normalize()

    const [cr, cg, cb] = colors[i]
    for (let j = 0; j < sides; j++) {
      const a = (j / sides) * Math.PI * 2
      positions.push(
        p.x + (normal.x * Math.cos(a) + binormal.x * Math.sin(a)) * radii[i],
        p.y + (normal.y * Math.cos(a) + binormal.y * Math.sin(a)) * radii[i],
        p.z + (normal.z * Math.cos(a) + binormal.z * Math.sin(a)) * radii[i],
      )
      // 樹皮の模様: 周方向の縦縞 + 高さ方向のうねり（頂点カラーに焼き込むので
      // unlit の実描画でも impostor ベイクでも同じ模様になる）
      const t = i / segCount
      const streak =
        Math.sin(a * 5 + i * 0.8) * 0.6 + Math.sin(a * 9 - i * 1.7) * 0.4
      const band = Math.sin(t * 22 + Math.sin(a * 3.0) * 0.6) * 0.5
      const shade = 1 + streak * 0.13 + band * 0.07
      cols.push(cr * shade, cg * shade, cb * shade)
    }
  }

  for (let i = 0; i < segCount; i++) {
    for (let j = 0; j < sides; j++) {
      const jn = (j + 1) % sides
      const a = i * sides + j
      const b = i * sides + jn
      const c = (i + 1) * sides + j
      const d = (i + 1) * sides + jn
      indices.push(a, b, d, a, d, c)
    }
  }

  // 端面（小さいので単純なファン）
  const capCenter = (point: Vector3, color: [number, number, number]) => {
    const ci = positions.length / 3
    positions.push(point.x, point.y, point.z)
    cols.push(color[0], color[1], color[2])
    return ci
  }

  const bottomCenter = capCenter(points[0], colors[0])
  for (let j = 0; j < sides; j++) {
    indices.push(bottomCenter, j, (j + 1) % sides)
  }
  const topCenter = capCenter(points[segCount], colors[segCount])
  const topRingStart = segCount * sides
  for (let j = 0; j < sides; j++) {
    indices.push(topCenter, topRingStart + ((j + 1) % sides), topRingStart + j)
  }

  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geo.setAttribute('color', new Float32BufferAttribute(cols, 3))
  geo.setIndex(indices)
  return geo
}

// ========== 葉テクスチャ（Canvas 手続き生成） ==========

const LEAF_PALETTE = ['#214116', '#2b4e1b', '#355920', '#436627', '#517432', '#1c3811']

export function createLeafTexture(seed = 7): CanvasTexture {
  const size = 256
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!

  const rng = makeRng(seed)

  // 中心寄りに葉を重ねて被覆率を高く保つ。
  // 被覆率が低いとミップマップでアルファが平均化されて枯れ木化するため、
  // 葉は大まめに多めに描く
  const leafCount = 62
  for (let i = 0; i < leafCount; i++) {
    const a = rng() * Math.PI * 2
    // 外周は疎にしつつ中央部は必ず密に（2層目は中心寄り）
    const r = i < 42
      ? Math.sqrt(rng()) * size * 0.46
      : Math.sqrt(rng()) * size * 0.3
    const cx = size / 2 + Math.cos(a) * r
    const cy = size / 2 + Math.sin(a) * r
    const leafW = size * (0.14 + rng() * 0.13)
    const leafH = size * (0.06 + rng() * 0.05)

    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(rng() * Math.PI)
    ctx.fillStyle = LEAF_PALETTE[Math.floor(rng() * LEAF_PALETTE.length)]
    ctx.globalAlpha = i < 40 ? 1.0 : 0.9 + rng() * 0.1
    ctx.beginPath()
    ctx.ellipse(0, 0, leafW / 2, leafH / 2, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }

  const texture = new CanvasTexture(canvas)
  // unlit 表示色のまま扱うためカラースペース変換はしない
  return texture
}

// ========== 木の生成 ==========

/**
 * 手続き的に「幹＋枝＋葉カード」の木を生成する。
 * ルート（地面）が原点、+Y が上。バリエーションはシードで決まる
 */
export function createRealisticTree(variantSeed: number): TreeGeometrySet {
  const rng = makeRng(variantSeed)

  const trunkParts: BufferGeometry[] = []
  const cardParts: BufferGeometry[] = []
  const cardPartPhases: number[] = []
  const cardPartVertCounts: number[] = []

  const branchClusters: { center: Vector3; radius: number }[] = []

  // --- 幹 ---
  const trunkHeight = 2.5 + rng() * 0.45
  const trunkRadius = 0.13 + rng() * 0.05
  const bendX = (rng() - 0.5) * 0.5
  const bendZ = (rng() - 0.5) * 0.5

  const trunkSegCount = 5
  const trunkPoints: Vector3[] = []
  const trunkRadii: number[] = []
  const trunkColors: [number, number, number][] = []

  for (let i = 0; i <= trunkSegCount; i++) {
    const t = i / trunkSegCount
    trunkPoints.push(new Vector3(bendX * t * t, t * trunkHeight, bendZ * t * t))
    trunkRadii.push(trunkRadius * (1 - 0.7 * t))
    // 表示空間の unlit 色: 根元は暗く、上部は明るく
    const jitter = (rng() - 0.5) * 0.02
    trunkColors.push([
      0.12 + 0.09 * t + jitter,
      0.075 + 0.06 * t + jitter,
      0.045 + 0.04 * t,
    ])
  }

  trunkParts.push(
    buildTube({ points: trunkPoints, radii: trunkRadii, colors: trunkColors }),
  )

  // --- 枝 ---
  const branchCount = 3 + Math.floor(rng() * 3)
  const baseAngle = rng() * Math.PI * 2

  for (let bi = 0; bi < branchCount; bi++) {
    const attachT = 0.5 + (bi / branchCount) * 0.42 + rng() * 0.06
    const attachIndex = Math.min(trunkSegCount, Math.round(attachT * trunkSegCount))
    const start = trunkPoints[attachIndex].clone()
    const yaw = baseAngle + (bi / branchCount) * Math.PI * 2 + (rng() - 0.5) * 0.8
    const pitch = 0.55 + rng() * 0.5
    const length = 0.9 + rng() * 0.7

    const dir = new Vector3(
      Math.cos(yaw) * Math.cos(pitch),
      Math.sin(pitch),
      Math.sin(yaw) * Math.cos(pitch),
    )

    const tip = start
      .clone()
      .addScaledVector(dir, length)
      .add(new Vector3(0, length * 0.25, 0))
    const mid = start
      .clone()
      .lerp(tip, 0.55)
      .add(
        new Vector3(
          (rng() - 0.5) * 0.15,
          length * 0.08,
          (rng() - 0.5) * 0.15,
        ),
      )

    const branchPoints = [start.clone(), mid, tip]
    const r0 = trunkRadii[attachIndex] * 0.55
    const branchRadii = [r0, r0 * 0.6, r0 * 0.3]
    const branchColors: [number, number, number][] = branchPoints.map((_, i) => [
      0.13 + 0.05 * (i / 2),
      0.08 + 0.035 * (i / 2),
      0.05 + 0.02 * (i / 2),
    ])

    trunkParts.push(
      buildTube({
        points: branchPoints,
        radii: branchRadii,
        colors: branchColors,
        sides: 5,
      }),
    )

    // 枝の先端と中間に葉クラスタ
    branchClusters.push({ center: tip.clone(), radius: 0.5 + rng() * 0.25 })
    if (rng() > 0.4) {
      branchClusters.push({
        center: mid.clone().addScaledVector(dir, length * 0.12),
        radius: 0.35 + rng() * 0.2,
      })
    }
  }

  // 幹の上部にもクラスタ
  branchClusters.push({
    center: trunkPoints[trunkSegCount].clone().add(new Vector3(0, 0.25, 0)),
    radius: 0.65 + rng() * 0.2,
  })
  branchClusters.push({
    center: trunkPoints[trunkSegCount - 1]
      .clone()
      .add(new Vector3((rng() - 0.5) * 0.3, 0.35, (rng() - 0.5) * 0.3)),
    radius: 0.4 + rng() * 0.2,
  })

  // --- 葉カード ---
  const cardBase = new PlaneGeometry(1, 1)
  const tmpMat = new Matrix4()
  const tmpQuat = new Quaternion()
  const tmpEuler = new Euler()
  const tmpScl = new Vector3()

  branchClusters.forEach((cluster) => {
    const cardCount = 9 + Math.floor(rng() * 7)

    for (let ci = 0; ci < cardCount; ci++) {
      const geo = cardBase.clone()

      // ランダムな方向にクラスタ内へ配置（やや扁平に）
      const a = rng() * Math.PI * 2
      const elev = (rng() - 0.35) * Math.PI * 0.5
      const dist = cluster.radius * (0.35 + rng() * 0.65)
      const pos = cluster.center
        .clone()
        .add(
          new Vector3(
            Math.cos(a) * Math.cos(elev) * dist,
            Math.sin(elev) * dist * 0.8,
            Math.sin(a) * Math.cos(elev) * dist,
          ),
        )

      // ほぼ水平〜やや斜めの向きにランダム回転
      tmpEuler.set(-1.1 + rng() * 2.0, rng() * Math.PI * 2, (rng() - 0.5) * 1.2)
      tmpQuat.setFromEuler(tmpEuler)

      const cardSize = 0.55 + rng() * 0.45
      tmpScl.set(cardSize, cardSize, cardSize)
      tmpMat.compose(pos, tmpQuat, tmpScl)
      geo.applyMatrix4(tmpMat)

      // UV をランダムに反転してバリエーションを出す
      const uv = geo.attributes.uv
      if (rng() > 0.5) {
        for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i))
      }
      if (rng() > 0.5) {
        for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i))
      }

      // 葉の色合い（暗めの緑 dominant バリエーション）+ クラスタ中心ほど暗い簡易AO
      const brightness = 0.55 + rng() * 0.32
      const d = pos.distanceTo(cluster.center) / cluster.radius
      const ao = 0.55 + 0.45 * Math.min(1, Math.max(0, d))
      const r = brightness * (0.9 + rng() * 0.2) * ao
      const g = brightness * ao
      const b = brightness * (0.75 + rng() * 0.25) * ao

      const vertCount = geo.attributes.position.count
      const cardColors = new Float32Array(vertCount * 3)
      for (let i = 0; i < vertCount; i++) {
        cardColors[i * 3] = r
        cardColors[i * 3 + 1] = g
        cardColors[i * 3 + 2] = b
      }
      geo.setAttribute('color', new Float32BufferAttribute(cardColors, 3))

      // 風の揺れ用のカード単位フェーズ
      const phase = rng() * Math.PI * 2
      const phases = new Float32Array(vertCount).fill(phase)
      geo.setAttribute('aPhase', new Float32BufferAttribute(phases, 1))

      cardParts.push(geo)
      cardPartPhases.push(phase)
      cardPartVertCounts.push(vertCount)
    }
  })

  cardBase.dispose()

  const foliage = mergeGeometries(cardParts)
  cardParts.forEach((g) => g.dispose())

  // マージ後の aPhase: mergeGeometries はパート順に頂点を連結するので、
  // 各パートの頂点数ぶん元のフェーズを並べ直す
  const totalVerts = foliage.attributes.position.count
  const mergedPhases = new Float32Array(totalVerts)
  let cursor = 0
  cardPartVertCounts.forEach((count, partIndex) => {
    const phase = cardPartPhases[partIndex]
    mergedPhases.fill(phase, cursor, cursor + count)
    cursor += count
  })
  foliage.setAttribute('aPhase', new Float32BufferAttribute(mergedPhases, 1))

  const trunk = mergeGeometries(trunkParts)
  trunkParts.forEach((g) => g.dispose())

  return { trunk, foliage }
}
