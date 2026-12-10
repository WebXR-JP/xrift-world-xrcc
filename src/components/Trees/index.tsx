import { useMemo, useRef, useState, useLayoutEffect, useEffect } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import {
  BufferGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
  Vector3,
  Group,
} from 'three'
import { MarchingCubes } from 'three/examples/jsm/objects/MarchingCubes.js'
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { bakeOctahedralImpostor, type BakedOctahedralImpostor } from '../../lib/octahedralImpostor'

export interface TreesProps {
  count?: number
  innerRadius: number
  outerRadius: number
  excludeAngleStart?: number
  excludeAngleEnd?: number
  /** この距離より遠い木をオクタヘドラルインポスターに切り替える（メートル） */
  impostorDistance?: number
}

interface TreePosition {
  x: number
  z: number
  scale: number
  rotation: number
}

const SEED = 12345

const seededRandom = (i: number, seed = SEED) => {
  const x = Math.sin(seed + i * 9999) * 10000
  return x - Math.floor(x)
}

const generateTreePositions = (
  count: number,
  innerRadius: number,
  outerRadius: number,
  excludeAngleStart?: number,
  excludeAngleEnd?: number,
): TreePosition[] => {
  const positions: TreePosition[] = []

  for (let i = 0; i < count; i++) {
    const angle = seededRandom(i * 2) * Math.PI * 2
    const radius =
      innerRadius + seededRandom(i * 2 + 1) * (outerRadius - innerRadius)
    const x = Math.cos(angle) * radius
    const z = Math.sin(angle) * radius

    if (excludeAngleStart !== undefined && excludeAngleEnd !== undefined) {
      const treeAngle = Math.atan2(z, x)
      if (
        treeAngle > excludeAngleStart &&
        treeAngle < excludeAngleEnd &&
        radius > innerRadius * 0.9
      ) {
        continue
      }
    }

    positions.push({
      x,
      z,
      scale: 0.7 + seededRandom(i * 3) * 0.6,
      rotation: seededRandom(i * 4) * Math.PI * 2,
    })
  }
  return positions
}

// ========== I. MarchingCubes による有機的ジオメトリ生成 ==========

/**
 * Blender の Volume ワークフローを MarchingCubes（メタボール）で再現:
 *
 * 1. ベース球内部にランダムな点を散布 (Distribute Points in Volume)
 * 2. ノイズで位置をずらす (Set Position + Noise Texture, 0.5を引いて中心維持)
 * 3. 各点にランダム半径のメタボールを配置 (Points to Volume + Random Value)
 * 4. MarchingCubes で等値面を抽出 (Volume to Mesh)
 *    → 個々の球が溶け合った滑らかで有機的なメッシュが生成される
 * 5. 表面にディテールノイズを選択的に適用 (II. 表面ディテール)
 */
