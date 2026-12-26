import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AssistantService,
  MEDIA_REPLY,
  splitForChannel,
} from './assistant.service';
import { OpenAiUnavailableError } from './openai.client';
import { CRISIS_MESSAGE } from './crisis-message';
import { PrismaService } from '../prisma/prisma.service';

const CONVERSATION = {
  id: 'conv-1',
  channel: 'WHATSAPP',
  isBotActive: true,
  flaggedCrisis: false,
  contact: {
    id: 'contact-1',
    phone: '905550001122',
    instagramId: null,
    contactType: 'DANISAN',
    noticeSentAt: null,
  },
};

function buildPrismaMock() {
  const prisma = {
    $transaction: jest.fn<any, any>(),
    systemSetting: {
      findFirst: jest.fn<any, any>().mockResolvedValue({ id: 'settings-1' }),
      updateMany: jest.fn<any, any>().mockResolvedValue({ count: 1 }),
    },
    conversation: {
      updateMany: jest.fn<any, any>().mockResolvedValue({ count: 1 }),
      findUnique: jest.fn<any, any>().mockResolvedValue(CONVERSATION),
      update: jest.fn<any, any>().mockResolvedValue({}),
      count: jest.fn<any, any>().mockResolvedValue(0),
      findFirst: jest.fn<any, any>().mockResolvedValue(null),
    },
    contact: {
      update: jest.fn<any, any>().mockResolvedValue({}),
    },
    message: {
      findMany: jest
        .fn<any, any>()
        .mockResolvedValue([
          { senderType: 'CLIENT', content: 'Merhaba, randevu almak istiyorum' },
        ]),
      findFirst: jest.fn<any, any>().mockResolvedValue(null),
      count: jest.fn<any, any>().mockResolvedValue(0),
      create: jest.fn<any, any>().mockResolvedValue({}),
    },
    lead: {
      findFirst: jest.fn<any, any>().mockResolvedValue(null),
    },
    appointment: {
      findFirst: jest.fn<any, any>().mockResolvedValue(null),
    },
  };
  prisma.$transaction.mockImplementation((run: (tx: unknown) => unknown) =>
    run(prisma),
  );
  return prisma;
}

const PHONE_CONTACT = {
  id: 'contact-1',
  phone: '905550001122',
  instagramId: null,
  contactType: 'DANISAN',
  noticeSentAt: null,
};

type Mode = 'OFF' | 'SHADOW' | 'LIVE';

function buildDeps(
  mode: Mode = 'LIVE',
  overrides: Record<string, string> = {},
) {
  const prisma = buildPrismaMock();
  const settings: Record<string, string> = {
    ASSISTANT_DEBOUNCE_MS: '0',
    ASSISTANT_QUERY_REWRITE: 'false',
    ...overrides,
  };
  const config = {
    get: jest.fn((key: string, def?: string) => {
      if (key in settings) return settings[key];
      return def;
    }),
  } as unknown as ConfigService;
  const openai = { chat: jest.fn<any, any>() };
  const knowledge = {
    search: jest.fn<any, any>().mockResolvedValue({
      items: [
        {
          id: 'kb-1',
          title: 'Soru',
          content: 'Cevap',
          source: 'SSS',
          score: 0.9,
        },
      ],
      topScore: 0.9,
      threshold: 0.4,
    }),
    recordUnanswered: jest.fn<any, any>().mockResolvedValue(undefined),
  };
  const promptBuilder = {
    buildPriceTable: jest.fn<any, any>().mockResolvedValue('TABLO'),
    buildSystemPrompt: jest.fn<any, any>().mockReturnValue('SYSTEM'),
    buildKnowledgeContext: jest.fn<any, any>().mockReturnValue('BILGI'),
    // Gerçek PromptBuilder mantığının sade karşılığı: yalnızca ilgili kanalın eki.
    buildChannelAddendum: jest.fn<any, any>(
      (channel: string, addenda: Record<string, string | null>) => {
        const text =
          channel === 'WHATSAPP'
            ? addenda.whatsappAddendum
            : channel === 'INSTAGRAM'
              ? addenda.instagramAddendum
              : null;
        return text ? `\n\n[KANALA ÖZEL]\n${text}` : '';
      },
    ),
    buildChannelTag: jest.fn<any, any>().mockReturnValue('[KANAL]'),
    buildNowTag: jest.fn<any, any>().mockReturnValue('[ŞU AN]'),
  };
  const leads = { createFromTool: jest.fn<any, any>() };
  const handoffService = {
    handoff: jest.fn<any, any>().mockResolvedValue(undefined),
  };
  const metaSender = {
    sendText: jest.fn<any, any>().mockResolvedValue({ ok: true }),
  };
  const notifications = {
    notifyAdmins: jest.fn<any, any>().mockResolvedValue(undefined),
  };
  const inboxEvents = { emit: jest.fn<any, any>() };
  const settingsService = {
    getEffectiveMode: jest.fn<any, any>().mockResolvedValue(mode),
    getSettings: jest.fn<any, any>().mockResolvedValue({ noticeText: null }),
  };
  const crisisAlert = {
    alert: jest.fn<any, any>().mockResolvedValue(undefined),
  };
  const promptVersions = {
    getActiveContent: jest.fn<any, any>().mockResolvedValue('AKTIF PROMPT'),
    getActivePrompt: jest.fn<any, any>().mockResolvedValue({
      content: 'AKTIF PROMPT',
      whatsappAddendum: null,
      instagramAddendum: null,
    }),
  };

  const service = new AssistantService(
    prisma as unknown as PrismaService,
    config,
    openai as any,
    knowledge as any,
    promptBuilder as any,
    leads as any,
    handoffService as any,
    metaSender as any,
    notifications as any,
    inboxEvents as any,
    settingsService as any,
    crisisAlert as any,
    promptVersions as any,
  );

  return {
    service,
    prisma,
    openai,
    knowledge,
    leads,
    handoffService,
    metaSender,
    notifications,
    inboxEvents,
    settingsService,
    crisisAlert,
    promptVersions,
    promptBuilder,
  };
}

