import { Mesh, Object3D, Sphere } from 'three'

const _sphere = new Sphere()

// 行列更新を呼び出し側で行うこと（必要なら updateMatrixWorld(true)）
export function computeObjectBoundingSphere(
  obj: Object3D,
  target = new Sphere(),
  forceComputeBoundingSphere = false,
): Sphere {
  target.makeEmpty()
  traverse(obj)

  return target

  function traverse(obj: Object3D): void {
    if ((obj as Mesh).isMesh) {
      const geometry = (obj as Mesh).geometry
      const boundingSphere =
        forceComputeBoundingSphere || !geometry.boundingSphere
          ? (geometry.computeBoundingSphere(), geometry.boundingSphere!)
          : geometry.boundingSphere

      _sphere.copy(boundingSphere).applyMatrix4(obj.matrixWorld)
      target.union(_sphere)
    }

    for (const child of obj.children) {
      traverse(child)
    }
  }
}