const createFoliageGeometry = (variantSeed: number): BufferGeometry => {
  const rng = (i: number) => {
    const x = Math.sin(variantSeed + i * 7919) * 10000
    return x - Math.floor(x)
  }

  // 解像度の最適化: 低スペック端末を考慮して解像度を下げる
  // resolution=40 でフラットシェーディングと組み合わせれば十分な見た目
  const resolution = 16
  const dummyMat = new MeshBasicMaterial()
  const mc = new MarchingCubes(resolution, dummyMat, false, false, 20000)
  mc.isolation = 80

  // I. ポイント散布 + ノイズオフセット + ランダム半径のメタボール配置
  const blobCount = 7 + Math.floor(rng(0) * 3) // 7〜9個の塊
  for (let i = 0; i < blobCount; i++) {
    // ベース球内部に均一散布（cube root で体積均一分布）
    const theta = rng(i * 10 + 2) * Math.PI * 2
    const phi = Math.acos(2 * rng(i * 10 + 3) - 1)
    const r = Math.pow(rng(i * 10 + 4), 0.33) * 0.2

    let bx = 0.5 + r * Math.sin(phi) * Math.cos(theta)
    let by = 0.5 + r * Math.sin(phi) * Math.sin(theta) * 0.5 // Y を潰す
    let bz = 0.5 + r * Math.cos(phi)

    // ノイズで位置をずらす（0.5を引いて中心からずれないように）
    bx += (rng(i * 10 + 5) - 0.5) * 0.1
    by += (rng(i * 10 + 6) - 0.5) * 0.06
    bz += (rng(i * 10 + 7) - 0.5) * 0.1

    // 塊ごとにランダムなサイズ (Points to Volume の Radius + Random Value)
    const strength = 0.3 + rng(i * 10 + 1) * 0.5
    mc.addBall(bx, by, bz, strength, 12)
  }

  // Volume to Mesh: マーチングキューブで等値面を抽出
  mc.update()

  // ジオメトリ抽出（mc.count = 頂点数、内部バッファから必要部分をコピー）
  const srcPos = mc.geometry.getAttribute('position').array as Float32Array
  const vertCount = mc.count

  const rawGeo = new BufferGeometry()
  rawGeo.setAttribute(
    'position',
    new Float32BufferAttribute(srcPos.slice(0, vertCount * 3), 3),
  )
  // MarchingCubes は頂点非共有の三角形群（vertex soup）を出力するため、
  // mergeVertices で重複頂点を結合しインデックスジオメトリに変換する
  // → 隣接三角形が頂点を共有し、ディスプレイスメントで隙間が生じない
  const geo = mergeVertices(rawGeo)
  rawGeo.dispose()
  geo.computeVertexNormals()

  // II. 表面ディテール（葉の質感）の追加
  // 正規化済み法線を使って頂点を変位させ、葉のガサガサ感を再現
  const pos = geo.attributes.position
  const norm = geo.attributes.normal
  const mergedVertCount = pos.count
  for (let i = 0; i < mergedVertCount; i++) {
    const px = pos.getX(i)
    const py = pos.getY(i)
    const pz = pos.getZ(i)

    // Selection: Boolean 形式の閾値で選択的にディテールを適用
    // → 「ディテールが激しい部分」と「元の滑らかな部分」が混在しメリハリが出る
    const applyDetail = rng(i + 500) > 0.4
    if (!applyDetail) continue

    // 正規化済みの法線方向（単位ベクトル）
    const nx = norm.getX(i)
    const ny = norm.getY(i)
    const nz = norm.getZ(i)

    // ノイズで葉の凹凸感を出す（1レイヤーに簡略化）
    const freq = 14.0
    const n1 =
      Math.sin(px * freq + variantSeed) *
      Math.cos(py * freq * 1.1 + variantSeed * 0.7) *
      Math.sin(pz * freq * 0.9 + variantSeed * 1.3)

    const displacement = n1 * 0.07
    pos.setX(i, px + nx * displacement)
    pos.setY(i, py + ny * displacement)
    pos.setZ(i, pz + nz * displacement)
  }

  // フラットシェーディング用:
  // 1. toNonIndexed() で各面に独自の頂点を持たせる
  // 2. computeVertexNormals() で面法線を計算（頂点非共有なので各面がフラットになる）
  // → 各三角形が1色になり、パキッとしたセルシェーディングが実現される
  const flatGeo = geo.toNonIndexed()
  geo.dispose()
  flatGeo.computeVertexNormals()

  // MarchingCubes リソース解放
  dummyMat.dispose()
  mc.geometry.dispose()

  return flatGeo
}

// ========== III. アニメ調セルシェーディング ==========

// セルランプの再現用（foliageFS / trunkFS と同じ値）
const CEL_LIGHT_DIR = new Vector3(0.5, 0.6, 0.4).normalize()

/**
 * セルシェーディング結果を頂点カラーとして焼き込む。
 * インポスターのベイク（unlit + vertexColors）で実物と同じ色に見せるためのもの。
 * 実描画用のカスタムシェーダは color 属性を参照しないため影響はない
 */
