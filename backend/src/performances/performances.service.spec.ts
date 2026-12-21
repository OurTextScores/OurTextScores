import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException
} from '@nestjs/common';
import { PerformancesService } from './performances.service';

/** A Mongoose query stand-in: every chain method returns itself, exec resolves the value. */
const query = (value: unknown) => {
  const q: Record<string, unknown> = {};
  for (const method of ['lean', 'select', 'sort', 'limit']) q[method] = () => q;
  q.exec = () => Promise.resolve(value);
  return q;
};

const model = () => ({
  findOne: jest.fn(),
  find: jest.fn(),
  create: jest.fn(),
  countDocuments: jest.fn(),
  findOneAndUpdate: jest.fn(),
  updateOne: jest.fn(),
  deleteOne: jest.fn(),
  deleteMany: jest.fn()
});

const user = { userId: 'u1', roles: [] as string[] };
const other = { userId: 'u2', roles: [] as string[] };
const admin = { userId: 'a1', roles: ['admin'] };
const source = { workId: 'w1', sourceId: 's1', visibility: 'public', latestRevisionId: 'r2' };
const performance = {
  performanceId: 'p1',
  workId: 'w1',
  provider: 'youtube',
  videoId: 'dQw4w9WgXcQ',
  title: 'Ballade',
  availability: 'ok',
  addedBy: 'u1'
};
const anchors = (count: number) => [
  ...Array.from({ length: count }, (_, m) => ({ m, f: 0, t: 5 + m * 2 })),
  { m: count - 1, f: 0.9, t: 5 + count * 2 - 0.2 }
];

