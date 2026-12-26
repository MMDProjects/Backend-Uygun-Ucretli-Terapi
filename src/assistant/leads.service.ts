import { Injectable, Logger } from '@nestjs/common';
import {
  Channel,
  Contact,
  LeadStatus,
  Prisma,
  ServiceType,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { MailService } from '../mail/mail.service';
import { InboxEventsService } from '../inbox-events/inbox-events.service';

export interface LeadToolArgs {
  hizmet: string;
  ad_soyad: string;
  yas?: number;
  telefon?: string;
  arama_saati: string;
  ozet: string;
}

export interface LeadToolResult {
  ok: boolean;
  message: string;
}

const SERVICE_MAP: Record<string, ServiceType> = {
  bireysel: ServiceType.BIREYSEL,
  cift: ServiceType.CIFT,
  aile: ServiceType.AILE,
  cocuk_ergen: ServiceType.COCUK_ERGEN,
  emdr: ServiceType.EMDR,
  ucretsiz_on_gorusme: ServiceType.ON_GORUSME,
};

const DUPLICATE_WINDOW_MS = 10 * 60 * 1000;
// Bu süre içinde aynı kişi ve hizmet için yeni bilgi gelirse açık kayıt güncellenir.
const UPDATE_WINDOW_MS = 24 * 60 * 60 * 1000;

const normalizeName = (value: string): string =>
  value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr-TR');

// Kayıt öncesi girdi kontrolü; hata yoksa null. Gölge turu da aynı metni kullanır.
export function leadInputError(
  channel: Channel,
  contactPhone: string | null,
  args: LeadToolArgs,
): string | null {
  if (
    channel === Channel.INSTAGRAM &&
    !(contactPhone ?? (args.telefon?.trim() || null))
  ) {
    return 'Telefon numarası alınmadan arama talebi kaydedilemez. Danışandan telefon numarasını isteyin.';
  }
  if (!SERVICE_MAP[args.hizmet]) {
    return `Geçersiz hizmet türü: ${args.hizmet}. Hizmet türünü danışanla netleştirin.`;
  }
  return null;
}

export function leadSavedMessage(preferredCallTime: string): string {
  return `Arama talebi kaydedildi. Ekibimiz danışanı "${preferredCallTime}" tercihine göre arayacak.`;
}

@Injectable()
export class LeadsService {
  private readonly logger = new Logger(LeadsService.name);

  constructor(
    private prisma: PrismaService,
    private notifications: NotificationsService,
    private mail: MailService,
    private inboxEvents: InboxEventsService,
  ) {}

  async createFromTool(
    conversation: { id: string; channel: Channel },
    contact: Pick<Contact, 'id' | 'phone'> &
      Partial<Pick<Contact, 'fullName' | 'age'>>,
    args: LeadToolArgs,
  ): Promise<LeadToolResult> {
    const telefon = args.telefon?.trim() || null;
    const phone = contact.phone ?? telefon;

    const inputError = leadInputError(
      conversation.channel,
      contact.phone,
      args,
    );
    if (inputError) {
      return { ok: false, message: inputError };
    }
    const serviceType = SERVICE_MAP[args.hizmet];

    const recent = await this.prisma.lead.findFirst({
      where: {
        conversationId: conversation.id,
        createdAt: { gte: new Date(Date.now() - UPDATE_WINDOW_MS) },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        createdAt: true,
        status: true,
        serviceType: true,
        fullName: true,
        preferredCallTime: true,
        phone: true,
      },
    });
    const sameRequest =
      !!recent &&
      recent.status === LeadStatus.YENI &&
      recent.serviceType === serviceType &&
      normalizeName(recent.fullName) === normalizeName(args.ad_soyad ?? '');
    if (
      recent &&
      sameRequest &&
      (recent.preferredCallTime !== args.arama_saati || recent.phone !== phone)
    ) {
      return this.updateOpenLead(recent.id, serviceType, phone, args);
    }
    if (
      recent &&
      (sameRequest ||
        recent.createdAt.getTime() >= Date.now() - DUPLICATE_WINDOW_MS)
    ) {
      return {
        ok: false,
        message:
          'Bu konuşma için zaten bir arama talebi kaydedildi. Yeni bir talep açmayın.',
      };
    }

    const age =
      typeof args.yas === 'number' && Number.isInteger(args.yas)
        ? args.yas
        : null;

    await this.prisma.lead.create({
      data: {
        contactId: contact.id,
        conversationId: conversation.id,
        channel: conversation.channel,
        serviceType,
        fullName: args.ad_soyad,
        age,
        phone,
        preferredCallTime: args.arama_saati,
        summary: args.ozet,
      },
    });

    // Kişi kartında boş olan alanlar doldurulur; personelin girdiği değer korunur.
    const contactData: Prisma.ContactUpdateInput = {};
    if (
      conversation.channel === Channel.INSTAGRAM &&
      !contact.phone &&
      telefon
    ) {
      contactData.phone = telefon;
    }
    const fullName = args.ad_soyad?.trim();
    if (!contact.fullName && fullName) {
      contactData.fullName = fullName;
    }
    if ((contact.age === null || contact.age === undefined) && age !== null) {
      contactData.age = age;
    }
    if (Object.keys(contactData).length > 0) {
      try {
        await this.prisma.contact.update({
          where: { id: contact.id },
          data: contactData,
        });
      } catch (err) {
        this.logger.error(`Kişi kartı güncellenemedi (${contact.id})`, err);
      }
    }

    this.inboxEvents.emit('counts.changed', {});

    this.notifications
      .notifyAdmins(
        'INFO',
        `Yeni arama talebi: ${args.ad_soyad}, ${args.arama_saati}, ${serviceType}`,
      )
      .catch(() => {});
    this.mail
      .sendNewLeadAdmin({
        fullName: args.ad_soyad,
        preferredCallTime: args.arama_saati,
        serviceType,
        channel: conversation.channel,
      })
      .catch(() => {});

    return {
      ok: true,
      message: leadSavedMessage(args.arama_saati),
    };
  }

  private async updateOpenLead(
    leadId: string,
    serviceType: ServiceType,
    phone: string | null,
    args: LeadToolArgs,
  ): Promise<LeadToolResult> {
    await this.prisma.lead.update({
      where: { id: leadId },
      data: {
        preferredCallTime: args.arama_saati,
        phone,
        summary: args.ozet,
      },
    });
    this.inboxEvents.emit('counts.changed', {});
    this.notifications
      .notifyAdmins(
        'INFO',
        `Arama talebi güncellendi: ${args.ad_soyad}, ${args.arama_saati}, ${serviceType}`,
      )
      .catch(() => {});
    return { ok: true, message: leadSavedMessage(args.arama_saati) };
  }
}
