import { useEffect, useState } from "react";

interface AvatarProps {
  src?: string | null;
  name?: string | null;
  size?: number;
}

// 头像：有图显示图，无图用昵称首字。
export function Avatar({ src, name, size = 40 }: AvatarProps) {
  const [failed, setFailed] = useState(false);
  const trimmedName = name?.trim() ?? "";
  const letter = (Array.from(trimmedName)[0] ?? "U").toUpperCase();

  useEffect(() => {
    setFailed(false);
  }, [src]);

  // 用名字派生一个稳定但克制的背景色。
  const tones = ["#33413d", "#3f3a34", "#343b46", "#423640", "#363d34"];
  let toneIndex = 0;
  if (trimmedName) {
    let h = 0;
    for (let i = 0; i < trimmedName.length; i++) {
      h = (h * 31 + trimmedName.charCodeAt(i)) % tones.length;
    }
    toneIndex = h;
  }

  if (src && !failed) {
    return (
      <img
        className="avatar avatar-img"
        src={src}
        alt={name ?? "头像"}
        style={{ width: size, height: size }}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <span
      className="avatar avatar-letter"
      style={{
        width: size,
        height: size,
        fontSize: size * 0.42,
        background: tones[toneIndex],
      }}
    >
      {letter}
    </span>
  );
}
