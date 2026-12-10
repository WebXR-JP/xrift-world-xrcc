/**
 * 本番ビルド用の @react-three/xr スタブ。
 * world-components の DevEnvironment / Video180Sphere が静的 import しているが、
 * 本番ワールドでは使用しないため、localStorage に触る実装をバンドルに含めないために差し替える。
 * vite.config.ts の resolve.alias（production のみ）で参照される。
 * エクスポートは world-components の使用範囲に合わせている。
 */
export const createXRStore = () => ({})
export const XR = () => null
export const XROrigin = () => null
export const useXR = () => ({})
export const useXRStore = () => ({})
export const useXRInputSourceState = () => null
