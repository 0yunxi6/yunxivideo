interface LogoProps {
  size?: number;
  /** 是否显示文字 */
  withText?: boolean;
}

/**
 * 云栖 Video 品牌 Logo。
 * 设计：圆角方块内一朵云 + 播放三角，呼应「云栖（云端栖息）+ 视频」。
 */
export function Logo({ size = 40 }: LogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="云栖 Video"
    >
      <rect width="48" height="48" rx="11" fill="#16181c" />
      <rect
        x="0.75"
        y="0.75"
        width="46.5"
        height="46.5"
        rx="10.25"
        stroke="#2a2e35"
        strokeWidth="1.5"
      />
      {/* 云朵 */}
      <path
        d="M16.5 30.5h15a5 5 0 0 0 .6-9.96 7.5 7.5 0 0 0-14.3-1.84A5.25 5.25 0 0 0 16.5 30.5Z"
        fill="#f2f2ef"
      />
      {/* 播放三角 */}
      <path d="M22 21.2v8.1l7-4.05-7-4.05Z" fill="#d77a4a" />
      <circle cx="35.5" cy="13" r="3" fill="#30b8ad" />
    </svg>
  );
}
