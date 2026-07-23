const ACCENTS = ["#ff8f6b", "#70c7b7", "#d9b66f", "#8eb7d5", "#d78da5"];

const KNOWN_TITLE_POSTERS: Record<string, string> = {
  仙逆: "/posters/xian-ni.webp",
  终宋: "/posters/zhong-song.webp",
};

function escapeSvgText(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    switch (char) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });
}

function hashText(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  }
  return hash;
}

function splitTitle(value: string): string[] {
  const title = value.trim() || "暂无封面";
  if (title.length <= 8) return [title];
  return [title.slice(0, 8), title.slice(8, 16)];
}

export function posterFallback(title = "", width = 300, height = 450): string {
  const accent = ACCENTS[hashText(title) % ACCENTS.length];
  const [line1, line2] = splitTitle(title).map(escapeSvgText);
  const secondLine = line2
    ? `<text x="50%" y="53%" text-anchor="middle" fill="#f4f7fb" font-size="24" font-weight="800" font-family="Arial, 'Microsoft YaHei', sans-serif">${line2}</text>`
    : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="100%" height="100%" fill="#12161b"/>
  <rect x="18" y="18" width="${width - 36}" height="${height - 36}" rx="6" fill="#171c22" stroke="#303842"/>
  <path d="M ${width * 0.46} ${height * 0.31} L ${width * 0.46} ${height * 0.41} L ${width * 0.56} ${height * 0.36} Z" fill="${accent}"/>
  <rect x="${width * 0.38}" y="${height * 0.29}" width="${width * 0.24}" height="${height * 0.14}" rx="4" fill="none" stroke="${accent}" stroke-opacity=".62"/>
  <text x="50%" y="47%" text-anchor="middle" fill="#f4f7fb" font-size="24" font-weight="800" font-family="Arial, 'Microsoft YaHei', sans-serif">${line1}</text>
  ${secondLine}
  <line x1="${width * 0.3}" y1="${height * 0.62}" x2="${width * 0.7}" y2="${height * 0.62}" stroke="#343c46"/>
  <text x="50%" y="68%" text-anchor="middle" fill="#8994a0" font-size="15" font-weight="700" font-family="Arial, 'Microsoft YaHei', sans-serif">暂无封面</text>
</svg>`;

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function mediaImageUrl(value?: string | null, title?: string): string {
  const url = value?.trim();
  const knownPoster = title ? KNOWN_TITLE_POSTERS[title.trim()] : undefined;
  if (knownPoster) return knownPoster;
  if (!url || url.startsWith("data:") || url.startsWith("blob:")) return url || "";
  if (url.startsWith("/")) return url;
  if (!/^https?:\/\//i.test(url)) return url;
  const params = new URLSearchParams({ url });
  const normalizedTitle = title?.trim();
  if (normalizedTitle) params.set("title", normalizedTitle.slice(0, 40));
  return `/api/catalog/image?${params.toString()}`;
}
