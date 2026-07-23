import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import nodemailer from 'nodemailer';
import { AppConfigService } from '../config/app-config.service';

@Injectable()
export class MailService {
  constructor(private readonly config: AppConfigService) {}

  isConfigured(): boolean {
    const smtp = this.config.smtp;
    return Boolean(smtp.host && smtp.user && smtp.password && smtp.from);
  }

  async sendPasswordResetCode(email: string, code: string): Promise<void> {
    await this.sendCode({
      email,
      code,
      subject: '云栖视频密码重置验证码',
      heading: '重置云栖视频密码',
      suffix: '若非本人操作，请忽略此邮件。',
    });
  }

  async sendEmailVerificationCode(email: string, code: string): Promise<void> {
    await this.sendCode({
      email,
      code,
      subject: '云栖视频邮箱验证码',
      heading: '验证你的云栖视频邮箱',
      suffix: '完成验证后即可登录并同步播放记录。',
    });
  }

  private async sendCode({
    email,
    code,
    subject,
    heading,
    suffix,
  }: {
    email: string;
    code: string;
    subject: string;
    heading: string;
    suffix: string;
  }): Promise<void> {
    const smtp = this.config.smtp;
    if (!this.isConfigured()) {
      throw new ServiceUnavailableException('邮件服务尚未配置');
    }
    const transporter = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      auth: { user: smtp.user, pass: smtp.password },
      pool: true,
      maxConnections: 2,
    });
    await transporter.sendMail({
      from: smtp.from,
      to: email,
      subject,
      text: `你的验证码是 ${code}，10 分钟内有效。${suffix}`,
      html: `<div style="font-family:Arial,'Microsoft YaHei',sans-serif;color:#17191d"><h2>${heading}</h2><p>验证码：</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p><p>10 分钟内有效。${suffix}</p></div>`,
    });
    transporter.close();
  }
}