const applyCelVertexColors = (geo: BufferGeometry, kind: 'foliage' | 'trunk'): void => {
  const pos = geo.attributes.position
  const norm = geo.attributes.normal
  const colors = new Float32Array(pos.count * 3)

  for (let i = 0; i < pos.count; i++) {
    const nx = norm.getX(i)
    const ny = norm.getY(i)
    const nz = norm.getZ(i)
    const len = Math.hypot(nx, ny, nz) || 1
    const NdotL =
      ((nx / len) * CEL_LIGHT_DIR.x +
        (ny / len) * CEL_LIGHT_DIR.y +
        (nz / len) * CEL_LIGHT_DIR.z) *
        0.5 +
      0.5

    let r: number, g: number, b: number
    if (kind === 'foliage') {
      if (NdotL < 0.3) { r = 0.01; g = 0.03; b = 0.01 }
      else if (NdotL < 0.5) { r = 0.02; g = 0.08; b = 0.02 }
      else if (NdotL < 0.7) { r = 0.05; g = 0.14; b = 0.03 }
      else { r = 0.09; g = 0.2; b = 0.05 }
    } else {
      if (NdotL > 0.5) { r = 0.14; g = 0.09; b = 0.05 }
      else { r = 0.06; g = 0.03; b = 0.02 }
    }

    // colorShift = 0.5（中央値）の hue オフセット
    r += 0.0025
    g += 0.0075
    colors[i * 3] = r
    colors[i * 3 + 1] = g
    colors[i * 3 + 2] = b
  }

  geo.setAttribute('color', new Float32BufferAttribute(colors, 3))
}

const foliageVS = `
  #include <common>
  #include <fog_pars_vertex>

  uniform float uTime;
  attribute float aColorShift;

  varying vec3 vNormal;
  varying vec3 vWorldPosition;
  varying float vColorShift;

  void main() {
    vColorShift = aColorShift;

    #ifdef USE_INSTANCING
      vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
      vNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
    #else
      vec4 worldPos = modelMatrix * vec4(position, 1.0);
      vNormal = normalize(normalMatrix * normal);
    #endif

    // 風の揺れ
    float sway = sin(uTime * 0.6 + worldPos.x * 0.3 + worldPos.z * 0.2) * 0.08;
    worldPos.x += sway;
    worldPos.z += sway * 0.5;

    vWorldPosition = worldPos.xyz;
    vec4 mvPosition = viewMatrix * worldPos;
    gl_Position = projectionMatrix * mvPosition;

    #include <fog_vertex>
  }
`

// Shader to RGB → Color Ramp (Constant)
const foliageFS = `
  #include <common>
  #include <fog_pars_fragment>

  varying vec3 vNormal;
  varying float vColorShift;

  const vec3 COLOR_SHADOW    = vec3(0.01, 0.03, 0.01);
  const vec3 COLOR_DARK      = vec3(0.02, 0.08, 0.02);
  const vec3 COLOR_MID       = vec3(0.05, 0.14, 0.03);
  const vec3 COLOR_HIGHLIGHT = vec3(0.09, 0.20, 0.05);

  void main() {
    vec3 normal = normalize(vNormal);

    vec3 lightDir = normalize(vec3(0.5, 0.6, 0.4));
    float NdotL = dot(normal, lightDir) * 0.5 + 0.5;

    vec3 cel;
    if (NdotL < 0.3) cel = COLOR_SHADOW;
    else if (NdotL < 0.5) cel = COLOR_DARK;
    else if (NdotL < 0.7) cel = COLOR_MID;
    else cel = COLOR_HIGHLIGHT;

    cel += mix(vec3(0.01, 0.005, -0.005), vec3(-0.005, 0.01, 0.005), vColorShift);

    gl_FragColor = vec4(cel, 1.0);
    #include <fog_fragment>
  }
`

const trunkVS = `
  #include <common>
  #include <fog_pars_vertex>

  varying vec3 vNormal;
  varying vec3 vWorldPosition;

  void main() {
    #ifdef USE_INSTANCING
      vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
      vNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
    #else
      vec4 worldPos = modelMatrix * vec4(position, 1.0);
      vNormal = normalize(normalMatrix * normal);
    #endif

    vWorldPosition = worldPos.xyz;
    vec4 mvPosition = viewMatrix * worldPos;
    gl_Position = projectionMatrix * mvPosition;

    #include <fog_vertex>
  }
`

