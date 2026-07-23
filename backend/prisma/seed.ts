import { PrismaClient, Role } from '@prisma/client';
import * as argon2 from 'argon2';

const prisma = new PrismaClient();

// 解析源（仅用于 VIP 平台页面解析）。
// 默认线路必须首屏稳定可用；json.fongmi.cc 近期在 iframe 内会报 Failed to fetch，
// 因此把已验证可进入播放器的 xmflv 放到第一位作为默认，fongmi 保留为备用。
const parseSources = [
  { name: '默认F', urlPrefix: 'https://jx.xmflv.com/?url=', badge: '默认' },
  { name: '默认G', urlPrefix: 'https://jiexi.789jiexi.icu:4433/?url=' },
  { name: '默认H', urlPrefix: 'https://jx.hls.one/?url=' },
  { name: '默认I', urlPrefix: 'https://jx.2s0.cn/player/?url=' },
  { name: '默认J', urlPrefix: 'https://jx.77flv.cc/?url=' },
  { name: '默认K', urlPrefix: 'https://im1907.top/?jx=' },
  { name: '默认L', urlPrefix: 'https://jx.yparse.com/index.php?url=' },
  { name: '默认A', urlPrefix: 'https://json.fongmi.cc/web?url=' },
  { name: '默认B', urlPrefix: 'https://super.playr.top/?url=', enabled: false },
  { name: '默认C', urlPrefix: 'https://jx.nodenode.dpdns.org/?url=', enabled: false },
  { name: '默认D', urlPrefix: 'https://www.ckplayer.vip/jiexi/?url=', enabled: false },
  { name: '默认E', urlPrefix: 'https://jx.playerjy.com/?url=', enabled: false },
];

const platforms = [
  { name: '腾讯视频', domain: 'v.qq.com', color: '#00d084' },
  { name: '爱奇艺', domain: 'iqiyi.com', color: '#52d273' },
  { name: '优酷', domain: 'youku.com', color: '#26a5ff' },
  { name: '芒果TV', domain: 'mgtv.com', color: '#ffb000' },
  { name: '哔哩哔哩', domain: 'bilibili.com', color: '#42c7ff' },
  { name: '搜狐视频', domain: 'tv.sohu.com', color: '#f55c5c' },
];

// 内容源（采集资源站，MacCMS/苹果CMS 格式 API）
// 注意：第三方采集接口可用性随时变化，本项目不保证长期可用，
// 管理员可在后台「内容源」里随时增删/替换为可用接口。
const contentProviders = [
  {
    name: '量子资源',
    apiUrl: 'https://cj.lziapi.com/api.php/provide/vod/',
  },
  {
    name: '非凡资源',
    apiUrl: 'https://cj.ffzyapi.com/api.php/provide/vod/',
  },
  {
    name: '暴风资源',
    apiUrl: 'https://bfzyapi.com/api.php/provide/vod/',
  },
];

async function main() {
  // ===== 解析源 =====
  for (const [index, source] of parseSources.entries()) {
    await prisma.parseSource.upsert({
      where: { id: `seed-source-${index}` },
      update: { ...source, sortOrder: index },
      create: { id: `seed-source-${index}`, ...source, sortOrder: index },
    });
  }
  console.log(`已写入 ${parseSources.length} 个解析源`);

  // ===== 平台 =====
  for (const [index, platform] of platforms.entries()) {
    await prisma.platform.upsert({
      where: { domain: platform.domain },
      update: { ...platform, sortOrder: index },
      create: { ...platform, sortOrder: index },
    });
  }
  console.log(`已写入 ${platforms.length} 个平台`);

  // ===== 内容源 =====
  for (const [index, provider] of contentProviders.entries()) {
    await prisma.contentProvider.upsert({
      where: { id: `seed-provider-${index}` },
      update: { ...provider, sortOrder: index },
      create: { id: `seed-provider-${index}`, ...provider, sortOrder: index },
    });
  }
  console.log(`已写入 ${contentProviders.length} 个内容源`);

  // ===== 初始管理员 =====
  const adminEmail = process.env.ADMIN_EMAIL;
  const adminPassword = process.env.ADMIN_PASSWORD;
  if (adminEmail && adminPassword) {
    const passwordHash = await argon2.hash(adminPassword, {
      type: argon2.argon2id,
    });
    await prisma.user.upsert({
      where: { email: adminEmail.toLowerCase() },
      update: { role: Role.ADMIN, isEmailVerified: true },
      create: {
        email: adminEmail.toLowerCase(),
        passwordHash,
        displayName: '管理员',
        role: Role.ADMIN,
        isEmailVerified: true,
      },
    });
    console.log(`已创建/更新管理员: ${adminEmail}`);
  } else {
    console.log('未设置 ADMIN_EMAIL/ADMIN_PASSWORD，跳过管理员创建');
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
