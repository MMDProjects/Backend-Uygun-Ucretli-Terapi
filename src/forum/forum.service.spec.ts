import { NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ForumService } from './forum.service';

type FindArgs = {
  where: Record<string, unknown>;
  select: Record<string, unknown>;
};

describe('ForumService', () => {
  const prisma = {
    forumQuestion: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
    },
    expertProfile: { findMany: jest.fn() },
    $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  const service = new ForumService(prisma as unknown as PrismaService);

  const argsOf = (mock: jest.Mock): FindArgs =>
    (mock.mock.calls as [FindArgs][])[0][0];

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.forumQuestion.findMany.mockResolvedValue([]);
    prisma.forumQuestion.count.mockResolvedValue(0);
  });

  it('herkese açık listede soruyu soranın kimliğini seçmez', async () => {
    await service.findAllPublic();
    const { select } = argsOf(prisma.forumQuestion.findMany);
    expect(select).toMatchObject({ id: true, topic: true });
    expect(select).not.toHaveProperty('userId');
    expect(select).not.toHaveProperty('user');
  });

  it('herkese açık detayda soruyu soranın kimliğini seçmez', async () => {
    prisma.forumQuestion.findFirst.mockResolvedValue({ id: 'q1' });
    await service.findOnePublic('q1');
    const { select } = argsOf(prisma.forumQuestion.findFirst);
    expect(select).not.toHaveProperty('userId');
    expect(select).not.toHaveProperty('user');
  });

  it('konu verilince liste ve toplam aynı konuya göre süzülür', async () => {
    await service.findAllPublic(1, 10, 'KAYGI');
    expect(argsOf(prisma.forumQuestion.findMany).where.topic).toBe('KAYGI');
    expect(argsOf(prisma.forumQuestion.count).where.topic).toBe('KAYGI');
  });

  it('konu verilmeyince konusu boş sorular da listelenir', async () => {
    await service.findAllPublic();
    expect(argsOf(prisma.forumQuestion.findMany).where).not.toHaveProperty(
      'topic',
    );
  });

  it('yanıt veren uzmanları cevap sayısına göre sıralar', async () => {
    prisma.expertProfile.findMany.mockResolvedValue([
      { id: 'a', _count: { forumAnswers: 1 } },
      { id: 'b', _count: { forumAnswers: 4 } },
    ]);
    await expect(service.findAnsweringExperts()).resolves.toEqual([
      { id: 'b', answerCount: 4 },
      { id: 'a', answerCount: 1 },
    ]);
  });

  it('olmayan sorunun konusu değiştirilemez', async () => {
    prisma.forumQuestion.findUnique.mockResolvedValue(null);
    await expect(service.updateTopic('yok', 'AILE')).rejects.toThrow(
      NotFoundException,
    );
    expect(prisma.forumQuestion.update).not.toHaveBeenCalled();
  });
});