describe('PerformancesService', () => {
  let performances: ReturnType<typeof model>;
  let syncs: ReturnType<typeof model>;
  let versions: ReturnType<typeof model>;
  let works: ReturnType<typeof model>;
  let sources: ReturnType<typeof model>;
  let revisions: ReturnType<typeof model>;
  let oembed: { lookup: jest.Mock };
  let svc: PerformancesService;

  beforeEach(() => {
    [performances, syncs, versions, works, sources, revisions] = Array.from({ length: 6 }, model);
    oembed = { lookup: jest.fn() };
    svc = new PerformancesService(
      performances as any,
      syncs as any,
      versions as any,
      works as any,
      sources as any,
      revisions as any,
      oembed as any
    );
    sources.findOne.mockReturnValue(query(source));
    performances.findOne.mockReturnValue(query(performance));
    revisions.findOne.mockReturnValue(query({ revisionId: 'r2' }));
    versions.updateOne.mockReturnValue(query({}));
  });

  describe('add', () => {
    beforeEach(() => {
      works.findOne.mockReturnValue(query({ workId: 'w1' }));
      performances.findOne.mockReturnValue(query(null));
      performances.countDocuments.mockReturnValue(query(0));
      oembed.lookup.mockResolvedValue({
        status: 'ok',
        title: 'Ballade No. 1',
        channelTitle: 'Chan'
      });
      performances.create.mockImplementation(async (doc) => ({ toObject: () => doc }));
    });

    it('stores a YouTube video with oEmbed details', async () => {
      const added = await svc.add(
        'w1',
        {
          url: 'https://youtu.be/dQw4w9WgXcQ?t=42',
          performer: ' Martha Argerich ',
          recordedYear: '1965'
        },
        user
      );
      expect(performances.create).toHaveBeenCalledWith(
        expect.objectContaining({
          workId: 'w1',
          videoId: 'dQw4w9WgXcQ',
          title: 'Ballade No. 1',
          channelTitle: 'Chan',
          performer: 'Martha Argerich',
          recordedYear: 1965,
          startSec: 42,
          addedBy: 'u1'
        })
      );
      expect(added).toMatchObject({ videoId: 'dQw4w9WgXcQ', canEdit: true });
      expect(added).not.toHaveProperty('addedBy');
    });

    it('rejects links that are not YouTube videos, unknown works and bad years', async () => {
      await expect(svc.add('w1', { url: 'https://vimeo.com/1' }, user)).rejects.toBeInstanceOf(
        BadRequestException
      );
      await expect(svc.add('w1', {}, user)).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        svc.add('w1', { url: 'dQw4w9WgXcQ', recordedYear: 1066 }, user)
      ).rejects.toBeInstanceOf(BadRequestException);
      works.findOne.mockReturnValue(query(null));
      await expect(svc.add('w1', { url: 'dQw4w9WgXcQ' }, user)).rejects.toBeInstanceOf(
        NotFoundException
      );
    });

    it('names the existing performance for a duplicate', async () => {
      performances.findOne.mockReturnValue(query(performance));
      await expect(svc.add('w1', { url: 'dQw4w9WgXcQ' }, user)).rejects.toMatchObject({
        response: { performanceId: 'p1' }
      });
    });

    it('rejects videos that cannot be embedded or are gone', async () => {
      oembed.lookup.mockResolvedValue({ status: 'not_embeddable' });
      await expect(svc.add('w1', { url: 'dQw4w9WgXcQ' }, user)).rejects.toThrow(/embedded/);
      oembed.lookup.mockResolvedValue({ status: 'removed' });
      await expect(svc.add('w1', { url: 'dQw4w9WgXcQ' }, user)).rejects.toThrow(/removed/);
      expect(performances.create).not.toHaveBeenCalled();
    });

    it('refuses suspended accounts', async () => {
      await expect(
        svc.add('w1', { url: 'dQw4w9WgXcQ' }, { ...user, status: 'suspended' })
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('update and remove', () => {
    it('lets the adder edit metadata but not hide', async () => {
      performances.findOneAndUpdate.mockReturnValue(query({ ...performance, performer: 'X' }));
      await svc.update('w1', 'p1', { performer: 'X', recordedYear: null }, user);
      expect(performances.findOneAndUpdate).toHaveBeenCalledWith(
        { workId: 'w1', performanceId: 'p1' },
        { $set: { performer: 'X' }, $unset: { recordedYear: 1 } },
        { new: true }
      );
      await expect(svc.update('w1', 'p1', { hidden: true }, user)).rejects.toBeInstanceOf(
        ForbiddenException
      );
    });

    it('refuses others, allows admins, and removes syncs with the performance', async () => {
      await expect(svc.update('w1', 'p1', { performer: 'X' }, other)).rejects.toBeInstanceOf(
        ForbiddenException
      );
      await expect(svc.remove('w1', 'p1', other)).rejects.toBeInstanceOf(ForbiddenException);
      for (const m of [performances.deleteOne, syncs.deleteMany, versions.deleteMany])
        m.mockReturnValue(query({}));
      await svc.remove('w1', 'p1', admin);
      expect(syncs.deleteMany).toHaveBeenCalledWith({ performanceId: 'p1' });
      expect(versions.deleteMany).toHaveBeenCalledWith({ performanceId: 'p1' });
    });
  });

  describe('list and read', () => {
    it('summarizes each performance sync for a source, marking stale revisions', async () => {
      performances.find.mockReturnValue(
        query([performance, { ...performance, performanceId: 'p2' }])
      );
      syncs.find.mockReturnValue(
        query([
          {
            performanceId: 'p1',
            status: 'published',
            coverage: 0.95,
            method: 'auto-tab',
            revisionId: 'r1'
          }
        ])
      );
      const list = await svc.list('w1', 's1', undefined);
      expect(performances.find).toHaveBeenCalledWith({ workId: 'w1', hidden: { $ne: true } });
      expect(list[0].sync).toMatchObject({ status: 'published', coverage: 0.95, stale: true });
      expect(list[1].sync).toBeNull();
      expect(list[0].canEdit).toBe(false);
    });

    it('hides withheld sources and hidden performances from everyone but admins', async () => {
      sources.findOne.mockReturnValue(query({ ...source, visibility: 'withheld_dmca' }));
      await expect(svc.getSync('w1', 's1', 'p1', user)).rejects.toBeInstanceOf(NotFoundException);
      sources.findOne.mockReturnValue(query(source));
      performances.findOne.mockReturnValue(query({ ...performance, hidden: true }));
      await expect(svc.getSync('w1', 's1', 'p1', user)).rejects.toBeInstanceOf(NotFoundException);
      syncs.findOne.mockReturnValue(query(null));
      await expect(svc.getSync('w1', 's1', 'p1', admin)).resolves.toMatchObject({ sync: null });
    });
  });

  describe('saveSync', () => {
    const body = (extra: Record<string, unknown> = {}) => ({
      anchors: anchors(10),
      skips: [],
      occurrenceCount: 10,
      method: 'auto-tab',
      alignerVersion: 'dtw-1',
      revisionId: 'r2',
      publish: true,
      ...extra
    });

    beforeEach(() => {
      syncs.findOne.mockReturnValue(query(null));
      syncs.create.mockImplementation(async (doc) => ({ toObject: () => doc }));
    });

    it('publishes a confident automatic sync', async () => {
      const saved = await svc.saveSync('w1', 's1', 'p1', body(), user);
      expect(saved).toMatchObject({ status: 'published', coverage: 1, version: 1, stale: false });
      expect(syncs.create).toHaveBeenCalledWith(
        expect.objectContaining({ contributors: ['u1'], createdBy: 'u1', updatedBy: 'u1' })
      );
    });

    it('keeps a partial automatic sync as a draft, but publishes a person’s partial sync', async () => {
      const partial = { anchors: anchors(5), occurrenceCount: 10 };
      await expect(svc.saveSync('w1', 's1', 'p1', body(partial), user)).resolves.toMatchObject({
        status: 'draft',
        coverage: 0.5
      });
      await expect(
        svc.saveSync('w1', 's1', 'p1', body({ ...partial, method: 'tap' }), user)
      ).resolves.toMatchObject({
        status: 'published'
      });
      await expect(
        svc.saveSync('w1', 's1', 'p1', body({ publish: false }), user)
      ).resolves.toMatchObject({
        status: 'draft'
      });
    });

    it('rejects invalid syncs, unknown methods and revisions of other sources', async () => {
      await expect(
        svc.saveSync('w1', 's1', 'p1', body({ method: 'guess' }), user)
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        svc.saveSync(
          'w1',
          's1',
          'p1',
          body({
            anchors: [
              { m: 1, f: 0, t: 2 },
              { m: 0, f: 0, t: 3 }
            ]
          }),
          user
        )
      ).rejects.toMatchObject({ response: { errors: [expect.stringMatching(/forward/)] } });
      revisions.findOne.mockReturnValue(query(null));
      await expect(svc.saveSync('w1', 's1', 'p1', body(), user)).rejects.toThrow(/revision/);
    });

    describe('replacing a sync', () => {
      const current = {
        performanceId: 'p1',
        sourceId: 's1',
        version: 3,
        status: 'published',
        anchors: anchors(10),
        skips: [],
        occurrenceCount: 10,
        method: 'auto-tab',
        revisionId: 'r2',
        coverage: 1,
        updatedBy: 'u2',
        updatedAt: new Date('2026-12-01')
      };

      beforeEach(() => {
        syncs.findOne.mockReturnValue(query(current));
        syncs.findOneAndUpdate.mockReturnValue(query({ ...current, version: 4, updatedBy: 'u1' }));
      });

      it('needs the version it replaces', async () => {
        await expect(svc.saveSync('w1', 's1', 'p1', body(), user)).rejects.toBeInstanceOf(
          ConflictException
        );
        await expect(
          svc.saveSync('w1', 's1', 'p1', body({ baseVersion: 2 }), user)
        ).rejects.toMatchObject({
          response: { version: 3 }
        });
      });

      it('archives the old version and adds the contributor', async () => {
        await expect(
          svc.saveSync('w1', 's1', 'p1', body({ baseVersion: 3 }), user)
        ).resolves.toMatchObject({
          version: 4
        });
        expect(versions.updateOne).toHaveBeenCalledWith(
          { performanceId: 'p1', sourceId: 's1', version: 3 },
          { $setOnInsert: expect.objectContaining({ updatedBy: 'u2', status: 'published' }) },
          { upsert: true }
        );
        expect(syncs.findOneAndUpdate).toHaveBeenCalledWith(
          { performanceId: 'p1', sourceId: 's1', version: 3 },
          expect.objectContaining({ $addToSet: { contributors: 'u1' } }),
          { new: true }
        );
      });

      it('does not let an unconfident automatic sync replace a published one', async () => {
        await expect(
          svc.saveSync('w1', 's1', 'p1', body({ baseVersion: 3, anchors: anchors(5) }), user)
        ).rejects.toThrow(/confident/);
        expect(versions.updateOne).not.toHaveBeenCalled();
      });

      it('reports a lost race as a conflict', async () => {
        syncs.findOneAndUpdate.mockReturnValue(query(null));
        await expect(
          svc.saveSync('w1', 's1', 'p1', body({ baseVersion: 3 }), user)
        ).rejects.toBeInstanceOf(ConflictException);
      });

      it('lets admins list and revert versions', async () => {
        versions.find.mockReturnValue(query([{ version: 2, status: 'draft' }]));
        await expect(svc.listVersions('w1', 's1', 'p1', user)).rejects.toBeInstanceOf(
          ForbiddenException
        );
        await expect(svc.listVersions('w1', 's1', 'p1', admin)).resolves.toEqual([
          expect.objectContaining({ version: 2 })
        ]);
        versions.findOne.mockReturnValue(
          query({ ...current, version: 2, status: 'draft', coverage: 0.4 })
        );
        await svc.revertSync('w1', 's1', 'p1', 2, admin);
        expect(syncs.findOneAndUpdate).toHaveBeenCalledWith(
          { performanceId: 'p1', sourceId: 's1', version: 3 },
          {
            $set: expect.objectContaining({
              status: 'draft',
              coverage: 0.4,
              version: 4,
              updatedBy: 'a1'
            })
          },
          { new: true }
        );
      });
    });
  });
});