describe('AssistantService', () => {
  describe('mod OFF iken', () => {
    it('handleIncoming hiçbir şey çağırmaz', async () => {
      const deps = buildDeps('OFF');

      await deps.service.handleIncoming('conv-1', 'Merhaba');

      expect(deps.prisma.conversation.findUnique).not.toHaveBeenCalled();
      expect(deps.knowledge.search).not.toHaveBeenCalled();
      expect(deps.openai.chat).not.toHaveBeenCalled();
      expect(deps.metaSender.sendText).not.toHaveBeenCalled();
      expect(deps.handoffService.handoff).not.toHaveBeenCalled();
    });

    it('handleCrisis danışana mesaj göndermez ama personeli bilgilendirir', async () => {
      const deps = buildDeps('OFF');

      await deps.service.handleCrisis('conv-1');

      expect(deps.metaSender.sendText).not.toHaveBeenCalled();
      expect(deps.prisma.message.create).not.toHaveBeenCalled();
      expect(deps.notifications.notifyAdmins).toHaveBeenCalledWith(
        'DANGER_PANIC',
        expect.any(String),
      );
    });
  });

  describe('handleIncoming', () => {
    it('bot pasifse veya kriz işaretliyse LLM çağrılmaz', async () => {
      const deps = buildDeps('LIVE');
      deps.prisma.conversation.findUnique.mockResolvedValueOnce({
        ...CONVERSATION,
        isBotActive: false,
      });

      await deps.service.handleIncoming('conv-1', 'Merhaba');

      expect(deps.openai.chat).not.toHaveBeenCalled();
      expect(deps.metaSender.sendText).not.toHaveBeenCalled();
    });

    it('bilgi bankasında eşleşme yoksa soruyu bilinmeyenlere kaydeder', async () => {
      const deps = buildDeps('LIVE');
      deps.prisma.message.findMany.mockResolvedValue([]);
      deps.knowledge.search.mockResolvedValueOnce({ items: [], topScore: 0.1 });
      deps.openai.chat.mockResolvedValueOnce({
        content: 'Cevap',
        toolCalls: [],
      });

      await deps.service.handleIncoming('conv-1', 'Bilinmeyen soru');

      expect(deps.knowledge.recordUnanswered).toHaveBeenCalledWith(
        'conv-1',
        'Bilinmeyen soru',
        0.1,
      );
    });

    it('lead_tool çağrısını çalıştırır, tool sonucunu geri verir ve final metni gönderir', async () => {
      const deps = buildDeps('LIVE');
      deps.openai.chat
        .mockResolvedValueOnce({
          content: null,
          toolCalls: [
            {
              id: 'call-1',
              name: 'lead_tool',
              arguments: JSON.stringify({
                hizmet: 'bireysel',
                ad_soyad: 'Ayşe Yılmaz',
                arama_saati: '14:00',
                ozet: 'Bireysel görüşme',
              }),
            },
          ],
        })
        .mockResolvedValueOnce({
          content: 'Teşekkürler, sizi arayacağız.',
          toolCalls: [],
        });
      deps.leads.createFromTool.mockResolvedValueOnce({
        ok: true,
        message: 'Arama talebi kaydedildi.',
      });

      await deps.service.handleIncoming('conv-1', 'Merhaba');

      expect(deps.leads.createFromTool).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'conv-1', channel: 'WHATSAPP' }),
        CONVERSATION.contact,
        expect.objectContaining({
          ad_soyad: 'Ayşe Yılmaz',
          hizmet: 'bireysel',
        }),
      );

      const secondCallMessages = deps.openai.chat.mock.calls[1][0].messages;
      expect(secondCallMessages).toContainEqual({
        role: 'tool',
        tool_call_id: 'call-1',
        content: 'Arama talebi kaydedildi.',
      });

      expect(deps.metaSender.sendText).toHaveBeenCalledWith(
        'WHATSAPP',
        '905550001122',
        'Teşekkürler, sizi arayacağız.',
      );
      expect(deps.prisma.message.create).toHaveBeenCalledWith({
        data: {
          conversationId: 'conv-1',
          senderType: 'BOT',
          content: 'Teşekkürler, sizi arayacağız.',
          metaMessageId: null,
          retrieval: expect.objectContaining({ topScore: 0.9 }),
        },
      });
    });

    it('personel_aktar_tool devir yapar', async () => {
      const deps = buildDeps('LIVE');
      deps.openai.chat
        .mockResolvedValueOnce({
          content: null,
          toolCalls: [
            {
              id: 'call-2',
              name: 'personel_aktar_tool',
              arguments: JSON.stringify({
                sebep: 'sikayet',
                ozet: 'Şikayet var',
              }),
            },
          ],
        })
        .mockResolvedValueOnce({
          content: 'Ekibimiz ilgilenecek.',
          toolCalls: [],
        });

      await deps.service.handleIncoming('conv-1', 'Şikayetim var');

      expect(deps.handoffService.handoff).toHaveBeenCalledWith(
        'conv-1',
        'sikayet',
        'Şikayet var',
      );
    });

    it('OpenAI hatasında konuşmayı personele devreder, danışana mesaj göndermez', async () => {
      const deps = buildDeps('LIVE');
      deps.openai.chat.mockRejectedValueOnce(new OpenAiUnavailableError());

      await deps.service.handleIncoming('conv-1', 'Merhaba');

      expect(deps.handoffService.handoff).toHaveBeenCalledWith(
        'conv-1',
        'bilinmeyen_konu',
        'Asistan hata verdi',
      );
      expect(deps.metaSender.sendText).not.toHaveBeenCalled();
    });

    it('yanıt Meta’ya gönderilemezse personele devreder, BOT mesajı kaydetmez', async () => {
      const deps = buildDeps('LIVE');
      deps.openai.chat.mockResolvedValueOnce({
        content: 'Cevap',
        toolCalls: [],
      });
      deps.metaSender.sendText.mockResolvedValueOnce({ ok: false });

      await deps.service.handleIncoming('conv-1', 'Merhaba');

      expect(deps.handoffService.handoff).toHaveBeenCalledWith(
        'conv-1',
        'bilinmeyen_konu',
        'Asistan yanıtı danışana gönderilemedi',
      );
      expect(deps.prisma.message.create).not.toHaveBeenCalled();
    });

    it('LLM çalışırken personel devraldıysa bot yanıtını göndermez', async () => {
      const deps = buildDeps('LIVE');
      deps.openai.chat.mockResolvedValueOnce({
        content: 'Cevap',
        toolCalls: [],
      });
      deps.prisma.conversation.findUnique
        .mockResolvedValueOnce(CONVERSATION)
        .mockResolvedValueOnce({ isBotActive: false });

      await deps.service.handleIncoming('conv-1', 'Merhaba');

      expect(deps.metaSender.sendText).not.toHaveBeenCalled();
      expect(deps.prisma.message.create).not.toHaveBeenCalled();
      expect(deps.handoffService.handoff).not.toHaveBeenCalled();
    });

    it('personel_aktar_tool ile kendisi devrettiyse bilgilendirme mesajını yine gönderir', async () => {
      const deps = buildDeps('LIVE');
      deps.openai.chat
        .mockResolvedValueOnce({
          content: null,
          toolCalls: [
            {
              id: 'call-3',
              name: 'personel_aktar_tool',
              arguments: JSON.stringify({ sebep: 'sikayet', ozet: 'Şikayet' }),
            },
          ],
        })
        .mockResolvedValueOnce({
          content: 'Ekibimize iletiyorum.',
          toolCalls: [],
        });
      deps.prisma.conversation.findUnique
        .mockResolvedValueOnce(CONVERSATION)
        .mockResolvedValue({ isBotActive: false });

      await deps.service.handleIncoming('conv-1', 'Şikayetim var');

      expect(deps.metaSender.sendText).toHaveBeenCalledWith(
        'WHATSAPP',
        '905550001122',
        'Ekibimize iletiyorum.',
      );
    });

    it('aynı konuşmadaki mesajları sıralı işler', async () => {
      const deps = buildDeps('LIVE');
      const order: string[] = [];
      deps.openai.chat.mockImplementation(async ({ messages }: any) => {
        const last = messages[messages.length - 1].content as string;
        order.push(`start:${last}`);
        await new Promise((resolve) => setTimeout(resolve, 5));
        order.push(`end:${last}`);
        return { content: 'ok', toolCalls: [] };
      });

      await Promise.all([
        deps.service.handleIncoming('conv-1', 'ilk'),
        deps.service.handleIncoming('conv-1', 'ikinci'),
      ]);

      expect(order[0]).toMatch(/^start:/);
      expect(order[1]).toMatch(/^end:/);
      expect(order[2]).toMatch(/^start:/);
      expect(order[3]).toMatch(/^end:/);
    });
  });

  describe('handleCrisis', () => {
    it('kilit açıkken acil mesajı gönderir, BOT mesajı kaydeder ve DANGER_PANIC bildirir', async () => {
      const deps = buildDeps('LIVE');
      deps.metaSender.sendText.mockResolvedValueOnce({
        ok: true,
        messageId: 'wamid-c1',
      });

      await deps.service.handleCrisis('conv-1');

      expect(deps.metaSender.sendText).toHaveBeenCalledWith(
        'WHATSAPP',
        '905550001122',
        CRISIS_MESSAGE,
      );
      expect(deps.prisma.message.create).toHaveBeenCalledWith({
        data: {
          conversationId: 'conv-1',
          senderType: 'BOT',
          content: CRISIS_MESSAGE,
          metaMessageId: 'wamid-c1',
          deliveryStatus: 'SENT',
        },
      });
      expect(deps.notifications.notifyAdmins).toHaveBeenCalledWith(
        'DANGER_PANIC',
        expect.any(String),
      );
      expect(deps.inboxEvents.emit).toHaveBeenCalledWith('message.created', {
        conversationId: 'conv-1',
        message: {},
      });
    });
  });
});

const realTimers = jest.requireActual<typeof import('timers')>('timers');
const flushPromises = () =>
  new Promise<void>((resolve) => realTimers.setImmediate(() => resolve()));
const MEDIA = '[desteklenmeyen mesaj tipi: audio]';

