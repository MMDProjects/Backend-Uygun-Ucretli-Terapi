import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';

// Gölge ve standby taslak turlarının OpenAI harcaması sayaçla sınırlanır.
const DEFAULT_TOTAL_LIMIT = 300;
const DEFAULT_CONVERSATION_LIMIT = 10;

export interface ShadowLimits {
  total: number;
  perConversation: number;
}

export type ShadowLimitScope = 'total' | 'conversation';

// Boş ya da geçersiz değer varsayılana düşer; 0 hiç taslak üretilmez demektir.
function readLimit(
  config: ConfigService,
  key: string,
  fallback: number,
): number {
  const raw = config.get<string>(key)?.trim();
  const value = raw ? Number(raw) : NaN;
  return Number.isInteger(value) && value >= 0 ? value : fallback;
}

export function readShadowLimits(config: ConfigService): ShadowLimits {
  return {
    total: readLimit(
      config,
      'ASSISTANT_SHADOW_DRAFT_LIMIT',
      DEFAULT_TOTAL_LIMIT,
    ),
    perConversation: readLimit(
      config,
      'ASSISTANT_SHADOW_CONVERSATION_LIMIT',
      DEFAULT_CONVERSATION_LIMIT,
    ),
  };
}

class ShadowLimitReached extends Error {
  constructor(readonly scope: ShadowLimitScope) {
    super(`Gölge taslak sınırı doldu: ${scope}`);
  }
}

// Bir taslak hakkı ayırır: iki sayaç birlikte artar ya da hiçbiri artmaz.
// Koşullu UPDATE satırı kilitler, eşzamanlı turlar sınırı aşamaz.
// Döner: hak ayrıldıysa null, ayrılamadıysa dolan sınır.
export async function reserveShadowDraft(
  prisma: PrismaService,
  conversationId: string,
  limits: ShadowLimits,
): Promise<ShadowLimitScope | null> {
  const setting = await prisma.systemSetting.findFirst({
    select: { id: true },
  });
  // Ayar kaydı yoksa sayaç tutulamaz; harcama yapılmaz.
  if (!setting) {
    return 'total';
  }
  try {
    await prisma.$transaction(async (tx) => {
      const conversation = await tx.conversation.updateMany({
        where: {
          id: conversationId,
          shadowDraftCount: { lt: limits.perConversation },
        },
        data: { shadowDraftCount: { increment: 1 } },
      });
      if (conversation.count === 0) {
        throw new ShadowLimitReached('conversation');
      }
      const total = await tx.systemSetting.updateMany({
        where: { id: setting.id, shadowDraftCount: { lt: limits.total } },
        data: { shadowDraftCount: { increment: 1 } },
      });
      if (total.count === 0) {
        throw new ShadowLimitReached('total');
      }
    });
  } catch (err) {
    if (err instanceof ShadowLimitReached) {
      return err.scope;
    }
    throw err;
  }
  return null;
}
