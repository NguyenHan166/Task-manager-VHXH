import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../../database/prisma.service';
import { ZaloAccountService } from './zalo-account.service';
import { ZaloApi, ZaloApiError } from './zalo-api';
import { ZaloDeliveryService } from './zalo-delivery.service';
import { limitedMessage, secretMatches } from './zalo-domain';
import { ZaloTaskSummaries } from './zalo-task-summaries';

const HELP =
  'Bot thông báo công việc\n/link MÃ – liên kết tài khoản\n/congviec – công việc cá nhân\n/homnay – công việc hôm nay\n/deadline – thời hạn\n/quahan – việc quá hạn\n/lichhop – lịch trong ứng dụng\n/pheduyet – việc chờ duyệt\n/thongbao – trạng thái nhận tin\n/test – gửi thử\n/unlink – hướng dẫn hủy liên kết';

@Injectable()
export class ZaloBotService {
  private readonly logger = new Logger(ZaloBotService.name);
  private polling = false;
  private nextPollAt = 0;

  constructor(
    private readonly db: PrismaService,
    private readonly api: ZaloApi,
    private readonly accounts: ZaloAccountService,
    private readonly delivery: ZaloDeliveryService,
    private readonly summaries: ZaloTaskSummaries,
  ) {}

  async webhook(secret: string | undefined, body: unknown) {
    if (
      !this.api.enabled ||
      this.api.polling ||
      !secretMatches(secret, this.api.webhookSecret)
    ) {
      throw new ForbiddenException('Webhook Zalo không được xác thực.');
    }
    const result = await this.accounts.receive(body);
    if (result)
      void this.respond(result).catch(() =>
        this.logger.warn('zalo_webhook_reply_failed'),
      );
    return { accepted: true };
  }

  @Cron('*/2 * * * * *')
  async poll() {
    if (
      !this.api.enabled ||
      !this.api.polling ||
      this.polling ||
      Date.now() < this.nextPollAt
    )
      return;
    this.polling = true;
    try {
      const update = await this.api.call('getUpdates', { timeout: 18 });
      const result = await this.accounts.receive(update);
      if (result) await this.respond(result);
    } catch (error) {
      this.nextPollAt = Date.now() + 30_000;
      this.logger.warn(
        `zalo_poll_failed code=${error instanceof ZaloApiError ? error.code : 'UNKNOWN'}`,
      );
    } finally {
      this.polling = false;
    }
  }

  private async respond(input: {
    chatId: string;
    userId?: string;
    command: string;
  }) {
    const { chatId, userId, command } = input;
    const reply = (text: string, path = '/profile') =>
      this.delivery.reply(
        chatId,
        limitedMessage(text, this.api.link(path)),
        userId,
      );
    if (command === '/help' || command === '/start') return reply(HELP);
    if (command === '/link-invalid')
      return reply(
        'Mã không hợp lệ, đã hết hạn hoặc tài khoản đã được liên kết. Kiểm tra lại trong Hồ sơ cá nhân.',
      );
    if (!userId)
      return reply('Mở Hồ sơ cá nhân trong ứng dụng để tạo mã liên kết Zalo.');
    const link = await this.db.zaloLink.findFirst({
      where: {
        userId,
        chatId,
        botId: this.api.botId,
        user: { status: 'ACTIVE' },
      },
      include: { user: true },
    });
    if (!link) return;
    if (command === '/unlink')
      return reply(
        'Để hủy an toàn, vào Hồ sơ cá nhân → Thông báo Zalo → Hủy liên kết.',
      );
    if (command === '/thongbao')
      return reply(
        link.enabled ? 'Thông báo Zalo đang bật.' : 'Thông báo Zalo đang tắt.',
      );
    if (command === '/test') {
      await this.accounts.queueTest(userId);
      return;
    }
    if (command === '/lichhop')
      return reply(
        'Lịch công tác hiện hiển thị mốc hạn của các nhiệm vụ.',
        '/calendar',
      );
    const kinds: Record<string, string> = {
      '/congviec': 'PERSONAL',
      '/homnay': 'TODAY',
      '/deadline': 'DEADLINE',
      '/quahan': 'OVERDUE',
      '/pheduyet': 'APPROVALS',
    };
    const kind = kinds[command];
    if (!kind)
      return reply('Lệnh không được hỗ trợ. Gõ /help để xem hướng dẫn.');
    const actor = { ...link.user, username: link.user.email, sessionId: '' };
    const result = await this.summaries.summary(
      actor,
      kind,
      new Date(),
    );
    return reply(
      result ??
        (kind === 'APPROVALS'
          ? 'Tài khoản không có quyền xem danh sách phê duyệt.'
          : 'Hiện không có nhiệm vụ phù hợp.'),
      kind === 'APPROVALS' &&
      (actor.role === 'MANAGER' || actor.role === 'DEPUTY_MANAGER')
        ? '/approvals'
        : actor.role === 'SYSTEM_ADMIN'
          ? '/settings'
        : '/tasks',
    );
  }
}