describe('bekleme süresi (debounce)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('art arda mesajlarda tek tur çalışır ve sorgu mesajları birleştirir', async () => {
    const deps = buildDeps('LIVE', { ASSISTANT_DEBOUNCE_MS: '5000' });
    deps.prisma.message.findMany.mockResolvedValue([
      { senderType: 'CLIENT', content: 'randevu' },
      { senderType: 'CLIENT', content: 'saat kaçta' },
      { senderType: 'CLIENT', content: 'yarın mı' },
    ]);
    deps.openai.chat.mockResolvedValue({ content: 'ok', toolCalls: [] });

    void deps.service.handleIncoming('conv-1', 'randevu');
    jest.advanceTimersByTime(3000);
    void deps.service.handleIncoming('conv-1', 'saat kaçta');
    jest.advanceTimersByTime(3000);
    void deps.service.handleIncoming('conv-1', 'yarın mı');
    jest.advanceTimersByTime(4999);
    await flushPromises();
    expect(deps.openai.chat).not.toHaveBeenCalled();

    jest.advanceTimersByTime(1);
    await flushPromises();
    expect(deps.openai.chat).toHaveBeenCalledTimes(1);
    expect(deps.knowledge.search).toHaveBeenCalledWith(
      'randevu\nsaat kaçta\nyarın mı',
    );
  });

  it('bekleme sırasında gelen metin, medya turunu metin turuna çevirir', async () => {
    const deps = buildDeps('LIVE', { ASSISTANT_DEBOUNCE_MS: '5000' });
    deps.openai.chat.mockResolvedValue({ content: 'ok', toolCalls: [] });

    void deps.service.handleIncoming('conv-1', MEDIA, { kind: 'unsupported' });
    void deps.service.handleIncoming('conv-1', 'Merhaba');
    jest.advanceTimersByTime(5000);
    await flushPromises();

    expect(deps.openai.chat).toHaveBeenCalledTimes(1);
    expect(deps.metaSender.sendText).toHaveBeenCalledWith(
      'WHATSAPP',
      '905550001122',
      'ok',
    );
  });

  it('cevap hazırlanırken yeni metin gelirse eski cevap gönderilmez', async () => {
    const deps = buildDeps('LIVE', { ASSISTANT_DEBOUNCE_MS: '5000' });
    let finishFirst: (value: unknown) => void = () => {};
    deps.openai.chat
      .mockImplementationOnce(
        () => new Promise((resolve) => (finishFirst = resolve)),
      )
      .mockResolvedValue({ content: 'ikinci', toolCalls: [] });

    void deps.service.handleIncoming('conv-1', 'bir');
    jest.advanceTimersByTime(5000);
    await flushPromises();
    void deps.service.handleIncoming('conv-1', 'iki');
    finishFirst({ content: 'birinci', toolCalls: [] });
    await flushPromises();
    jest.advanceTimersByTime(5000);
    await flushPromises();

    expect(deps.metaSender.sendText).toHaveBeenCalledTimes(1);
    expect(deps.metaSender.sendText).toHaveBeenCalledWith(
      'WHATSAPP',
      '905550001122',
      'ikinci',
    );
  });

  it.each([
    ['merhaba', 'Tabii 🌺 исидики', 'Tabii 🌺'],
    ['Здравствуйте', 'Да 🌺', 'Да 🌺'],
  ])(
    'danışan yazmadığı alfabedeki harfler cevaptan atılır: %s',
    async (question, raw, sent) => {
      const deps = buildDeps('LIVE', { ASSISTANT_DEBOUNCE_MS: '5000' });
      deps.prisma.message.findMany.mockResolvedValue([
        { senderType: 'CLIENT', content: question },
      ]);
      deps.openai.chat.mockResolvedValue({ content: raw, toolCalls: [] });

      void deps.service.handleIncoming('conv-1', question);
      jest.advanceTimersByTime(5000);
      await flushPromises();

      expect(deps.metaSender.sendText).toHaveBeenCalledWith(
        'WHATSAPP',
        '905550001122',
        sent,
      );
    },
  );

  it('cevap hazırlanırken yalnız medya gelirse metin cevabı gönderilir', async () => {
    const deps = buildDeps('LIVE', { ASSISTANT_DEBOUNCE_MS: '5000' });
    let finishFirst: (value: unknown) => void = () => {};
    deps.openai.chat.mockImplementationOnce(
      () => new Promise((resolve) => (finishFirst = resolve)),
    );

    void deps.service.handleIncoming('conv-1', 'bir');
    jest.advanceTimersByTime(5000);
    await flushPromises();
    void deps.service.handleIncoming('conv-1', MEDIA, { kind: 'unsupported' });
    finishFirst({ content: 'birinci', toolCalls: [] });
    await flushPromises();

    expect(deps.metaSender.sendText).toHaveBeenCalledWith(
      'WHATSAPP',
      '905550001122',
      'birinci',
    );
  });

  it('kriz geldiğinde bekleyen turu iptal eder', async () => {
    const deps = buildDeps('LIVE', { ASSISTANT_DEBOUNCE_MS: '5000' });

    void deps.service.handleIncoming('conv-1', 'Merhaba');
    await deps.service.handleCrisis('conv-1');
    jest.advanceTimersByTime(10000);
    await flushPromises();

    expect(deps.openai.chat).not.toHaveBeenCalled();
    expect(deps.notifications.notifyAdmins).toHaveBeenCalledWith(
      'DANGER_PANIC',
      expect.any(String),
    );
  });
});

describe('tekrar eden kriz', () => {
  it('danışana mesaj göndermez, yalnız personeli bilgilendirir', async () => {
    const deps = buildDeps('LIVE');

    await deps.service.handleCrisis('conv-1', { repeat: true });

    expect(deps.metaSender.sendText).not.toHaveBeenCalled();
    expect(deps.prisma.message.create).not.toHaveBeenCalled();
    expect(deps.notifications.notifyAdmins).toHaveBeenCalledWith(
      'DANGER_PANIC',
      expect.stringContaining('Kriz konuşmasında yeni kriz ifadesi'),
    );
  });
});

describe('desteklenmeyen mesajlar (medya)', () => {
  it('ilk medya mesajında sabit cevap gönderir, LLM ve bilgi bankasını çağırmaz', async () => {
    const deps = buildDeps('LIVE');
    deps.metaSender.sendText.mockResolvedValueOnce({
      ok: true,
      messageId: 'wamid-m1',
    });

    await deps.service.handleIncoming('conv-1', MEDIA, { kind: 'unsupported' });

    expect(deps.metaSender.sendText).toHaveBeenCalledWith(
      'WHATSAPP',
      '905550001122',
      MEDIA_REPLY,
    );
    expect(deps.prisma.message.create).toHaveBeenCalledWith({
      data: {
        conversationId: 'conv-1',
        senderType: 'BOT',
        content: MEDIA_REPLY,
        metaMessageId: 'wamid-m1',
        deliveryStatus: 'SENT',
      },
    });
    expect(deps.openai.chat).not.toHaveBeenCalled();
    expect(deps.knowledge.search).not.toHaveBeenCalled();
    expect(deps.knowledge.recordUnanswered).not.toHaveBeenCalled();
  });

  it('ikinci medya mesajında konuşmayı personele devreder', async () => {
    const deps = buildDeps('LIVE');
    deps.prisma.message.findFirst.mockResolvedValueOnce({ id: 'msg-1' });

    await deps.service.handleIncoming('conv-1', MEDIA, { kind: 'unsupported' });

    expect(deps.handoffService.handoff).toHaveBeenCalledWith(
      'conv-1',
      'bilinmeyen_konu',
      'Danışan medya mesajı gönderiyor (sesli mesaj/görsel)',
    );
    expect(deps.metaSender.sendText).not.toHaveBeenCalled();
    expect(deps.openai.chat).not.toHaveBeenCalled();
  });

  it('geçmişteki desteklenmeyen mesajlar LLM mesajlarına girmez', async () => {
    const deps = buildDeps('LIVE');
    deps.prisma.message.findMany.mockResolvedValue([
      { senderType: 'CLIENT', content: MEDIA },
      { senderType: 'BOT', content: 'Önceki cevap' },
      { senderType: 'CLIENT', content: 'Merhaba' },
    ]);
    deps.openai.chat.mockResolvedValueOnce({ content: 'Cevap', toolCalls: [] });

    await deps.service.handleIncoming('conv-1', 'Yeni soru');

    const messages = deps.openai.chat.mock.calls[0][0].messages;
    expect(JSON.stringify(messages)).not.toContain('desteklenmeyen mesaj tipi');
    expect(messages).toContainEqual(
      expect.objectContaining({ role: 'assistant', content: 'Önceki cevap' }),
    );
  });
});

describe('saatlik cevap sınırı', () => {
  it('sınır aşılınca LLM çağrılmaz ve personele devredilir', async () => {
    const deps = buildDeps('LIVE');
    deps.prisma.message.count.mockResolvedValueOnce(20);

    await deps.service.handleIncoming('conv-1', 'Merhaba');

    expect(deps.openai.chat).not.toHaveBeenCalled();
    expect(deps.metaSender.sendText).not.toHaveBeenCalled();
    expect(deps.handoffService.handoff).toHaveBeenCalledWith(
      'conv-1',
      'bilinmeyen_konu',
      'Saatlik bot cevap sınırı aşıldı',
    );
  });
});

