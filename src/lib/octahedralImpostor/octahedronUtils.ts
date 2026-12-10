import { Vector2, Vector3 } from 'three'

/** グリッド座標 (0..1) を上半球の方向ベクトルに変換する（hemi-octahedron） */
export function hemiOctaGridToDir(grid: Vector2, target = new Vector3()): Vector3 {
  target.set(grid.x - grid.y, 0, -1 + grid.x + grid.y)
  target.y = 1 - Math.abs(target.x) - Math.abs(target.z)
  return target
}
