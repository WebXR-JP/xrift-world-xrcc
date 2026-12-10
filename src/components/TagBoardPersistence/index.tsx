import { useEffect, useRef } from "react";
import { useInstanceState, useUsers, useWorldStorage } from "@xrift/world-components";

export interface TagBoardPersistenceProps {
  /** TagBoard に渡している instanceStateKey と同じ値 */
  instanceStateKey: string;
}

/**
 * タグボードの選択を World Storage（ユーザー別KV）に永続化するヌルコンポーネント。
 *
 * TagBoard は選択状態をインスタンス状態（`tag-${instanceStateKey}-${userId}`）に
 * 保持しているため、同じキーを読み書きすることで再入場時の復元を実現する。
 *
 * - 保存先はユーザー別KV（選択はユーザーごとのものなので）
 * - 書き込みはユーザーごと 30回/分 のレートリミットがあるため 1秒デバウンスする
 * - ゲストは書き込めないため、エラーは握りつぶしてインスタンス状態だけ使う
 */
export const TagBoardPersistence: React.FC<TagBoardPersistenceProps> = ({
  instanceStateKey,
}) => {
  const { localUser } = useUsers();
  const storage = useWorldStorage();
  const userId = localUser?.id;

  // TagBoard と同じキーのインスタンス状態を読み書きする
  const stateKey = `tag-${instanceStateKey}-${userId ?? ""}`;
  const [selectedTagIds, setSelectedTagIds] = useInstanceState<string[]>(
    stateKey,
    [],
  );

  // 復元済みフラグ（userId が確定したらやり直す）
  const restoredRef = useRef(false);
  useEffect(() => {
    restoredRef.current = false;
  }, [userId]);

  // 入室時に World Storage から選択を復元する
  useEffect(() => {
    if (!userId || restoredRef.current) return;
    let cancelled = false;
    storage.player
      .get(`tagboard_${instanceStateKey}`)
      .then((value) => {
        if (cancelled || restoredRef.current) return;
        if (Array.isArray(value)) {
          restoredRef.current = true;
          setSelectedTagIds(value as string[]);
        }
      })
      .catch(() => {
        // 読み取り失敗時はデフォルト（空）のまま
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, instanceStateKey]);

  // 復元を待たずにユーザーが選んだ場合は、上書き防止のため復元を打ち切る
  useEffect(() => {
    if (restoredRef.current) return;
    if (selectedTagIds.length > 0) restoredRef.current = true;
  }, [selectedTagIds]);

  // 変更を保存（レートリミット対策で1秒デバウンス）
  useEffect(() => {
    if (!userId || !restoredRef.current) return;
    const timer = setTimeout(() => {
      storage.player
        .set(`tagboard_${instanceStateKey}`, selectedTagIds)
        .catch(() => {
          // ゲスト・レートリミットなどは握りつぶす
        });
    }, 1000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(selectedTagIds), userId, instanceStateKey]);

  return null;
};