describe('Instagram mesaj bölme', () => {
  const INSTAGRAM_CONVERSATION = {
    ...CONVERSATION,
    channel: 'INSTAGRAM',
    contact: { ...PHONE_CONTACT, phone: null, instagramId: 'igsid-1' },
  };

  it('uzun cevabı parçalara böler ve her parçayı kendi kimliğiyle kaydeder', async () => {
    const deps = buildDeps('LIVE', { INSTAGRAM_MAX_CHARS: '1000' });
    deps.prisma.conversation.findUnique.mockResolvedValue(
      INSTAGRAM_CONVERSATION,
    );
    deps.openai.chat.mockResolvedValueOnce({
      content: `${'A'.repeat(600)}\n\n${'B'.repeat(600)}`,
      toolCalls: [],
    });
    deps.metaSender.sendText
      .mockResolvedValueOnce({ ok: true, messageId: 'ig-1' })
      .mockResolvedValueOnce({ ok: true, messageId: 'ig-2' });

    await deps.service.handleIncoming('conv-1', 'Merhaba');

    expect(deps.metaSender.sendText).toHaveBeenNthCalledWith(
      1,
      'INSTAGRAM',
      'igsid-1',
      'A'.repeat(600),
    );
    expect(deps.metaSender.sendText).toHaveBeenNthCalledWith(
      2,
      'INSTAGRAM',
      'igsid-1',
      'B'.repeat(600),
    );
    expect(deps.prisma.message.create).toHaveBeenNthCalledWith(1, {
      data: {
        conversationId: 'conv-1',
        senderType: 'BOT',
        content: 'A'.repeat(600),
        metaMessageId: 'ig-1',
        deliveryStatus: 'SENT',
        retrieval: expect.objectContaining({ topScore: 0.9 }),
      },
    });
    expect(deps.prisma.message.create).toHaveBeenNthCalledWith(2, {
      data: {
        conversationId: 'conv-1',
        senderType: 'BOT',
        content: 'B'.repeat(600),
        metaMessageId: 'ig-2',
        deliveryStatus: 'SENT',
      },
    });
  });

  it('bir parça başarısız olursa kalanları göndermez ve personele devreder', async () => {
    const deps = buildDeps('LIVE', { INSTAGRAM_MAX_CHARS: '1000' });
    deps.prisma.conversation.findUnique.mockResolvedValue(
      INSTAGRAM_CONVERSATION,
    );
    deps.openai.chat.mockResolvedValueOnce({
      content: ['A'.repeat(600), 'B'.repeat(600), 'C'.repeat(600)].join('\n\n'),
      toolCalls: [],
    });
    deps.metaSender.sendText
      .mockResolvedValueOnce({ ok: true, messageId: 'ig-1' })
      .mockResolvedValueOnce({ ok: false });

    await deps.service.handleIncoming('conv-1', 'Merhaba');

    expect(deps.metaSender.sendText).toHaveBeenCalledTimes(2);
    expect(deps.prisma.message.create).toHaveBeenCalledTimes(1);
    expect(deps.handoffService.handoff).toHaveBeenCalledWith(
      'conv-1',
      'bilinmeyen_konu',
      'Asistan yanıtı danışana gönderilemedi',
    );
  });
});

describe('splitForChannel', () => {
  it('sınır içindeki metni olduğu gibi döndürür', () => {
    expect(splitForChannel('Merhaba', 10)).toEqual(['Merhaba']);
  });

  it('önce boş satırdan böler', () => {
    expect(splitForChannel('aaaaa\n\nbbbbb', 8)).toEqual(['aaaaa', 'bbbbb']);
  });

  it('boş satır yoksa cümle sonundan böler', () => {
    expect(splitForChannel('Bir cümle. İkinci cümle burada.', 12)).toEqual([
      'Bir cümle.',
      'İkinci cümle',
      'burada.',
    ]);
  });

  it('cümle sonu da yoksa boşluktan, boşluk da yoksa sert böler', () => {
    expect(splitForChannel('x'.repeat(25), 10)).toEqual([
      'x'.repeat(10),
      'x'.repeat(10),
      'x'.repeat(5),
    ]);
  });

  it('hiçbir parça sınırı aşmaz ve metni bozmaz', () => {
    const text = Array.from({ length: 300 }, (_, i) => `Cümle ${i}.`).join(' ');
    const parts = splitForChannel(text, 1000);
    expect(parts.every((part) => part.length <= 1000)).toBe(true);
    expect(parts.join(' ')).toBe(text);
  });
});

describe('gölge mod (SHADOW)', () => {
  it('cevabı göndermez, taslak olarak kaydeder ve lastMessageAt güncellemez', async () => {
    const deps = buildDeps('SHADOW');
    deps.openai.chat.mockResolvedValueOnce({
      content: 'Taslak cevap',
      toolCalls: [],
    });

    await deps.service.handleIncoming('conv-1', 'Merhaba');

    expect(deps.metaSender.sendText).not.toHaveBeenCalled();
    expect(deps.prisma.message.create).toHaveBeenCalledWith({
      data: {
        conversationId: 'conv-1',
        senderType: 'BOT',
        content: 'Taslak cevap',
        isDraft: true,
        draftMeta: { mode: 'SHADOW', tools: [] },
        retrieval: expect.objectContaining({ topScore: 0.9 }),
      },
    });
    expect(deps.prisma.conversation.update).not.toHaveBeenCalled();
    expect(deps.inboxEvents.emit).toHaveBeenCalledWith(
      'message.created',
      expect.objectContaining({ conversationId: 'conv-1' }),
    );
    expect(deps.handoffService.handoff).not.toHaveBeenCalled();
  });

  it('araçları çalıştırmaz, çağrıları draftMeta.tools içine yazar', async () => {
    const deps = buildDeps('SHADOW');
    const leadArgs = {
      hizmet: 'bireysel',
      ad_soyad: 'Ayşe Yılmaz',
      arama_saati: '14:00',
      ozet: 'Bireysel görüşme',
    };
    const handoffArgs = { sebep: 'sikayet', ozet: 'Özet' };
    deps.openai.chat
      .mockResolvedValueOnce({
        content: null,
        toolCalls: [
          {
            id: 'call-1',
            name: 'lead_tool',
            arguments: JSON.stringify(leadArgs),
          },
          {
            id: 'call-2',
            name: 'personel_aktar_tool',
            arguments: JSON.stringify(handoffArgs),
          },
        ],
      })
      .mockResolvedValueOnce({ content: 'Taslak metin', toolCalls: [] });

    await deps.service.handleIncoming('conv-1', 'Merhaba');

    expect(deps.leads.createFromTool).not.toHaveBeenCalled();
    expect(deps.handoffService.handoff).not.toHaveBeenCalled();
    expect(deps.openai.chat.mock.calls[1][0].messages).toContainEqual({
      role: 'tool',
      tool_call_id: 'call-1',
      content:
        'Arama talebi kaydedildi. Ekibimiz danışanı "14:00" tercihine göre arayacak.',
    });
    expect(deps.openai.chat.mock.calls[1][0].messages).toContainEqual({
      role: 'tool',
      tool_call_id: 'call-2',
      content:
        'Konuşma ekip personeline devredildi. Danışana kısa bir bilgilendirme mesajı yazın.',
    });
    expect(deps.prisma.message.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        content: 'Taslak metin',
        isDraft: true,
        draftMeta: {
          mode: 'SHADOW',
          tools: [
            { name: 'lead_tool', args: leadArgs },
            { name: 'personel_aktar_tool', args: handoffArgs },
          ],
        },
      }),
    });
  });

  it('taslak turda saatlik sınır uygulanmaz', async () => {
    const deps = buildDeps('SHADOW');
    deps.prisma.message.count.mockResolvedValueOnce(999);
    deps.openai.chat.mockResolvedValueOnce({
      content: 'Taslak',
      toolCalls: [],
    });

    await deps.service.handleIncoming('conv-1', 'Merhaba');

    expect(deps.openai.chat).toHaveBeenCalled();
    expect(deps.handoffService.handoff).not.toHaveBeenCalled();
  });

  it('cevaplanamayan soru gölge modda da kaydedilir', async () => {
    const deps = buildDeps('SHADOW');
    deps.knowledge.search.mockResolvedValueOnce({ items: [], topScore: 0.1 });
    deps.openai.chat.mockResolvedValueOnce({
      content: 'Taslak',
      toolCalls: [],
    });

    await deps.service.handleIncoming('conv-1', 'Bilinmeyen soru');

    expect(deps.knowledge.recordUnanswered).toHaveBeenCalledWith(
      'conv-1',
      expect.any(String),
      0.1,
    );
  });

  it('medya turunda sabit cevabı taslak yazar ve ikinci medyada da devretmez', async () => {
    const deps = buildDeps('SHADOW');
    deps.prisma.message.findFirst.mockResolvedValueOnce({ id: 'msg-1' });

    await deps.service.handleIncoming('conv-1', MEDIA, { kind: 'unsupported' });

    expect(deps.metaSender.sendText).not.toHaveBeenCalled();
    expect(deps.handoffService.handoff).not.toHaveBeenCalled();
    expect(deps.prisma.message.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        content: MEDIA_REPLY,
        isDraft: true,
        draftMeta: { mode: 'SHADOW', tools: [] },
      }),
    });
  });

  it('kriz: taslak yazar, e-posta ve personel bildirimi çalışır', async () => {
    const deps = buildDeps('SHADOW');

    await deps.service.handleCrisis('conv-1');

    expect(deps.metaSender.sendText).not.toHaveBeenCalled();
    expect(deps.prisma.message.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        content: CRISIS_MESSAGE,
        isDraft: true,
      }),
    });
    expect(deps.crisisAlert.alert).toHaveBeenCalledWith('conv-1', 'detected');
    expect(deps.notifications.notifyAdmins).toHaveBeenCalledWith(
      'DANGER_PANIC',
      expect.any(String),
    );
  });
});

