import { useMemo, useRef, useState, useLayoutEffect, useEffect } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import {
  DoubleSide,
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
import { bakeOctahedralImpostor, type BakedOctahedralImpostor } from '../../lib/octahedralImpostor'
import { createRealisticTree, createLeafTexture, type TreeGeometrySet } from './realisticTree'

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
const VARIANT_COUNT = 4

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
      // 大きさにムラを出す: べき分布で小ぶり〜大きめに幅広く振る
      scale: 0.75 + Math.pow(seededRandom(i * 3), 1.4) * 1.15,
      rotation: seededRandom(i * 4) * Math.PI * 2,
    })
  }
  return positions
}

// ========== 葉カードのシェーダ（unlit + テクスチャ + 頂点カラーティント + 揺れ） ==========

const foliageVS = `
  #include <common>
  #include <fog_pars_vertex>

  uniform float uTime;
  attribute float aPhase;

  varying vec2 vLeafUv;
  varying vec3 vTint;

  void main() {
    vLeafUv = uv;
    vTint = color;

    #ifdef USE_INSTANCING
      vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
    #else
      vec4 worldPos = modelMatrix * vec4(position, 1.0);
    #endif

    // 葉カードの風揺れ（カード単位のフェーズ + 高さで強くなる）
    float sway = sin(uTime * 1.3 + aPhase + worldPos.x * 0.4 + worldPos.z * 0.3)
      * 0.055 * smoothstep(0.4, 3.2, position.y);
    worldPos.x += sway;
    worldPos.z += sway * 0.6;

    vec4 mvPosition = viewMatrix * worldPos;
    gl_Position = projectionMatrix * mvPosition;

    #include <fog_vertex>
  }
`

const foliageFS = `
  #include <common>
  #include <fog_pars_fragment>

  uniform sampler2D map;

  varying vec2 vLeafUv;
  varying vec3 vTint;

  void main() {
    vec4 tex = texture2D(map, vLeafUv);
    if (tex.a < 0.5) discard;

    gl_FragColor = vec4(tex.rgb * vTint, 1.0);
    #include <fog_fragment>
  }
`

// ========== 幹のシェーダ（unlit + 頂点カラー） ==========

const trunkVS = `
  #include <common>
  #include <fog_pars_vertex>

  varying vec3 vTint;

  void main() {
    vTint = color;

    #ifdef USE_INSTANCING
      vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
    #else
      vec4 worldPos = modelMatrix * vec4(position, 1.0);
    #endif

    vec4 mvPosition = viewMatrix * worldPos;
    gl_Position = projectionMatrix * mvPosition;

    #include <fog_vertex>
  }
`

const trunkFS = `
  #include <common>
  #include <fog_pars_fragment>

  varying vec3 vTint;

  void main() {
    gl_FragColor = vec4(vTint, 1.0);
    #include <fog_fragment>
  }
`