const trunkFS = `
  #include <common>
  #include <fog_pars_fragment>
  varying vec3 vNormal;

  const vec3 TRUNK_DARK  = vec3(0.06, 0.03, 0.02);
  const vec3 TRUNK_LIGHT = vec3(0.14, 0.09, 0.05);

  void main() {
    vec3 normal = normalize(vNormal);
    vec3 lightDir = normalize(vec3(0.5, 0.6, 0.4));
    float NdotL = dot(normal, lightDir) * 0.5 + 0.5;

    vec3 col = NdotL > 0.5 ? TRUNK_LIGHT : TRUNK_DARK;

    gl_FragColor = vec4(col, 1.0);
    #include <fog_fragment>
  }
`

// ========== IV. バリエーションと仕上げ ==========

// シード値の外部出力: コピーした木がすべて異なる形状
const VARIANT_COUNT = 4

export const Trees: React.FC<TreesProps> = ({
  count = 160,
  innerRadius,
  outerRadius,
  excludeAngleStart = Math.PI / 8,
  excludeAngleEnd = (Math.PI * 3) / 8,
  impostorDistance = 40,
}) => {
  const { gl } = useThree()
  const foliageRefs = useRef<(InstancedMesh | null)[]>([])
  const impostorRefs = useRef<(InstancedMesh | null)[]>([])
  const trunkRef = useRef<InstancedMesh>(null)

  const treePositions = useMemo(
    () =>
      generateTreePositions(
        count,
        innerRadius,
        outerRadius,
        excludeAngleStart,
        excludeAngleEnd,
      ),
    [count, innerRadius, outerRadius, excludeAngleStart, excludeAngleEnd],
  )

  // 4バリアントの樹冠ジオメトリ（異なるシードで異なる有機的形状）
  const foliageGeos = useMemo(
    () =>
      Array.from({ length: VARIANT_COUNT }, (_, i) => {
        const geo = createFoliageGeometry(SEED + i * 1000)
        applyCelVertexColors(geo, 'foliage')
        return geo
      }),
    [],
  )

  const trunkGeo = useMemo(() => {
    const geo = new CylinderGeometry(0.15, 0.3, 2.4, 8)
    applyCelVertexColors(geo, 'trunk')
    return geo
  }, [])

  const foliageMat = useMemo(
    () =>
      new ShaderMaterial({
        vertexShader: foliageVS,
        fragmentShader: foliageFS,
        uniforms: UniformsUtils.merge([
          UniformsLib.fog,
          { uTime: { value: 0 } },
        ]),
        fog: true,
      }),
    [],
  )

  const trunkMat = useMemo(
    () =>
      new ShaderMaterial({
        vertexShader: trunkVS,
        fragmentShader: trunkFS,
        uniforms: UniformsUtils.merge([UniformsLib.fog]),
        fog: true,
      }),
    [],
  )

  // 木をバリアントごとにグループ分け（Object Info Random でランダム割り当て）
  const treeVariant = useMemo(
    () =>
      treePositions.map((_, i) =>
        Math.floor(seededRandom(i * 5 + 200) * VARIANT_COUNT),
      ),
    [treePositions],
  )

  const variantGroups = useMemo(() => {
    const groups: TreePosition[][] = Array.from(
      { length: VARIANT_COUNT },
      () => [],
    )
    treePositions.forEach((tree, i) => {
      groups[treeVariant[i]].push(tree)
    })
    return groups
  }, [treePositions, treeVariant])

  // インスタンス行列セットアップ
  useLayoutEffect(() => {
    const tMesh = trunkRef.current
    if (!tMesh) return

    const mat = new Matrix4()
    const pos = new Vector3()
    const quat = new Quaternion()
    const scl = new Vector3()
    const yAxis = new Vector3(0, 1, 0)

    // 各バリアントの葉インスタンスをセットアップ
    variantGroups.forEach((group, vi) => {
      const fMesh = foliageRefs.current[vi]
      if (!fMesh) return

      const colorShifts = new Float32Array(group.length)
      group.forEach((tree, gi) => {
        const s = tree.scale
        // MarchingCubes出力は原点中心（約 -0.5〜0.6 範囲）なので
        // スケールで樹冠サイズに拡大し、幹の上に配置
        pos.set(tree.x, 3.0 * s, tree.z)
        quat.setFromAxisAngle(yAxis, tree.rotation)
        scl.set(s * 5.0, s * 4.5, s * 5.0)
        mat.compose(pos, quat, scl)
        fMesh.setMatrixAt(gi, mat)

        // Hue/Saturation バリエーション
        colorShifts[gi] = seededRandom(gi * 7 + vi * 100 + 5)
      })

      fMesh.geometry.setAttribute(
        'aColorShift',
        new InstancedBufferAttribute(colorShifts, 1),
      )
      fMesh.instanceMatrix.needsUpdate = true
    })

    // 幹のインスタンスセットアップ
    treePositions.forEach((tree, i) => {
      const s = tree.scale
      pos.set(tree.x, 1.2 * s, tree.z)
      quat.setFromAxisAngle(yAxis, tree.rotation)
      scl.set(s, s, s)
      mat.compose(pos, quat, scl)
      tMesh.setMatrixAt(i, mat)
    })
    tMesh.instanceMatrix.needsUpdate = true

    // 木の配置が変わったらLOD状態をリセット（次のフレームで再評価する）
    farFlags.current = new Uint8Array(treePositions.length)
    lodReady.current = false
  }, [treePositions, variantGroups])

  // ========== オクタヘドラルインポスターのベイク ==========
  //
  // 幹＋樹冠をまとめた「木1本」を八面体アトラスに焼き、
  // 遠距離の木をポリゴン2枚のカメラFacing板で描く。
  // ベイクは unlit（頂点カラーに焼き込んだセル色）なので実物と色が一致する

  const [impostors, setImpostors] = useState<BakedOctahedralImpostor[]>([])
  const farFlags = useRef<Uint8Array>(new Uint8Array(0))
  const lodReady = useRef(false)
  const impostorPlaneGeo = useMemo(() => new PlaneGeometry(1, 1), [])

  useEffect(() => {
    if (!gl) return

    const bakeMaterial = new MeshBasicMaterial({ vertexColors: true })
    const baked: BakedOctahedralImpostor[] = []
    const targets: Group[] = []

    foliageGeos.forEach((geo) => {
      // aColorShift（InstancedBufferAttribute）が付いた共有ジオメトリを
      // 非インスタンス描画に使うと属性数が合わないため、ベイク用にクローンして外す
      const bakeGeo = geo.clone()
      bakeGeo.deleteAttribute('aColorShift')

      const group = new Group()
      const trunkMesh = new Mesh(trunkGeo, bakeMaterial)
      trunkMesh.position.y = 1.2
      const foliageMesh = new Mesh(bakeGeo, bakeMaterial)
      foliageMesh.position.y = 3.0
      foliageMesh.scale.set(5.0, 4.5, 5.0)
      group.add(trunkMesh, foliageMesh)
      group.updateMatrixWorld(true)

      const bakedImpostor = bakeOctahedralImpostor(gl, group, {
        spritesPerSide: 8,
        textureSize: 1024,
        useNormal: false,
      })
      baked.push(bakedImpostor)
      targets.push(group)
    })
    bakeMaterial.dispose()
    targets.forEach((g) =>
      g.traverse((obj) => {
        if ((obj as Mesh).isMesh) (obj as Mesh).geometry.dispose()
      }),
    )

    setImpostors(baked)

    return () => {
      baked.forEach((b) => b.dispose())
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl, foliageGeos, trunkGeo])

  // ベイクが変わったらLODを再評価
  useEffect(() => {
    lodReady.current = false
  }, [impostors])

  useFrame(({ camera }, delta) => {
    foliageMat.uniforms.uTime.value += delta
    updateImpostorLOD(camera.position)
  })

  // ========== 距離LOD ==========
  //
  // 近い木は実ジオメトリ、遠い木はインポスター。
  // 実ジオメトリ側はインスタンスをスケール0に潰して非表示化する。
  // 行列の再構築は状態が変化したときだけ行う

  const updateImpostorLOD = (camPos: Vector3): void => {
    const impostorMeshes = impostorRefs.current
    if (impostors.length < VARIANT_COUNT) return
    if (impostorMeshes.some((m) => !m)) return

    let changed = !lodReady.current
    const far = farFlags.current

    treePositions.forEach((tree, i) => {
      const dx = camPos.x - tree.x
      const dy = camPos.y - 2.5 * tree.scale
      const dz = camPos.z - tree.z
      const distance = Math.sqrt(dx * dx + dy * dy + dz * dz)

      // ヒステリシス付きで切り替え（境界付近でのチラつき防止）
      const threshold = far[i] ? impostorDistance * 0.85 : impostorDistance
      const isFar = distance > threshold ? 1 : 0
      if (isFar !== far[i]) {
        far[i] = isFar
        changed = true
      }
    })

    if (!changed) return
    lodReady.current = true

    const mat = new Matrix4()
    const pos = new Vector3()
    const quat = new Quaternion()
    const scl = new Vector3()
    const yAxis = new Vector3(0, 1, 0)
    const impostorCounts = new Array<number>(VARIANT_COUNT).fill(0)
    const groupIndices = new Array<number>(VARIANT_COUNT).fill(0)

    treePositions.forEach((tree, i) => {
      const vi = treeVariant[i]
      const s = tree.scale
      quat.setFromAxisAngle(yAxis, tree.rotation)

      if (far[i]) {
        const im = impostorMeshes[vi]!
        pos.set(tree.x, 0, tree.z)
        scl.set(s, s, s)
        mat.compose(pos, quat, scl)
        im.setMatrixAt(impostorCounts[vi]++, mat)
      } else {
        // 実ジオメトリを元の姿勢に戻す
        const fMesh = foliageRefs.current[vi]
        if (fMesh) {
          pos.set(tree.x, 3.0 * s, tree.z)
          scl.set(s * 5.0, s * 4.5, s * 5.0)
          mat.compose(pos, quat, scl)
          fMesh.setMatrixAt(groupIndices[vi]++, mat)
        }

        const tMesh = trunkRef.current
        if (tMesh) {
          pos.set(tree.x, 1.2 * s, tree.z)
          scl.set(s, s, s)
          mat.compose(pos, quat, scl)
          tMesh.setMatrixAt(i, mat)
        }
      }
    })

    impostorMeshes.forEach((im, vi) => {
      if (!im) return
      im.count = impostorCounts[vi]
      im.instanceMatrix.needsUpdate = true
    })
    foliageRefs.current.forEach((fMesh) => {
      if (fMesh) fMesh.instanceMatrix.needsUpdate = true
    })
    if (trunkRef.current) trunkRef.current.instanceMatrix.needsUpdate = true
  }

  return (
    <>
      {foliageGeos.map((geo, vi) => (
        <instancedMesh
          key={`foliage-${vi}`}
          ref={(el) => {
            foliageRefs.current[vi] = el
          }}
          args={[geo, foliageMat, variantGroups[vi]?.length || 0]}
          frustumCulled={false}
        />
      ))}
      <instancedMesh
        ref={trunkRef}
        args={[trunkGeo, trunkMat, treePositions.length]}
        frustumCulled={false}
      />
      {impostors.map((imp, vi) => (
        <instancedMesh
          key={`impostor-${vi}`}
          ref={(el) => {
            impostorRefs.current[vi] = el
          }}
          args={[impostorPlaneGeo, imp.material, variantGroups[vi]?.length || 0]}
          frustumCulled={false}
        />
      ))}
    </>
  )
}
