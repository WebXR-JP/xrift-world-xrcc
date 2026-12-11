/**
 * Octahedral Impostor (vendored & adapted)
 *
 * Based on: https://github.com/agargaro/octahedral-impostor (MIT License)
 * Copyright (c) 2025 Andrea Gargaro
 *
 * 本プロジェクト向けの改変点:
 * - GLSL チャンクを文字列としてインライン化（.glsl ローダ不要化）
 * - MeshBasicMaterial を impostor の baseType に使えるよう
 *   EZ_USE_NORMAL（法線再照明）をオプション化
 * - アトラスの色は「表示色」のままリニアRTに保存されるため、
 *   サンプル時に sRGB デコードして three の出力パイプラインと整合させる
 */

import {
  GLSL3,
  IUniform,
  LinearFilter,
  LinearMipmapLinearFilter,
  LinearSRGBColorSpace,
  Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  NearestFilter,
  NearestMipMapNearestFilter,
  Object3D,
  OrthographicCamera,
  ShaderMaterial,
  Sphere,
  Texture,
  UnsignedByteType,
  Vector2,
  Vector4,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three'
import { computeObjectBoundingSphere } from './computeObjectBoundingSphere'
import { hemiOctaGridToDir } from './octahedronUtils'
import {
  atlasFragmentShader,
  atlasVertexShader,
  impostorFogFragmentShader,
  impostorMapFragmentShader,
  impostorNormalFragmentBeginShader,
  impostorParamsFragmentShader,
  impostorParamsVertexShader,
  impostorVertexShader,
} from './shaders'

// ==================== createTextureAtlas ====================

export interface CreateTextureAtlasParams {
  renderer: WebGLRenderer
  useHemiOctahedron: boolean
  target: Object3D
  textureSize?: number
  spritesPerSide?: number
  cameraFactor?: number
  /** 法線/深度アトラスを書き出すか（unlit impostor では不要） */
  useNormal?: boolean
}

export interface TextureAtlas {
  renderTarget: WebGLRenderTarget
  albedo: Texture
  normalDepth: Texture
}

const _camera = new OrthographicCamera()
const _bSphere = new Sphere()
const _oldScissor = new Vector4()
const _oldViewport = new Vector4()
const _coords = new Vector2()
const ORIGINAL_MATERIAL_KEY = 'octahedralImpostorOriginalMaterial'

export function createTextureAtlas(params: CreateTextureAtlasParams): TextureAtlas {
  const { renderer, target, useHemiOctahedron, useNormal = true } = params

  if (!renderer) throw new Error('"renderer" is mandatory.')
  if (!target) throw new Error('"target" is mandatory.')
  if (useHemiOctahedron == null) throw new Error('"useHemiOctahedron" is mandatory.')

  const atlasSize = params.textureSize ?? 2048
  const countPerSide = params.spritesPerSide ?? 16
  const countPerSideMinusOne = countPerSide - 1
  const spriteSize = atlasSize / countPerSide

  computeObjectBoundingSphere(target, _bSphere, true)

  const cameraFactor = params.cameraFactor ?? 1
  updateCamera()

  const { renderTarget, oldPixelRatio, oldScissorTest, oldClearAlpha } = setupRenderer()
  overrideTargetMaterial(target)

  for (let row = 0; row < countPerSide; row++) {
    for (let col = 0; col < countPerSide; col++) {
      renderView(col, row)
    }
  }

  restoreRenderer()
  restoreTargetMaterial(target)

  return {
    renderTarget,
    albedo: renderTarget.textures[0],
    normalDepth: renderTarget.textures[1],
  }
  function overrideTargetMaterial(target: Object3D): void {
    target.traverse((mesh) => {
      if ((mesh as Mesh).material) {
        const material = (mesh as Mesh).material as Material
        mesh.userData[ORIGINAL_MATERIAL_KEY] = material
        ;(mesh as Mesh).material = createAtlasOverrideMaterial(
          material as MeshBasicMaterial,
        )
      }
    })
  }

  /**
   * ベイク用オーバーライドマテリアル。
   * diffuse × map × vertexColors を出力し、法線/深度を第2ターゲットに書き込む。
   * テクスチャは UV 変換なしで直接サンプリングし、alphaTest でカットアウトする
   */
  function createAtlasOverrideMaterial(material: MeshBasicMaterial): ShaderMaterial {
    const hasAlphaTest = material.alphaTest > 0
    const hasMap = !!material.map
    const useVertexColors = material.vertexColors === true

    const uniforms: { [uniform: string]: IUniform } = {
      diffuse: { value: material.color },
      opacity: { value: material.opacity },
    }

    if (hasAlphaTest) {
      uniforms['alphaTest'] = { value: material.alphaTest }
    }

    if (hasMap) {
      uniforms['map'] = { value: material.map }
    }

    const defines: { [key: string]: string } = {}
    if (useVertexColors) {
      defines['USE_COLOR'] = ''
    }
    if (hasMap) {
      defines['USE_MAP'] = ''
    }
    if (hasAlphaTest) {
      defines['USE_ALPHATEST'] = ''
    }

    const shaderMaterial = new ShaderMaterial({
      uniforms,
      defines,
      vertexShader: atlasVertexShader,
      fragmentShader: atlasFragmentShader,
      glslVersion: GLSL3,
      transparent: material.transparent,
      side: material.side,
      depthFunc: material.depthFunc,
      depthWrite: material.depthWrite,
      depthTest: material.depthTest,
      blending: material.blending,
      vertexColors: useVertexColors,
      visible: material.visible,
    })

    return shaderMaterial
  }

  function restoreTargetMaterial(target: Object3D): void {
    target.traverse((mesh) => {
      if (mesh.userData[ORIGINAL_MATERIAL_KEY]) {
        ;(mesh as Mesh).material = mesh.userData[ORIGINAL_MATERIAL_KEY]
        delete mesh.userData[ORIGINAL_MATERIAL_KEY]
      }
    })
  }

  function renderView(col: number, row: number): void {
    _coords.set(col / countPerSideMinusOne, row / countPerSideMinusOne)

    hemiOctaGridToDir(_coords, _camera.position)

    _camera.position.setLength(_bSphere.radius * cameraFactor).add(_bSphere.center)
    _camera.lookAt(_bSphere.center)

    const xOffset = (col / countPerSide) * atlasSize
    const yOffset = (row / countPerSide) * atlasSize
    renderer.setViewport(xOffset, yOffset, spriteSize, spriteSize)
    renderer.setScissor(xOffset, yOffset, spriteSize, spriteSize)
    renderer.render(target, _camera)
  }

  function updateCamera(): void {
    _camera.left = -_bSphere.radius
    _camera.right = _bSphere.radius
    _camera.top = _bSphere.radius
    _camera.bottom = -_bSphere.radius

    _camera.zoom = cameraFactor
    _camera.near = 0.001
    _camera.far = _bSphere.radius * 2 + 0.001

    _camera.updateProjectionMatrix()
  }

  function setupRenderer(): {
    renderTarget: WebGLRenderTarget
    oldPixelRatio: number
    oldScissorTest: boolean
    oldClearAlpha: number
  } {
    const oldPixelRatio = renderer.getPixelRatio()
    const oldScissorTest = renderer.getScissorTest()
    const oldClearAlpha = renderer.getClearAlpha()
    renderer.getScissor(_oldScissor)
    renderer.getViewport(_oldViewport)

    // 法線アトラスが不要な場合は MRT を使わない（VRAM とベイク時間の節約）
    const attachmentCount = useNormal ? 2 : 1

    const renderTarget = new WebGLRenderTarget(atlasSize, atlasSize, {
      count: attachmentCount,
      generateMipmaps: true,
    })

    const albedo = 0
    const normalDepth = 1

    renderTarget.textures[albedo].minFilter = LinearMipmapLinearFilter
    renderTarget.textures[albedo].magFilter = LinearFilter
    renderTarget.textures[albedo].type = UnsignedByteType
    renderTarget.textures[albedo].colorSpace = LinearSRGBColorSpace

    if (useNormal) {
      renderTarget.textures[normalDepth].minFilter = NearestMipMapNearestFilter
      renderTarget.textures[normalDepth].magFilter = NearestFilter
      renderTarget.textures[normalDepth].type = UnsignedByteType
      renderTarget.textures[normalDepth].colorSpace = LinearSRGBColorSpace
    }

    renderer.setRenderTarget(renderTarget)
    renderer.setScissorTest(true)
    renderer.setPixelRatio(1)
    renderer.setClearAlpha(0)

    return { renderTarget, oldPixelRatio, oldScissorTest, oldClearAlpha }
  }

  function restoreRenderer(): void {
    renderer.setRenderTarget(null)
    renderer.setScissorTest(oldScissorTest)
    renderer.setViewport(_oldViewport.x, _oldViewport.y, _oldViewport.z, _oldViewport.w)
    renderer.setScissor(_oldScissor.x, _oldScissor.y, _oldScissor.z, _oldScissor.w)
    renderer.setPixelRatio(oldPixelRatio)
    renderer.setClearAlpha(oldClearAlpha)
  }
}

// ==================== impostor material ====================

export interface OctahedralImpostorUniforms {
  spritesPerSide: IUniform<number>
  alphaClamp: IUniform<number>
  impostorTransform: IUniform<Matrix4>
}

export interface CreateOctahedralImpostorMaterialParams
  extends CreateTextureAtlasParams {
  baseType: typeof MeshBasicMaterial
  /**
   * 法線アトラスで再照明するか。MeshBasicMaterial（unlit）では
   * normalMap uniform が存在しないため false にする必要がある
   */
  useNormal?: boolean
  alphaClamp?: number
  /** impostor のローカル空間 → 対象オブジェクト空間への変換 */
  impostorTransform: Matrix4
  /**
   * impostor に適用する fog の上限（0〜1）。省略時は fog をそのまま適用する。
   * 遠くの impostor が背景（fog と同色の山など）に完全に溶けて見えなくなるのを
   * 防ぐため、1 未満にすると「常に少しだけ背景より手前の色」が残る
   */
  fogCap?: number
}

export interface OctahedralImpostorMaterial extends MeshBasicMaterial {
  isOctahedralImpostorMaterial: boolean
  normalMap?: Texture | null
  ezImpostorUniforms?: OctahedralImpostorUniforms
  ezImpostorDefines?: { [key: string]: boolean }
}

export function createOctahedralImpostorMaterial(
  parameters: CreateOctahedralImpostorMaterialParams,
): OctahedralImpostorMaterial {
  if (!parameters) throw new Error('createOctahedralImpostorMaterial: parameters is required.')
  if (!parameters.baseType) throw new Error('createOctahedralImpostorMaterial: baseType is required.')
  if (!parameters.useHemiOctahedron) throw new Error('createOctahedralImpostorMaterial: useHemiOctahedron is required.')

  const { albedo, normalDepth } = createTextureAtlas(parameters)

  const useNormal = parameters.useNormal ?? true

  const material = new parameters.baseType() as OctahedralImpostorMaterial
  material.isOctahedralImpostorMaterial = true
  material.transparent = false
  // ベイクは生の表示色で行われるため、トーンマッピングを受けない
  // （R3F のデフォルトの ACES トーンマッピングが効くと実物より暗くなる）
  material.toneMapped = false
  material.map = albedo
  if (useNormal) {
    material.normalMap = normalDepth
  }

  const defines: { [key: string]: boolean | number | string } = {}

  if (parameters.useHemiOctahedron) defines.EZ_USE_HEMI_OCTAHEDRON = true
  if (useNormal) defines.EZ_USE_NORMAL = true
  if (parameters.fogCap != null) defines.IMP_FOG_CAP = parameters.fogCap

  const { impostorTransform, spritesPerSide, alphaClamp } = parameters

  material.ezImpostorUniforms = {
    spritesPerSide: { value: spritesPerSide ?? 16 },
    alphaClamp: { value: alphaClamp ?? 0.4 },
    impostorTransform: { value: impostorTransform! },
  }

  overrideMaterialCompilation(material, defines)

  return material
}

function overrideMaterialCompilation(
  material: OctahedralImpostorMaterial,
  defines: { [key: string]: boolean | number | string },
): void {
  const onBeforeCompileBase = material.onBeforeCompile

  material.onBeforeCompile = (shader, renderer) => {
    shader.defines = { ...shader.defines, ...defines }
    shader.uniforms = { ...shader.uniforms, ...material.ezImpostorUniforms }

    shader.vertexShader = shader.vertexShader
      .replace('#include <clipping_planes_pars_vertex>', impostorParamsVertexShader)
      .replace('#include <project_vertex>', impostorVertexShader)

    shader.fragmentShader = shader.fragmentShader
      .replace(
        'vec4 diffuseColor = vec4( diffuse, opacity );',
        `${impostorMapFragmentShader}\n vec4 diffuseColor = vec4( diffuse, opacity );`,
      )
      .replace('#include <clipping_planes_pars_fragment>', impostorParamsFragmentShader)
      .replace('#include <normal_fragment_begin>', impostorNormalFragmentBeginShader)
      .replace('#include <normal_fragment_maps>', '// #include <normal_fragment_maps>')
      .replace('#include <map_fragment>', 'diffuseColor *= blendedColor;')
      // fog の上限を適用できるよう fog_fragment を置き換える
      .replace('#include <fog_fragment>', impostorFogFragmentShader)

    onBeforeCompileBase?.call(material, shader, renderer)
  }

  const customProgramCacheKeyBase = material.customProgramCacheKey

  material.customProgramCacheKey = () => {
    const hemiOcta = !!defines.EZ_USE_HEMI_OCTAHEDRON
    const useNormal = !!defines.EZ_USE_NORMAL
    const fogCap = defines.IMP_FOG_CAP ?? 'none'

    return `octaimpostor_${hemiOcta}_${useNormal}_fog${fogCap}_${customProgramCacheKeyBase.call(material)}`
  }
}

// ==================== bake helper ====================

export interface BakedOctahedralImpostor {
  material: OctahedralImpostorMaterial
  /** impostor のローカル空間 → 対象オブジェクト空間への変換（material の uniform にも設定済み） */
  impostorTransform: Matrix4
  dispose: () => void
}

/**
 * 対象オブジェクトを八面体アトラスにベイクし、impostor 用マテリアルを返す。
 * impostor は PlaneGeometry(1,1) + このマテリアルで描画し、
 * インスタンス行列で対象オブジェクト空間に配置する
 */
export function bakeOctahedralImpostor(
  renderer: WebGLRenderer,
  target: Object3D,
  params: Omit<CreateOctahedralImpostorMaterialParams, 'renderer' | 'target' | 'baseType' | 'useHemiOctahedron' | 'impostorTransform'> & {
    useNormal?: boolean
  },
): BakedOctahedralImpostor {
  target.updateMatrixWorld(true)

  const sphere = computeObjectBoundingSphere(target, new Sphere(), true)
  const impostorTransform = new Matrix4()
    .makeScale(sphere.radius * 2, sphere.radius * 2, sphere.radius * 2)
    .setPosition(sphere.center)

  const material = createOctahedralImpostorMaterial({
    ...params,
    renderer,
    target,
    baseType: MeshBasicMaterial,
    useHemiOctahedron: true,
    impostorTransform,
  })

  return {
    material,
    impostorTransform,
    dispose: () => {
      material.map?.dispose()
      material.normalMap?.dispose()
      material.dispose()
    },
  }
}
