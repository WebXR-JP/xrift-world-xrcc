import { useEffect, useState } from "react";
import { Portal } from "@xrift/world-components";

/**
 * アプリ本体のワールド一覧と同じ「トレンド」並び（GET /api/worlds?sort=trending）。
 * 人気ランキング（/popular）とは集計方法が異なるため、こちらを使う
 */
const FALLBACK_WORLDS = [
  { id: "e58fab8f-7157-49ac-af11-5390539fd2e8", name: "Cozy Workspace Cafe" },
  { id: "b6f55d2b-16aa-4f42-b730-d8f47c5464f3", name: "星見の宿 星雲閣" },
  { id: "4b84ca2a-06cc-4351-a2df-adc904eec8e4", name: "XRift市立 第一中学校" },
  { id: "7f710a5b-61c2-4960-a97a-42a8113e04d4", name: "疾走！トロッコ町なおし" },
  { id: "576ba1c2-ed0a-4fd5-b377-2418caaeb3a8", name: "Horror: Never Discharged" },
  { id: "ec1c975d-2f30-45b3-b4b6-cd9747646924", name: "狸神社" },
] as const;

export interface TrendingPortalsProps {
  position?: [number, number, number];
  rotation?: [number, number, number];
  /** 並べる件数 */
  count?: number;
  /** ランキングの何位から並べるか（0 始まり） */
  startIndex?: number;
  /** ポータル同士の間隔（メートル） */
  spacing?: number;
  /** 行内の並びを反転させる（道を歩いたときに上位数から見える向きにする用） */
  reversed?: boolean;
}

interface PopularWorld {
  id: string;
  name: string;
}

/**
 * XRift の週間人気ワールド上位をポータルで並べる。
 * 人気ランキング API（認証不要・CORS 許可）を直接 fetch し、
 * 失敗時はフォールバックのワールド ID を使う
 */
export const TrendingPortals: React.FC<TrendingPortalsProps> = ({
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  count = 6,
  startIndex = 0,
  spacing = 2.4,
  reversed = false,
}) => {
  const [worlds, setWorlds] = useState<PopularWorld[]>(() =>
    FALLBACK_WORLDS.slice(startIndex, startIndex + count)
  );

  useEffect(() => {
    let cancelled = false;
    fetch("https://api.xrift.net/api/worlds?sort=trending&limit=6")
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then(
        (json: { worlds: PopularWorld[] }) => {
          if (cancelled) return;
          const sliced = json.worlds.slice(startIndex, startIndex + count);
          if (sliced.length > 0) setWorlds(sliced);
        },
        (err) => {
          console.warn("[TrendingPortals] Failed to fetch trending worlds:", err);
        }
      );
    return () => {
      cancelled = true;
    };
  }, [startIndex, count]);

  return (
    <group position={position} rotation={rotation}>
      {worlds.map((world, i) => {
        const sign = reversed ? -1 : 1;
        return (
          <Portal
            key={world.id}
            worldId={world.id}
            position={[sign * (i - (worlds.length - 1) / 2) * spacing, 0, 0]}
          />
        );
      })}
    </group>
  );
};