export const Trees: React.FC<TreesProps> = ({
  count = 160,
  innerRadius,
  outerRadius,
  excludeAngleStart = Math.PI / 8,
  excludeAngleEnd = (Math.PI * 3) / 8,
  impostorDistance = 40,
}) => {
  // gl だけを購読（セレクタなしの useThree() だと size 等の変化で再レンダーされ、
  // インライン ref が再実行されて impostor の count が 0 に戻るバグの原因になる）
  const gl = useThree((s) => s.gl)
  const foliageRefs = useRef<(InstancedMesh | null)[]>([])
  const impostorRefs = useRef<(InstancedMesh | null)[]>([])
  const trunkRefs = useRef<(InstancedMesh | null)[]>([])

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

  // 4バリアントの木（幹＋枝＋葉カード、シードで形状が変わる）
  const treeGeos = useMemo<TreeGeometrySet[]>(
    () =>
      Array.from({ length: VARIANT_COUNT }, (_, i) =>
        createRealisticTree(SEED + i * 1000),
      ),
    [],
  )

  const leafTexture = useMemo(() => createLeafTexture(), [])

  const foliageMat = useMemo(
    () =>
      new ShaderMaterial({
        vertexShader: foliageVS,
        fragmentShader: foliageFS,
        uniforms: UniformsUtils.merge([
          UniformsLib.fog,
          { uTime: { value: 0 }, map: { value: leafTexture } },
        ]),
        fog: true,
        side: DoubleSide,
        vertexColors: true,
      }),
    [leafTexture],
  )

  const trunkMat = useMemo(
    () =>
      new ShaderMaterial({
        vertexShader: trunkVS,
        fragmentShader: trunkFS,
        uniforms: UniformsUtils.merge([UniformsLib.fog]),
        fog: true,
        vertexColors: true,
      }),
    [],
  )

  // 木をバリアントごとにグループ分け（ランダム割り当て）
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

  // インスタンス行列セットアップ（木全体で1行列: 幹・葉がローカル座標に含まれる）
  useLayoutEffect(() => {
    const mat = new Matrix4()
    const pos = new Vector3()
    const quat = new Quaternion()
    const scl = new Vector3()
    const yAxis = new Vector3(0, 1, 0)

    treePositions.forEach((tree, i) => {
      const s = tree.scale
      pos.set(tree.x, 0, tree.z)
      quat.setFromAxisAngle(yAxis, tree.rotation)
      scl.set(s, s, s)
      mat.compose(pos, quat, scl)

      const vi = treeVariant[i]
      const gi = treePositions
        .slice(0, i)
        .filter((_, j) => treeVariant[j] === vi).length

      trunkRefs.current[vi]?.setMatrixAt(gi, mat)
      foliageRefs.current[vi]?.setMatrixAt(gi, mat)
    })

    foliageRefs.current.forEach((m) => m && (m.instanceMatrix.needsUpdate = true))
    trunkRefs.current.forEach((m) => m && (m.instanceMatrix.needsUpdate = true))

    // 木の配置が変わったらLOD状態をリセット（次のフレームで再評価する）
    farFlags.current = new Uint8Array(treePositions.length)
    lodReady.current = false
  }, [treePositions, treeVariant, variantGroups])

  // ========== オクタヘドラルインポスターのベイク ==========
  //
  // 幹＋枝＋葉カードをまとめた「木1本」を八面体アトラスに焼き、
  // 遠距離の木をポリゴン2枚のカメラFacing板で描く

  const [impostors, setImpostors] = useState<BakedOctahedralImpostor[]>([])
  const farFlags = useRef<Uint8Array>(new Uint8Array(0))
  const lodReady = useRef(false)
  const impostorPlaneGeo = useMemo(() => new PlaneGeometry(1, 1), [])

  useEffect(() => {
    if (!gl) return

    const trunkBakeMat = new MeshBasicMaterial({ vertexColors: true })
    const foliageBakeMat = new MeshBasicMaterial({
      vertexColors: true,
      map: leafTexture,
      alphaTest: 0.5,
      side: DoubleSide,
    })
    const baked: BakedOctahedralImpostor[] = []
    const targets: Group[] = []

    treeGeos.forEach(({ trunk, foliage }) => {
      const group = new Group()
      const trunkMesh = new Mesh(trunk, trunkBakeMat)
      const foliageMesh = new Mesh(foliage, foliageBakeMat)
      group.add(trunkMesh, foliageMesh)
      group.updateMatrixWorld(true)

      baked.push(
        bakeOctahedralImpostor(gl, group, {
          spritesPerSide: 8,
          textureSize: 512,
          useNormal: false,
          // ミップマップでアルファが平均化されても葉が消えないよう緩めに
          alphaClamp: 0.25,
          // 遠くの impostor が fog 色（=山の色）に完全に溶けて消えないよう
          // fog を最大70%までに抑える
          fogCap: 0.7,
        }),
      )
      targets.push(group)
    })

    trunkBakeMat.dispose()
    foliageBakeMat.dispose()

    setImpostors(baked)

    return () => {
      baked.forEach((b) => b.dispose())
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl, treeGeos, leafTexture])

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
      const dy = camPos.y - 2.9 * tree.scale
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

    // 実ジオメトリ側は「近い木だけをバッファ先頭に詰めて count を減らす」方式。
    // スケール0の潰しではなく、遠い木の頂点シェーダ自体を走らせない。
    // impostor と実ジオメトリでカウンターを分ける（共有すると未書き込みの
    // スロットが描画対象に入り、ゼロ行列のゴミが出る）
    const mat = new Matrix4()
    const pos = new Vector3()
    const quat = new Quaternion()
    const scl = new Vector3()
    const yAxis = new Vector3(0, 1, 0)
    const impostorCounts = new Array<number>(VARIANT_COUNT).fill(0)
    const realCounts = new Array<number>(VARIANT_COUNT).fill(0)

    treePositions.forEach((tree, i) => {
      const vi = treeVariant[i]
      const s = tree.scale
      quat.setFromAxisAngle(yAxis, tree.rotation)
      pos.set(tree.x, 0, tree.z)
      scl.set(s, s, s)
      mat.compose(pos, quat, scl)

      if (far[i]) {
        const im = impostorMeshes[vi]!
        im.setMatrixAt(impostorCounts[vi]++, mat)
      } else {
        const trunkMesh = trunkRefs.current[vi]!
        const foliageMesh = foliageRefs.current[vi]!
        trunkMesh.setMatrixAt(realCounts[vi], mat)
        foliageMesh.setMatrixAt(realCounts[vi], mat)
        realCounts[vi]++
      }
    })

    impostorMeshes.forEach((im, vi) => {
      if (!im) return
      im.count = impostorCounts[vi]
      im.instanceMatrix.needsUpdate = true
    })
    foliageRefs.current.forEach((mesh, vi) => {
      if (!mesh) return
      mesh.count = realCounts[vi]
      mesh.instanceMatrix.needsUpdate = true
    })
    trunkRefs.current.forEach((mesh, vi) => {
      if (!mesh) return
      mesh.count = realCounts[vi]
      mesh.instanceMatrix.needsUpdate = true
    })
  }

  return (
    <>
      {treeGeos.map((_, vi) => (
        <instancedMesh
          key={`trunk-${vi}`}
          ref={(el) => {
            trunkRefs.current[vi] = el
          }}
          args={[treeGeos[vi].trunk, trunkMat, variantGroups[vi]?.length || 0]}
          frustumCulled={false}
        />
      ))}
      {treeGeos.map((set, vi) => (
        <instancedMesh
          key={`foliage-${vi}`}
          ref={(el) => {
            foliageRefs.current[vi] = el
          }}
          args={[set.foliage, foliageMat, variantGroups[vi]?.length || 0]}
          frustumCulled={false}
        />
      ))}
      {impostors.map((imp, vi) => (
        <instancedMesh
          key={`impostor-${vi}`}
          ref={(el) => {
            impostorRefs.current[vi] = el
            // マウント・再マウント時は LOD を再評価して count を復元する。
            // ※ここで el.count を触ると、インライン ref が再レンダーのたびに
            //   呼ばれて count が 0 に戻り、impostor が消えるバグになるため不可
            if (el) lodReady.current = false
          }}
          // マウント直後（LOD初回実行前）に未書き込みスロット（ゼロ行列）を
          // 描かないよう、初期 count は 0 で始める
          args={[impostorPlaneGeo, imp.material, 0]}
          frustumCulled={false}
        />
      ))}
    </>
  )
}