describe('taslak (draftOnly) ve mod kuralları', () => {
  it('draftOnly turu LIVE modda bile taslak olur ve STANDBY işaretlenir', async () => {
    const deps = buildDeps('LIVE');
    deps.openai.chat.mockResolvedValueOnce({
      content: 'Taslak',
      toolCalls: [],
    });

    await deps.service.handleIncoming('conv-1', 'Merhaba', { draftOnly: true });

    expect(deps.metaSender.sendText).not.toHaveBeenCalled();
    expect(deps.prisma.message.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        isDraft: true,
        draftMeta: { mode: 'STANDBY', tools: [] },
      }),
    });
    expect(deps.handoffService.handoff).not.toHaveBeenCalled();
  });

  it('standby krizinde LIVE modda bile kriz mesajı gönderilmez, STANDBY taslağı olur', async () => {
    const deps = buildDeps('LIVE');

    await deps.service.handleCrisis('conv-1', { draftOnly: true });

    expect(deps.metaSender.sendText).not.toHaveBeenCalled();
    expect(deps.prisma.message.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        content: CRISIS_MESSAGE,
        isDraft: true,
        draftMeta: { mode: 'STANDBY', tools: [] },
      }),
    });
    // Personel uyarısı standby'da da gider.
    expect(deps.crisisAlert.alert).toHaveBeenCalledWith('conv-1', 'detected');
    expect(deps.notifications.notifyAdmins).toHaveBeenCalledWith(
      'DANGER_PANIC',
      expect.any(String),
    );
  });

  it('OFF modunda handleCrisis mesaj yazmaz ama e-posta gönderir', async () => {
    const deps = buildDeps('OFF');

    await deps.service.handleCrisis('conv-1', { repeat: true });

    expect(deps.metaSender.sendText).not.toHaveBeenCalled();
    expect(deps.prisma.message.create).not.toHaveBeenCalled();
    expect(deps.crisisAlert.alert).toHaveBeenCalledWith('conv-1', 'repeat');
  });

  it('taslaklar konuşma geçmişine ve son cevap sorgusuna girmez', async () => {
    const deps = buildDeps('LIVE');
    deps.openai.chat.mockResolvedValueOnce({ content: 'ok', toolCalls: [] });

    await deps.service.handleIncoming('conv-1', 'Merhaba');

    expect(deps.prisma.message.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          conversationId: 'conv-1',
          isDraft: false,
        }),
      }),
    );
    expect(deps.prisma.message.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ isDraft: false }),
      }),
    );
    expect(deps.prisma.message.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ isDraft: false }),
      }),
    );
  });

  it('tekrar eden kriz repeat türüyle e-posta tetikler ve mesaj göndermez', async () => {
    const deps = buildDeps('LIVE');

    await deps.service.handleCrisis('conv-1', { repeat: true });

    expect(deps.metaSender.sendText).not.toHaveBeenCalled();
    expect(deps.crisisAlert.alert).toHaveBeenCalledWith('conv-1', 'repeat');
  });
});

describe('bekleme süresi ve taslak', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('bekleme penceresinde bir mesaj taslak ise tur taslak olur', async () => {
    const deps = buildDeps('LIVE', { ASSISTANT_DEBOUNCE_MS: '5000' });
    deps.openai.chat.mockResolvedValue({ content: 'ok', toolCalls: [] });

    void deps.service.handleIncoming('conv-1', 'randevu', { draftOnly: true });
    jest.advanceTimersByTime(1000);
    void deps.service.handleIncoming('conv-1', 'saat kaçta');
    jest.advanceTimersByTime(5000);
    await flushPromises();

    expect(deps.metaSender.sendText).not.toHaveBeenCalled();
    expect(deps.prisma.message.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        isDraft: true,
        draftMeta: { mode: 'STANDBY', tools: [] },
      }),
    });
  });
});

describe('kişi tipi (uzman / iç ekip)', () => {
  it.each(['UZMAN', 'EKIP'])(
    '%s kişiye cevap vermez ve uzman_ekip ile devreder',
    async (contactType) => {
      const deps = buildDeps('LIVE');
      deps.prisma.conversation.findUnique.mockResolvedValue({
        ...CONVERSATION,
        contact: { ...CONVERSATION.contact, contactType },
      });

      await deps.service.handleIncoming('conv-1', 'Merhaba');

      expect(deps.openai.chat).not.toHaveBeenCalled();
      expect(deps.metaSender.sendText).not.toHaveBeenCalled();
      expect(deps.handoffService.handoff).toHaveBeenCalledWith(
        'conv-1',
        'uzman_ekip',
        'Uzman veya iç ekip mesajı — Elif cevap vermez',
      );
    },
  );

  it('gölge modda uzman kişide devir yapmaz', async () => {
    const deps = buildDeps('SHADOW');
    deps.prisma.conversation.findUnique.mockResolvedValue({
      ...CONVERSATION,
      contact: { ...CONVERSATION.contact, contactType: 'UZMAN' },
    });

    await deps.service.handleIncoming('conv-1', 'Merhaba');

    expect(deps.openai.chat).not.toHaveBeenCalled();
    expect(deps.handoffService.handoff).not.toHaveBeenCalled();
  });

  it('uzman kişiye kriz mesajı gönderilmez ama e-posta gider', async () => {
    const deps = buildDeps('LIVE');
    deps.prisma.conversation.findUnique.mockResolvedValue({
      ...CONVERSATION,
      contact: { ...CONVERSATION.contact, contactType: 'UZMAN' },
    });

    await deps.service.handleCrisis('conv-1');

    expect(deps.metaSender.sendText).not.toHaveBeenCalled();
    expect(deps.crisisAlert.alert).toHaveBeenCalledWith('conv-1', 'detected');
  });
});

