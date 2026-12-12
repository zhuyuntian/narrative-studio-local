/**
 * 章节地图上的方块：分类和名字标在方块上方（和画布节点一致），方块里是开头两句。
 */
import type { ReactNode } from 'react';

export function MapCard({
  kind,
  place,
  title,
  lines,
  empty = '（没有台词）',
}: {
  kind?: string | undefined;
  /** 第几节 */
  place?: string | undefined;
  title: string;
  lines: readonly ReactNode[];
  empty?: string;
}) {
  return (
    <>
      <div className="map-card-head" title={title}>
        {kind && <span className="map-card-kind">{kind}</span>}
        {place && <span className="map-card-place">{place}</span>}
        <span className="map-card-title">{title}</span>
      </div>
      <div className="map-card-body">
        {lines.length ? (
          lines.map((l, i) => (
            <div key={i} className="truncate">
              {l}
            </div>
          ))
        ) : (
          <div className="truncate text-muted-foreground">{empty}</div>
        )}
      </div>
    </>
  );
}
