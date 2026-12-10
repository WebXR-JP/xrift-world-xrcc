/**
 * 本番ビルド用の iwer（WebXR エミュレータ）スタブ。
 * DevEnvironment が同梱する開発用エミュレータは本番で実行されないため、
 * window.open / セキュリティスキャン対象のコードをバンドルに含めないために差し替える。
 * vite.config.ts の resolve.alias（production のみ）で参照される。
 * エクスポートは emulator.js の使用範囲に合わせている。
 */
export class XRDevice {
  constructor() {
    throw new Error('[stub] iwer XRDevice は本番バンドルでは使用できません')
  }
}

export const metaQuest3 = {}
