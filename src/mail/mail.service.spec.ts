import { ConfigService } from '@nestjs/config';
import { MailService } from './mail.service';

const sendTransacEmail = jest.fn().mockResolvedValue({});
jest.mock('@getbrevo/brevo', () => ({
  BrevoClient: jest.fn(() => ({
    transactionalEmails: { sendTransacEmail },
  })),
}));

describe('MailService.sendCrisisAlert', () => {
  it('her alıcıya boş olmayan bir adla gönderir', async () => {
    const config = { get: () => 'deger' } as unknown as ConfigService;

    await new MailService(config).sendCrisisAlert({
      to: ['a@example.com', 'b@example.com'],
      contactLabel: 'Danışan',
      channel: 'Instagram',
      at: new Date('2026-12-28T19:00:00Z'),
      link: 'https://example.com',
    });

    expect(sendTransacEmail).toHaveBeenCalledTimes(2);
    for (const [request] of sendTransacEmail.mock.calls as [
      { to: { name: string }[] },
    ][]) {
      expect(request.to[0].name).not.toBe('');
    }
  });
});