describe('aydınlatma metni', () => {
  const NOTICE = 'Bu sohbet yapay zekâ destekli asistan tarafından yanıtlanır.';

  const withNotice = (deps: ReturnType<typeof buildDeps>) =>
    deps.settingsService.getSettings.mockResolvedValue({
      mode: 'LIVE',
      envEnabled: true,
      effectiveMode: 'LIVE',
      noticeText: NOTICE,
    });

  it('LIVE modda ilk gerçek cevaptan önce bir kez gönderilir', async () => {
    const deps = buildDeps('LIVE');
    withNotice(deps);
    deps.openai.chat.mockResolvedValueOnce({ content: 'Cevap', toolCalls: [] });

    await deps.service.handleIncoming('conv-1', 'Merhaba');

    expect(deps.metaSender.sendText.mock.calls.map((c) => c[2])).toEqual([
      NOTICE,
      'Cevap',
    ]);
    expect(deps.prisma.contact.update).toHaveBeenCalledWith({
      where: { id: 'contact-1' },
      data: { noticeSentAt: expect.any(Date) },
    });
  });

  it('noticeSentAt doluysa tekrar gönderilmez', async () => {
    const deps = buildDeps('LIVE');
    withNotice(deps);
    deps.prisma.conversation.findUnique.mockResolvedValue({
      ...CONVERSATION,
      contact: { ...CONVERSATION.contact, noticeSentAt: new Date() },
    });
    deps.openai.chat.mockResolvedValueOnce({ content: 'Cevap', toolCalls: [] });

    await deps.service.handleIncoming('conv-1', 'Merhaba');

    expect(deps.metaSender.sendText.mock.calls.map((c) => c[2])).toEqual([
      'Cevap',
    ]);
    expect(deps.prisma.contact.update).not.toHaveBeenCalled();
  });

  it('aydınlatma gönderilemezse cevap yine gider ve kayıt işaretlenmez', async () => {
    const deps = buildDeps('LIVE');
    withNotice(deps);
    deps.metaSender.sendText.mockResolvedValueOnce({ ok: false });
    deps.openai.chat.mockResolvedValueOnce({ content: 'Cevap', toolCalls: [] });

    await deps.service.handleIncoming('conv-1', 'Merhaba');

    expect(deps.metaSender.sendText.mock.calls.map((c) => c[2])).toEqual([
      NOTICE,
      'Cevap',
    ]);
    expect(deps.prisma.contact.update).not.toHaveBeenCalled();
  });

  it('metin boşsa aydınlatma gönderilmez', async () => {
    const deps = buildDeps('LIVE');
    deps.openai.chat.mockResolvedValueOnce({ content: 'Cevap', toolCalls: [] });

    await deps.service.handleIncoming('conv-1', 'Merhaba');

    expect(deps.metaSender.sendText.mock.calls.map((c) => c[2])).toEqual([
      'Cevap',
    ]);
  });

  it('kriz mesajından önce aydınlatma gönderilmez', async () => {
    const deps = buildDeps('LIVE');
    withNotice(deps);

    await deps.service.handleCrisis('conv-1');

    expect(deps.metaSender.sendText.mock.calls.map((c) => c[2])).toEqual([
      CRISIS_MESSAGE,
    ]);
    expect(deps.prisma.contact.update).not.toHaveBeenCalled();
  });

  describe('Paket C: bağlam, yeniden yazım ve önizleme', () => {
    const RECENT_DATE = new Date('2026-10-20T11:05:00Z');

    function sentMessages(deps: ReturnType<typeof buildDeps>, call = 0) {
      return deps.openai.chat.mock.calls[call][0].messages as {
        role: string;
        content: string;
      }[];
    }

    it('kişi bloğunu ana prompttan sonra ayrı sistem mesajı olarak ekler, telefonu eklemez', async () => {
      const deps = buildDeps('LIVE');
      deps.prisma.conversation.findUnique.mockResolvedValue({
        ...CONVERSATION,
        contact: {
          ...CONVERSATION.contact,
          fullName: 'Ayşe Yılmaz',
          age: 31,
          notes: 'Gizli klinik not',
        },
      });
      deps.prisma.lead.findFirst.mockResolvedValueOnce({
        serviceType: 'BIREYSEL',
        status: 'YENI',
        createdAt: RECENT_DATE,
      });
      deps.prisma.conversation.count.mockResolvedValueOnce(2);
      deps.prisma.conversation.findFirst.mockResolvedValueOnce({
        lastMessageAt: RECENT_DATE,
      });
      deps.openai.chat.mockResolvedValueOnce({
        content: 'Cevap',
        toolCalls: [],
      });

      await deps.service.handleIncoming('conv-1', 'Merhaba');

      const messages = sentMessages(deps);
      expect(messages[0].role).toBe('system');
      expect(messages[1].role).toBe('system');
      expect(messages[1].content).toContain('DANIŞAN BİLGİSİ');
      expect(messages[1].content).toContain('Ayşe Yılmaz');
      expect(messages[1].content).toContain('Bireysel terapi');
      expect(messages[1].content).toContain('2 konuşma');
      expect(messages[1].content).not.toContain('905550001122');
      expect(messages[1].content).not.toContain('Gizli klinik not');
    });

    it('personel notunu yalnız bayrak açıkken ve en fazla 500 karakter gönderir', async () => {
      const deps = buildDeps('LIVE', {
        ASSISTANT_INCLUDE_CONTACT_NOTES: 'true',
      });
      deps.prisma.conversation.findUnique.mockResolvedValue({
        ...CONVERSATION,
        contact: { ...CONVERSATION.contact, notes: 'N'.repeat(800) },
      });
      deps.openai.chat.mockResolvedValueOnce({
        content: 'Cevap',
        toolCalls: [],
      });

      await deps.service.handleIncoming('conv-1', 'Merhaba');

      const block = sentMessages(deps)[1].content;
      expect(block).toContain(`Personel notu: ${'N'.repeat(500)}`);
      expect(block).not.toContain('N'.repeat(501));
    });

    it('kişi bilgisi yoksa kişi bloğu eklenmez', async () => {
      const deps = buildDeps('LIVE');
      deps.openai.chat.mockResolvedValueOnce({
        content: 'Cevap',
        toolCalls: [],
      });

      await deps.service.handleIncoming('conv-1', 'Merhaba');

      const systemMessages = sentMessages(deps).filter(
        (message) => message.role === 'system',
      );
      expect(systemMessages).toHaveLength(1);
    });

    it('önceki turlar varsa arama sorgusu yeniden yazılır, kayıt orijinal metinle yapılır', async () => {
      const deps = buildDeps('LIVE', { ASSISTANT_QUERY_REWRITE: 'true' });
      deps.prisma.message.findMany.mockResolvedValue([
        { senderType: 'CLIENT', content: 'Peki ya çift terapisi?' },
        { senderType: 'BOT', content: 'Bireysel terapi 1000 TL.' },
      ]);
      deps.openai.chat
        .mockResolvedValueOnce({
          content: 'Çift terapisi ücreti',
          toolCalls: [],
        })
        .mockResolvedValueOnce({ content: 'Cevap', toolCalls: [] });

      await deps.service.handleIncoming('conv-1', 'Peki ya çift terapisi?');

      expect(deps.knowledge.search).toHaveBeenCalledWith(
        'Çift terapisi ücreti',
      );
      expect(deps.openai.chat.mock.calls[0][0]).toMatchObject({
        maxTokens: 60,
        temperature: 0,
        timeoutMs: 10000,
      });
      expect(sentMessages(deps, 0)[0].content).toContain('bağımsız');
    });

    it('ilk mesajda yeniden yazım çağrısı yapılmaz', async () => {
      const deps = buildDeps('LIVE', { ASSISTANT_QUERY_REWRITE: 'true' });
      deps.openai.chat.mockResolvedValueOnce({
        content: 'Cevap',
        toolCalls: [],
      });

      await deps.service.handleIncoming('conv-1', 'Merhaba');

      expect(deps.openai.chat).toHaveBeenCalledTimes(1);
      expect(deps.knowledge.search).toHaveBeenCalledWith(
        'Merhaba, randevu almak istiyorum',
      );
    });

    it('yeniden yazım hata verirse birleşik metinle aranır', async () => {
      const deps = buildDeps('LIVE', { ASSISTANT_QUERY_REWRITE: 'true' });
      deps.prisma.message.findMany.mockResolvedValue([
        { senderType: 'CLIENT', content: 'Peki ya çift terapisi?' },
        { senderType: 'BOT', content: 'Cevap.' },
      ]);
      deps.openai.chat
        .mockRejectedValueOnce(new Error('timeout'))
        .mockResolvedValueOnce({ content: 'Cevap', toolCalls: [] });

      await deps.service.handleIncoming('conv-1', 'Peki ya çift terapisi?');

      expect(deps.knowledge.search).toHaveBeenCalledWith(
        expect.stringContaining('Peki ya çift terapisi?'),
      );
    });

    it('ASSISTANT_QUERY_REWRITE=false iken yeniden yazım yapılmaz', async () => {
      const deps = buildDeps('LIVE', { ASSISTANT_QUERY_REWRITE: 'false' });
      deps.prisma.message.findMany.mockResolvedValue([
        { senderType: 'CLIENT', content: 'Peki ya çift terapisi?' },
        { senderType: 'BOT', content: 'Cevap.' },
      ]);
      deps.openai.chat.mockResolvedValueOnce({
        content: 'Cevap',
        toolCalls: [],
      });

      await deps.service.handleIncoming('conv-1', 'Peki ya çift terapisi?');

      expect(deps.openai.chat).toHaveBeenCalledTimes(1);
      expect(deps.knowledge.search).toHaveBeenCalledWith(
        expect.stringContaining('Peki ya çift terapisi?'),
      );
    });

    it('geçmişi karakter bütçesine göre en eskiden kırpar ve mesajı 1500 ile sınırlar', async () => {
      const deps = buildDeps('LIVE', { ASSISTANT_HISTORY_MAX_CHARS: '3000' });
      deps.prisma.message.findMany.mockResolvedValue([
        { senderType: 'CLIENT', content: 'a'.repeat(2000) },
        { senderType: 'BOT', content: 'b'.repeat(2000) },
        { senderType: 'CLIENT', content: 'c'.repeat(2000) },
      ]);
      deps.openai.chat.mockResolvedValueOnce({
        content: 'Cevap',
        toolCalls: [],
      });

      await deps.service.handleIncoming('conv-1', 'x');

      const history = sentMessages(deps).slice(1);
      expect(history).toHaveLength(2);
      expect(history[0].content).toBe('b'.repeat(1500));
      expect(history[1].content.startsWith('a'.repeat(1500))).toBe(true);
    });

    it('chat çağrısı max_tokens ve temperature ayarlarını taşır', async () => {
      const deps = buildDeps('LIVE', {
        ASSISTANT_MAX_TOKENS: '250',
        ASSISTANT_TEMPERATURE: '0.2',
      });
      deps.openai.chat.mockResolvedValueOnce({
        content: 'Cevap',
        toolCalls: [],
      });

      await deps.service.handleIncoming('conv-1', 'Merhaba');

      expect(deps.openai.chat).toHaveBeenCalledWith(
        expect.objectContaining({ maxTokens: 250, temperature: 0.2 }),
      );
    });

    it('geçersiz ayar değerlerinde varsayılanlar kullanılır', async () => {
      const deps = buildDeps('LIVE', {
        ASSISTANT_MAX_TOKENS: 'abc',
        ASSISTANT_TEMPERATURE: '9',
      });
      deps.openai.chat.mockResolvedValueOnce({
        content: 'Cevap',
        toolCalls: [],
      });

      await deps.service.handleIncoming('conv-1', 'Merhaba');

      expect(deps.openai.chat).toHaveBeenCalledWith(
        expect.objectContaining({ maxTokens: 600, temperature: 0.4 }),
      );
    });

    it('bot cevabı kaydına hangi bilgiyle üretildiği (retrieval) yazılır', async () => {
      const deps = buildDeps('LIVE');
      deps.openai.chat.mockResolvedValueOnce({
        content: 'Cevap',
        toolCalls: [],
      });

      await deps.service.handleIncoming('conv-1', 'Merhaba');

      expect(deps.prisma.message.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          senderType: 'BOT',
          retrieval: {
            query: 'Merhaba, randevu almak istiyorum',
            topScore: 0.9,
            threshold: 0.4,
            items: [{ id: 'kb-1', title: 'Soru', source: 'SSS', score: 0.9 }],
          },
        }),
      });
    });

    it('previewReply kayıt, gönderim ve araç çalıştırma olmadan cevap ve araçları döner', async () => {
      const deps = buildDeps('OFF');
      deps.openai.chat
        .mockResolvedValueOnce({
          content: null,
          toolCalls: [
            {
              id: 'c1',
              name: 'lead_tool',
              arguments: JSON.stringify({
                hizmet: 'bireysel',
                ad_soyad: 'Test',
                arama_saati: '14:00',
                ozet: 'Özet',
              }),
            },
          ],
        })
        .mockResolvedValueOnce({ content: 'Önizleme cevabı', toolCalls: [] });

      const result = await deps.service.previewReply('Randevu almak istiyorum');

      expect(result.reply).toBe('Önizleme cevabı');
      expect(result.tools).toEqual([
        {
          name: 'lead_tool',
          args: expect.objectContaining({ hizmet: 'bireysel' }),
        },
      ]);
      expect(result.retrieval).toEqual({
        query: 'Randevu almak istiyorum',
        topScore: 0.9,
        threshold: 0.4,
        items: [{ id: 'kb-1', title: 'Soru', source: 'SSS', score: 0.9 }],
      });
      expect(deps.leads.createFromTool).not.toHaveBeenCalled();
      expect(deps.prisma.message.create).not.toHaveBeenCalled();
      expect(deps.prisma.conversation.update).not.toHaveBeenCalled();
      expect(deps.metaSender.sendText).not.toHaveBeenCalled();
      expect(deps.knowledge.recordUnanswered).not.toHaveBeenCalled();
      expect(deps.handoffService.handoff).not.toHaveBeenCalled();
    });

    it('previewReply OpenAI yoksa OpenAiUnavailableError fırlatır', async () => {
      const deps = buildDeps('LIVE');
      deps.openai.chat.mockRejectedValueOnce(new OpenAiUnavailableError());

      await expect(deps.service.previewReply('Merhaba')).rejects.toBeInstanceOf(
        OpenAiUnavailableError,
      );
    });

    it('previewReply promptOverride verilirse aktif prompt yerine onu kullanır', async () => {
      const deps = buildDeps('OFF');
      deps.openai.chat.mockResolvedValueOnce({
        content: 'Cevap',
        toolCalls: [],
      });

      await deps.service.previewReply('Merhaba', {
        promptOverride: 'GECICI PROMPT',
      });

      expect(deps.promptVersions.getActivePrompt).not.toHaveBeenCalled();
      expect(deps.promptBuilder.buildSystemPrompt).toHaveBeenCalledWith(
        'TABLO',
        'GECICI PROMPT',
      );
    });

    it('previewReply override yokken aktif prompt içeriğini kullanır', async () => {
      const deps = buildDeps('OFF');
      deps.openai.chat.mockResolvedValueOnce({
        content: 'Cevap',
        toolCalls: [],
      });

      await deps.service.previewReply('Merhaba');

      expect(deps.promptVersions.getActivePrompt).toHaveBeenCalled();
      expect(deps.promptBuilder.buildSystemPrompt).toHaveBeenCalledWith(
        'TABLO',
        'AKTIF PROMPT',
      );
    });
  });

  describe('kanala özel ek', () => {
    const ADDENDA = {
      whatsappAddendum: 'WA EKI',
      instagramAddendum: 'IG EKI',
    };

    function systemMessage(deps: ReturnType<typeof buildDeps>, call = 0) {
      const messages = deps.openai.chat.mock.calls[call][0].messages as {
        role: string;
        content: string;
      }[];
      return messages[0].content;
    }

    function activeWith(addenda: Record<string, string | null>) {
      return {
        content: 'AKTIF PROMPT',
        whatsappAddendum: null,
        instagramAddendum: null,
        ...addenda,
      };
    }

    it('WhatsApp konuşmasında yalnız WhatsApp eki modele gider', async () => {
      const deps = buildDeps('LIVE');
      deps.promptVersions.getActivePrompt.mockResolvedValueOnce(
        activeWith(ADDENDA),
      );
      deps.openai.chat.mockResolvedValueOnce({
        content: 'Cevap',
        toolCalls: [],
      });

      await deps.service.handleIncoming('conv-1', 'Merhaba');

      const system = systemMessage(deps);
      expect(system).toContain('WA EKI');
      expect(system).not.toContain('IG EKI');
    });

    it('Instagram konuşmasında yalnız Instagram eki modele gider', async () => {
      const deps = buildDeps('LIVE');
      deps.prisma.conversation.findUnique.mockResolvedValue({
        ...CONVERSATION,
        channel: 'INSTAGRAM',
      });
      deps.promptVersions.getActivePrompt.mockResolvedValueOnce(
        activeWith(ADDENDA),
      );
      deps.openai.chat.mockResolvedValueOnce({
        content: 'Cevap',
        toolCalls: [],
      });

      await deps.service.handleIncoming('conv-1', 'Merhaba');

      const system = systemMessage(deps);
      expect(system).toContain('IG EKI');
      expect(system).not.toContain('WA EKI');
    });

    it('sistem mesajı sırası: ana metin, kanal eki, bilgi bankası', async () => {
      const deps = buildDeps('LIVE');
      deps.promptVersions.getActivePrompt.mockResolvedValueOnce(
        activeWith(ADDENDA),
      );
      deps.openai.chat.mockResolvedValueOnce({
        content: 'Cevap',
        toolCalls: [],
      });

      await deps.service.handleIncoming('conv-1', 'Merhaba');

      const system = systemMessage(deps);
      const main = system.indexOf('SYSTEM');
      const addendum = system.indexOf('WA EKI');
      const knowledge = system.indexOf('BILGI');
      expect(main).toBeGreaterThanOrEqual(0);
      expect(addendum).toBeGreaterThan(main);
      expect(knowledge).toBeGreaterThan(addendum);
    });

    it('ek boşsa kanal başlığı ve ek metni eklenmez', async () => {
      const deps = buildDeps('LIVE');
      deps.promptVersions.getActivePrompt.mockResolvedValueOnce(
        activeWith({ whatsappAddendum: null, instagramAddendum: null }),
      );
      deps.openai.chat.mockResolvedValueOnce({
        content: 'Cevap',
        toolCalls: [],
      });

      await deps.service.handleIncoming('conv-1', 'Merhaba');

      expect(systemMessage(deps)).toBe('SYSTEM\n\nBILGI');
    });

    it('previewReply varsayılan olarak WhatsApp eki kullanır', async () => {
      const deps = buildDeps('OFF');
      deps.openai.chat.mockResolvedValueOnce({
        content: 'Cevap',
        toolCalls: [],
      });

      await deps.service.previewReply('Merhaba', {
        promptOverride: 'GECICI PROMPT',
        addendaOverride: ADDENDA,
      });

      const system = systemMessage(deps);
      expect(system).toContain('WA EKI');
      expect(system).not.toContain('IG EKI');
    });

    it('previewReply channel INSTAGRAM ise Instagram eki kullanır', async () => {
      const deps = buildDeps('OFF');
      deps.openai.chat.mockResolvedValueOnce({
        content: 'Cevap',
        toolCalls: [],
      });

      await deps.service.previewReply('Merhaba', {
        promptOverride: 'GECICI PROMPT',
        addendaOverride: ADDENDA,
        channel: 'INSTAGRAM' as const,
      });

      const system = systemMessage(deps);
      expect(system).toContain('IG EKI');
      expect(system).not.toContain('WA EKI');
    });

    it('previewReply promptOverride varken ek verilmezse ek kullanmaz', async () => {
      const deps = buildDeps('OFF');
      deps.promptVersions.getActivePrompt.mockResolvedValueOnce(
        activeWith(ADDENDA),
      );
      deps.openai.chat.mockResolvedValueOnce({
        content: 'Cevap',
        toolCalls: [],
      });

      await deps.service.previewReply('Merhaba', {
        promptOverride: 'GECICI PROMPT',
      });

      expect(systemMessage(deps)).not.toContain('WA EKI');
    });
  });
});

