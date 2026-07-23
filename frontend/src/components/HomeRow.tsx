import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import type { HomeBlock } from "../types";
import { MediaCard } from "./MediaCard";

/**
 * 首页分类区块（仿腾讯视频「重磅热播」「为你推荐」）：
 * 区块标题 + 「查看更多」入口 + 一行横向网格片单。
 */
export function HomeRow({
  block,
  providerId,
}: {
  block: HomeBlock;
  providerId: string;
}) {
  return (
    <section className="home-row">
      <div className="row-head">
        <div>
          <h3 className="row-title">{block.typeName}</h3>
          <p>{block.items.length} 部精选内容</p>
        </div>
        <Link className="row-more" to={`/?type=${block.typeId}`}>
          进入频道
          <ChevronRight size={16} />
        </Link>
      </div>
      <div className="row-grid">
        {block.items.map((item, i) => (
          <MediaCard
            key={`${item.vodId}-${i}`}
            item={item}
            providerId={providerId}
          />
        ))}
      </div>
    </section>
  );
}
