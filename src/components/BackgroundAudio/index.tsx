import { useEffect, useRef } from 'react'
import { useWorldAudio, useXRift } from '@xrift/world-components'

export interface BackgroundAudioProps {
  /** 音声ファイルのパス（public/からの相対パス） */
  src: string
  /** 音量 0〜1（デフォルト: 1） */
  volume?: number
  /** ループ再生（デフォルト: true） */
  loop?: boolean
  /** 自動再生（デフォルト: true） */
  autoPlay?: boolean
}

export const BackgroundAudio: React.FC<BackgroundAudioProps> = ({
  src,
  volume = 1,
  loop = true,
  autoPlay = true,
}) => {
  const { baseUrl } = useXRift()
  const { getContext, getDestination } = useWorldAudio()
  const gainNodeRef = useRef<GainNode | null>(null)
  const volumeRef = useRef(volume)
  volumeRef.current = volume

  useEffect(() => {
    if (!autoPlay) return

    const audio = new Audio(`${baseUrl}${src}`)
    audio.loop = loop
    audio.crossOrigin = 'anonymous'

    // プラットフォーム共有の AudioContext に接続し「ワールドの音量」を効かせる
    // 接続: source -> gain -> world destination
    const context = getContext()
    const source = context.createMediaElementSource(audio)
    const gainNode = context.createGain()
    gainNode.gain.value = volumeRef.current
    source.connect(gainNode)
    gainNode.connect(getDestination())
    gainNodeRef.current = gainNode

    const handleInteraction = () => {
      audio.play().catch(() => {})
      document.removeEventListener('click', handleInteraction)
      document.removeEventListener('touchstart', handleInteraction)
    }

    // 自動再生がブロックされた場合はクリック/タッチ時に再生
    audio.play().catch(() => {
      document.addEventListener('click', handleInteraction)
      document.addEventListener('touchstart', handleInteraction)
    })

    return () => {
      document.removeEventListener('click', handleInteraction)
      document.removeEventListener('touchstart', handleInteraction)
      audio.pause()
      audio.src = ''
      // 共有 AudioContext は close / suspend しない（他の音も止まるため）
      source.disconnect()
      gainNode.disconnect()
      gainNodeRef.current = null
    }
  }, [baseUrl, src, loop, autoPlay, getContext, getDestination])

  // 音量変更時の処理
  useEffect(() => {
    if (gainNodeRef.current) {
      gainNodeRef.current.gain.value = volume
    }
  }, [volume])

  return null
}