describe('gölge taslak sınırı', () => {
  const answer = { content: 'Taslak', toolCalls: [] };

  it('hakkı ilk OpenAI isteğinden ve aramadan önce iki sayaçta ayırır', async () => {
    const deps = buildDeps('SHADOW', { ASSISTANT_QUERY_REWRITE: 'true' });
    deps.prisma.message.findMany.mockResolvedValue([
      { senderType: 'CLIENT', content: 'Ücret nedir' },
      { senderType: 'BOT', content: 'Bilgi' },
      { senderType: 'CLIENT', content: 'Peki süre' },
    ]);
    deps.openai.chat.mockResolvedValue(answer);

    await deps.service.handleIncoming('conv-1', 'Peki süre');

    expect(deps.prisma.conversation.updateMany).toHaveBeenCalledWith({
      where: { id: 'conv-1', shadowDraftCount: { lt: 10 } },
      data: { shadowDraftCount: { increment: 1 } },
    });
    expect(deps.prisma.systemSetting.updateMany).toHaveBeenCalledWith({
      where: { id: 'settings-1', shadowDraftCount: { lt: 300 } },
      data: { shadowDraftCount: { increment: 1 } },
    });
    const reserved =
      deps.prisma.systemSetting.updateMany.mock.invocationCallOrder[0];
    expect(reserved).toBeLessThan(deps.openai.chat.mock.invocationCallOrder[0]);
    expect(reserved).toBeLessThan(
      deps.knowledge.search.mock.invocationCallOrder[0],
    );
  });

  it.each([
    ['konuşma', 'conversation'],
    ['toplam', 'systemSetting'],
  ] as const)(
    '%s sınırı dolunca sessizce döner ve tek satır loglar',
    async (label, model) => {
      const deps = buildDeps('SHADOW');
      deps.prisma[model].updateMany.mockResolvedValue({ count: 0 });
      const log = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

      await deps.service.handleIncoming('conv-1', 'Merhaba');

      expect(deps.openai.chat).not.toHaveBeenCalled();
      expect(deps.knowledge.search).not.toHaveBeenCalled();
      expect(deps.knowledge.recordUnanswered).not.toHaveBeenCalled();
      expect(deps.prisma.message.create).not.toHaveBeenCalled();
      expect(deps.handoffService.handoff).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledTimes(1);
      expect(log.mock.calls[0][0]).toContain(`(${label})`);
      log.mockRestore();
    },
  );

  it('LIVE modda standby turu sayılır', async () => {
    const deps = buildDeps('LIVE', { ASSISTANT_SHADOW_DRAFT_LIMIT: '0' });
    deps.prisma.systemSetting.updateMany.mockResolvedValue({ count: 0 });

    await deps.service.handleIncoming('conv-1', 'Merhaba', { draftOnly: true });

    expect(deps.prisma.systemSetting.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'settings-1', shadowDraftCount: { lt: 0 } },
      }),
    );
    expect(deps.openai.chat).not.toHaveBeenCalled();
  });

  it('LIVE turunda hak ayrılmaz', async () => {
    const deps = buildDeps('LIVE');
    deps.openai.chat.mockResolvedValueOnce(answer);

    await deps.service.handleIncoming('conv-1', 'Merhaba');

    expect(deps.prisma.$transaction).not.toHaveBeenCalled();
    expect(deps.metaSender.sendText).toHaveBeenCalled();
  });

  it('sabit medya ve kriz taslakları sayılmaz, sınır doluyken de yazılır', async () => {
    const deps = buildDeps('SHADOW');
    deps.prisma.conversation.updateMany.mockResolvedValue({ count: 0 });

    await deps.service.handleIncoming('conv-1', MEDIA, { kind: 'unsupported' });
    await deps.service.handleCrisis('conv-1');

    expect(deps.prisma.$transaction).not.toHaveBeenCalled();
    expect(deps.prisma.message.create).toHaveBeenCalledTimes(2);
    expect(deps.crisisAlert.alert).toHaveBeenCalledWith('conv-1', 'detected');
  });
});

describe('taslak turunda hata', () => {
  it.each([
    ['SHADOW', undefined],
    ['LIVE', { draftOnly: true }],
  ] as const)(
    '%s modunda hata devre yol açmaz, hak geri verilmez',
    async (mode, opts) => {
      const deps = buildDeps(mode);
      deps.openai.chat.mockRejectedValueOnce(new OpenAiUnavailableError());

      await deps.service.handleIncoming('conv-1', 'Merhaba', opts);

      expect(deps.prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(deps.handoffService.handoff).not.toHaveBeenCalled();
      expect(deps.prisma.conversation.update).not.toHaveBeenCalled();
      expect(deps.metaSender.sendText).not.toHaveBeenCalled();
    },
  );

  it('boş cevapta da devretmez', async () => {
    const deps = buildDeps('SHADOW');
    deps.openai.chat.mockResolvedValueOnce({ content: '', toolCalls: [] });

    await deps.service.handleIncoming('conv-1', 'Merhaba');

    expect(deps.handoffService.handoff).not.toHaveBeenCalled();
    expect(deps.prisma.message.create).not.toHaveBeenCalled();
  });
});

describe('taslak turunda geçmiş', () => {
  const at = (second: number) =>
    new Date(Date.UTC(2026, 11, 24, 10, 0, second));
  // Sorgu en yeniden eskiye döner.
  const rows = [
    { senderType: 'AGENT', content: 'Blade cevabı 2', createdAt: at(6) },
    { senderType: 'BOT', content: 'Sistem cevabı', createdAt: at(5) },
    { senderType: 'CLIENT', content: 'İkinci soru', createdAt: at(4) },
    {
      senderType: 'AGENT',
      content: '[desteklenmeyen mesaj tipi]',
      createdAt: at(3),
    },
    { senderType: 'AGENT', content: 'Blade cevabı 1', createdAt: at(2) },
    { senderType: 'CLIENT', content: 'İlk soru', createdAt: at(1) },
  ];

  async function history(mode: Mode) {
    const deps = buildDeps(mode);
    deps.prisma.message.findMany.mockResolvedValue(rows);
    deps.openai.chat.mockResolvedValueOnce({ content: 'ok', toolCalls: [] });
    await deps.service.handleIncoming('conv-1', 'İkinci soru');
    const messages = deps.openai.chat.mock.calls[0][0].messages as {
      role: string;
      content: string;
    }[];
    return { deps, turns: messages.slice(1).map((m) => m.content) };
  }

  it('son danışan metninden sonraki cevaplar ve metin olmayan kopyalar gizlenir', async () => {
    const { turns } = await history('SHADOW');

    expect(turns).toEqual([
      'İlk soru',
      'Blade cevabı 1',
      'İkinci soru\n\n[KANAL] [ŞU AN]',
    ]);
  });

  it('LIVE turunda geçmiş olduğu gibi kalır', async () => {
    const { turns } = await history('LIVE');

    expect(turns).toHaveLength(6);
    expect(turns).toContain('[desteklenmeyen mesaj tipi]');
    expect(turns).toContain('Blade cevabı 2');
  });

  it('arama sorgusu danışan metninden sonraki cevaplarla kesilmez', async () => {
    const deps = buildDeps('SHADOW');
    deps.prisma.message.findFirst
      .mockResolvedValueOnce({ createdAt: at(4) })
      .mockResolvedValueOnce({ createdAt: at(2) });
    deps.openai.chat.mockResolvedValueOnce({ content: 'ok', toolCalls: [] });

    await deps.service.handleIncoming('conv-1', 'İkinci soru');

    expect(deps.prisma.message.findFirst).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: expect.objectContaining({ createdAt: { lt: at(4) } }),
      }),
    );
    expect(deps.prisma.message.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ createdAt: { gt: at(2) } }),
      }),
    );
  });
});

describe('gölge turunda araç cevabı', () => {
  async function toolResult(name: string, args: Record<string, unknown>) {
    const deps = buildDeps('SHADOW');
    deps.prisma.conversation.findUnique.mockResolvedValue({
      ...CONVERSATION,
      channel: 'INSTAGRAM',
      contact: { ...PHONE_CONTACT, phone: null, instagramId: 'ig-1' },
    });
    deps.openai.chat
      .mockResolvedValueOnce({
        content: null,
        toolCalls: [{ id: 'c1', name, arguments: JSON.stringify(args) }],
      })
      .mockResolvedValueOnce({ content: 'Taslak', toolCalls: [] });
    await deps.service.handleIncoming('conv-1', 'Merhaba');
    expect(deps.leads.createFromTool).not.toHaveBeenCalled();
    expect(deps.handoffService.handoff).not.toHaveBeenCalled();
    const messages = deps.openai.chat.mock.calls[1][0].messages as {
      role: string;
      content: string;
    }[];
    return messages.find((m) => m.role === 'tool')?.content;
  }

  const lead = {
    hizmet: 'bireysel',
    ad_soyad: 'Ayşe',
    arama_saati: '14:00',
    ozet: 'Özet',
  };

  it('Instagram’da telefon yoksa canlıdaki gibi telefon ister', async () => {
    expect(await toolResult('lead_tool', lead)).toContain(
      'Telefon numarası alınmadan',
    );
  });

  it('telefon verildiyse başarı metnini döner', async () => {
    expect(
      await toolResult('lead_tool', { ...lead, telefon: '905551112233' }),
    ).toContain('Arama talebi kaydedildi');
  });

  it('geçersiz devir sebebinde canlıdaki metni döner', async () => {
    expect(await toolResult('personel_aktar_tool', { sebep: 'x' })).toBe(
      'Geçersiz devir sebebi.',
    );
  });
});
