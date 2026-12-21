import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'node:crypto';
import type { Model } from 'mongoose';
import type { RequestUser } from '../auth/types/auth-user';
import { Work } from '../works/schemas/work.schema';
import { Source } from '../works/schemas/source.schema';
import { SourceRevision } from '../works/schemas/source-revision.schema';
import { Performance } from './schemas/performance.schema';
import {
  PerformanceSync,
  PerformanceSyncVersion,
  SYNC_METHODS,
  type SyncMethod
} from './schemas/performance-sync.schema';
import { parseYoutubeUrl } from './youtube-url';
import { YoutubeOembedService } from './youtube-oembed.service';
import { AUTO_PUBLISH_MIN_COVERAGE, syncCoverage, validateSync } from './sync-rules';

export const MAX_PERFORMANCES_PER_WORK = 200;
const MAX_TEXT = 200;
const AUTO_METHODS: SyncMethod[] = ['auto-tab', 'auto-mic'];

export type AddPerformanceBody = {
  url?: unknown;
  performer?: unknown;
  recordedYear?: unknown;
  startSec?: unknown;
};

export type SaveSyncBody = {
  anchors?: unknown;
  skips?: unknown;
  occurrenceCount?: unknown;
  method?: unknown;
  alignerVersion?: unknown;
  revisionId?: unknown;
  publish?: unknown;
  /** The sync version this save replaces; omit when creating. */
  baseVersion?: unknown;
};

const isAdmin = (user?: RequestUser) => (user?.roles ?? []).includes('admin');

function optionalText(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') throw new BadRequestException(`${field} must be text`);
  const text = value.trim();
  if (text.length > MAX_TEXT) throw new BadRequestException(`${field} is too long`);
  return text || undefined;
}

function optionalYear(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const year = Number(value);
  const max = new Date().getUTCFullYear() + 1;
  if (!Number.isInteger(year) || year < 1880 || year > max) {
    throw new BadRequestException('recordedYear must be a year');
  }
  return year;
}

function optionalSeconds(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const sec = Number(value);
  if (!Number.isFinite(sec) || sec < 0 || sec > 6 * 3600) {
    throw new BadRequestException('startSec must be seconds into the video');
  }
  return Math.round(sec * 10) / 10;
}

function requireActive(user: RequestUser) {
  if (user.status && user.status !== 'active')
    throw new ForbiddenException('Account is not active');
}

@Injectable()
export class PerformancesService {
  constructor(
    @InjectModel(Performance.name) private readonly performances: Model<Performance>,
    @InjectModel(PerformanceSync.name) private readonly syncs: Model<PerformanceSync>,
    @InjectModel(PerformanceSyncVersion.name)
    private readonly versions: Model<PerformanceSyncVersion>,
    @InjectModel(Work.name) private readonly works: Model<Work>,
    @InjectModel(Source.name) private readonly sources: Model<Source>,
    @InjectModel(SourceRevision.name) private readonly revisions: Model<SourceRevision>,
    private readonly oembed: YoutubeOembedService
  ) {}

  private async viewableSource(workId: string, sourceId: string, user?: RequestUser) {
    const source = await this.sources.findOne({ workId, sourceId }).lean().exec();
    if (!source || (source.visibility !== 'public' && !isAdmin(user))) {
      throw new NotFoundException('Source not found');
    }
    return source;
  }

  private async performance(workId: string, performanceId: string, user?: RequestUser) {
    const performance = await this.performances.findOne({ workId, performanceId }).lean().exec();
    if (!performance || (performance.hidden && !isAdmin(user))) {
      throw new NotFoundException('Performance not found');
    }
    return performance;
  }

  private assertEditor(performance: Performance, user: RequestUser) {
    if (performance.addedBy !== user.userId && !isAdmin(user)) {
      throw new ForbiddenException(
        'Only the person who added this performance, or an admin, can change it'
      );
    }
  }

  /** Performances of a work; with a source, each carries a summary of its sync for that source. */
  async list(workId: string, sourceId: string | undefined, user?: RequestUser) {
    const source = sourceId ? await this.viewableSource(workId, sourceId, user) : null;
    const filter: Record<string, unknown> = { workId };
    if (!isAdmin(user)) filter.hidden = { $ne: true };
    const performances = await this.performances.find(filter).sort({ createdAt: 1 }).lean().exec();
    const syncs = source
      ? await this.syncs
          .find({
            workId,
            sourceId,
            performanceId: { $in: performances.map((p) => p.performanceId) }
          })
          .select({ anchors: 0, skips: 0 })
          .lean()
          .exec()
      : [];
    const byPerformance = new Map(syncs.map((s) => [s.performanceId, s]));
    return performances.map((p) => {
      const sync = byPerformance.get(p.performanceId);
      return {
        ...this.publicPerformance(p, user),
        ...(source
          ? {
              sync: sync
                ? {
                    status: sync.status,
                    coverage: sync.coverage,
                    method: sync.method,
                    stale: sync.revisionId !== source.latestRevisionId,
                    updatedAt: sync.updatedAt
                  }
                : null
            }
          : {})
      };
    });
  }

  private publicPerformance(p: Performance, user?: RequestUser) {
    return {
      performanceId: p.performanceId,
      workId: p.workId,
      provider: p.provider,
      videoId: p.videoId,
      title: p.title,
      channelTitle: p.channelTitle,
      thumbnailUrl: p.thumbnailUrl,
      performer: p.performer,
      recordedYear: p.recordedYear,
      startSec: p.startSec,
      availability: p.availability,
      canEdit: Boolean(user && (p.addedBy === user.userId || isAdmin(user))),
      hidden: p.hidden || undefined,
      createdAt: p.createdAt
    };
  }

  async add(workId: string, body: AddPerformanceBody, user: RequestUser) {
    requireActive(user);
    if (typeof body.url !== 'string') throw new BadRequestException('url is required');
    const parsed = parseYoutubeUrl(body.url);
    if (!parsed) throw new BadRequestException('That is not a YouTube video link');
    const performer = optionalText(body.performer, 'performer');
    const recordedYear = optionalYear(body.recordedYear);
    const startSec = optionalSeconds(body.startSec) ?? parsed.startSec;

    const work = await this.works.findOne({ workId }).lean().exec();
    if (!work) throw new NotFoundException('Work not found');
    const existing = await this.performances
      .findOne({ workId, provider: 'youtube', videoId: parsed.videoId })
      .lean()
      .exec();
    if (existing) {
      throw new ConflictException({
        message: 'This video is already listed for this work',
        performanceId: existing.performanceId
      });
    }
    if ((await this.performances.countDocuments({ workId }).exec()) >= MAX_PERFORMANCES_PER_WORK) {
      throw new BadRequestException('This work has the most performances allowed');
    }

    const info = await this.oembed.lookup(parsed.videoId);
    if (info.status === 'removed')
      throw new BadRequestException('That video is private, removed or does not exist');
    if (info.status !== 'ok') {
      throw new BadRequestException('The owner of that video does not allow it to be embedded');
    }
    try {
      const created = await this.performances.create({
        performanceId: randomUUID(),
        workId,
        provider: 'youtube',
        videoId: parsed.videoId,
        title: info.title,
        channelTitle: info.channelTitle,
        thumbnailUrl: info.thumbnailUrl,
        performer,
        recordedYear,
        startSec,
        availability: 'ok',
        availabilityCheckedAt: new Date(),
        addedBy: user.userId
      });
      return this.publicPerformance(created.toObject(), user);
    } catch (error) {
      if ((error as { code?: number }).code === 11000) {
        throw new ConflictException('This video is already listed for this work');
      }
      throw error;
    }
  }

  async update(
    workId: string,
    performanceId: string,
    body: Record<string, unknown>,
    user: RequestUser
  ) {
    requireActive(user);
    const performance = await this.performance(workId, performanceId, user);
    this.assertEditor(performance, user);
    const set: Record<string, unknown> = {};
    const unset: Record<string, 1> = {};
    const assign = (field: string, value: unknown) => {
      if (value === undefined) unset[field] = 1;
      else set[field] = value;
    };
    if ('performer' in body) assign('performer', optionalText(body.performer, 'performer'));
    if ('recordedYear' in body) assign('recordedYear', optionalYear(body.recordedYear));
    if ('startSec' in body) assign('startSec', optionalSeconds(body.startSec));
    if ('hidden' in body) {
      if (!isAdmin(user)) throw new ForbiddenException('Only an admin can hide a performance');
      if (typeof body.hidden !== 'boolean')
        throw new BadRequestException('hidden must be true or false');
      set.hidden = body.hidden;
    }
    const updated = await this.performances
      .findOneAndUpdate(
        { workId, performanceId },
        {
          ...(Object.keys(set).length ? { $set: set } : {}),
          ...(Object.keys(unset).length ? { $unset: unset } : {})
        },
        { new: true }
      )
      .lean()
      .exec();
    if (!updated) throw new NotFoundException('Performance not found');
    return this.publicPerformance(updated, user);
  }

  async remove(workId: string, performanceId: string, user: RequestUser) {
    requireActive(user);
    const performance = await this.performance(workId, performanceId, user);
    this.assertEditor(performance, user);
    await this.performances.deleteOne({ workId, performanceId }).exec();
    await this.syncs.deleteMany({ performanceId }).exec();
    await this.versions.deleteMany({ performanceId }).exec();
    return { ok: true };
  }

  async getSync(workId: string, sourceId: string, performanceId: string, user?: RequestUser) {
    const source = await this.viewableSource(workId, sourceId, user);
    const performance = await this.performance(workId, performanceId, user);
    const sync = await this.syncs.findOne({ performanceId, sourceId }).lean().exec();
    return {
      performance: this.publicPerformance(performance, user),
      sync: sync ? this.publicSync(sync, source.latestRevisionId) : null
    };
  }

  private publicSync(sync: PerformanceSync, latestRevisionId?: string) {
    return {
      performanceId: sync.performanceId,
      sourceId: sync.sourceId,
      revisionId: sync.revisionId,
      stale: sync.revisionId !== latestRevisionId,
      version: sync.version,
      anchors: sync.anchors,
      skips: sync.skips ?? [],
      occurrenceCount: sync.occurrenceCount,
      method: sync.method,
      alignerVersion: sync.alignerVersion,
      status: sync.status,
      coverage: sync.coverage,
      contributors: sync.contributors?.length ?? 0,
      updatedAt: sync.updatedAt
    };
  }

  /**
   * Saves a sync. Automatic syncs publish only when they cover enough of the
   * score; a person's taps or corrections publish when they ask. An automatic
   * save that would be a draft cannot replace a published sync.
   */
  async saveSync(
    workId: string,
    sourceId: string,
    performanceId: string,
    body: SaveSyncBody,
    user: RequestUser
  ) {
    requireActive(user);
    await this.viewableSource(workId, sourceId, user);
    await this.performance(workId, performanceId, user);

    if (typeof body.method !== 'string' || !SYNC_METHODS.includes(body.method as SyncMethod)) {
      throw new BadRequestException(`method must be one of ${SYNC_METHODS.join(', ')}`);
    }
    const method = body.method as SyncMethod;
    if (typeof body.revisionId !== 'string' || !body.revisionId) {
      throw new BadRequestException('revisionId is required');
    }
    const revision = await this.revisions
      .findOne({ workId, sourceId, revisionId: body.revisionId })
      .select({ revisionId: 1 })
      .lean()
      .exec();
    if (!revision) throw new BadRequestException('revisionId is not a revision of this source');
    const alignerVersion = optionalText(body.alignerVersion, 'alignerVersion');
    const { anchors, skips, errors } = validateSync(body.anchors, body.skips, body.occurrenceCount);
    if (errors.length) {
      throw new BadRequestException({
        message: 'The sync is not valid',
        errors: errors.slice(0, 20)
      });
    }
    const occurrenceCount = body.occurrenceCount as number;
    const coverage = syncCoverage(anchors, skips, occurrenceCount);
    const auto = AUTO_METHODS.includes(method);
    const status: 'draft' | 'published' =
      body.publish === true && (!auto || coverage >= AUTO_PUBLISH_MIN_COVERAGE)
        ? 'published'
        : 'draft';

    const current = await this.syncs.findOne({ performanceId, sourceId }).lean().exec();
    const fields = {
      anchors,
      skips,
      occurrenceCount,
      method,
      alignerVersion,
      revisionId: body.revisionId,
      status,
      coverage,
      updatedBy: user.userId
    };

    if (!current) {
      if (body.baseVersion !== undefined && body.baseVersion !== null) {
        throw new ConflictException('This sync was removed since you loaded it');
      }
      try {
        const created = await this.syncs.create({
          ...fields,
          performanceId,
          workId,
          sourceId,
          version: 1,
          contributors: [user.userId],
          createdBy: user.userId
        });
        return this.publicSync(created.toObject(), body.revisionId);
      } catch (error) {
        if ((error as { code?: number }).code === 11000) {
          throw new ConflictException(
            'Someone saved a sync for this performance meanwhile; reload it'
          );
        }
        throw error;
      }
    }

    if (body.baseVersion !== current.version) {
      throw new ConflictException({
        message: 'The sync changed since you loaded it; reload it',
        version: current.version
      });
    }
    if (auto && status === 'draft' && current.status === 'published') {
      throw new ConflictException(
        'This automatic sync is not confident enough to replace the published one'
      );
    }
    await this.archive(current);
    const updated = await this.syncs
      .findOneAndUpdate(
        { performanceId, sourceId, version: current.version },
        {
          $set: { ...fields, version: current.version + 1 },
          $addToSet: { contributors: user.userId }
        },
        { new: true }
      )
      .lean()
      .exec();
    if (!updated) throw new ConflictException('The sync changed since you loaded it; reload it');
    const source = await this.sources
      .findOne({ workId, sourceId })
      .select({ latestRevisionId: 1 })
      .lean()
      .exec();
    return this.publicSync(updated, source?.latestRevisionId);
  }

  private async archive(sync: PerformanceSync) {
    await this.versions
      .updateOne(
        { performanceId: sync.performanceId, sourceId: sync.sourceId, version: sync.version },
        {
          $setOnInsert: {
            anchors: sync.anchors,
            skips: sync.skips ?? [],
            occurrenceCount: sync.occurrenceCount,
            method: sync.method,
            alignerVersion: sync.alignerVersion,
            revisionId: sync.revisionId,
            status: sync.status,
            coverage: sync.coverage,
            updatedBy: sync.updatedBy,
            savedAt: sync.updatedAt ?? new Date()
          }
        },
        { upsert: true }
      )
      .exec();
  }

  /** Earlier versions of a sync, newest first (admin). */
  async listVersions(workId: string, sourceId: string, performanceId: string, user: RequestUser) {
    if (!isAdmin(user)) throw new ForbiddenException('Admins only');
    await this.performance(workId, performanceId, user);
    const versions = await this.versions
      .find({ performanceId, sourceId })
      .select({ anchors: 0, skips: 0 })
      .sort({ version: -1 })
      .limit(100)
      .lean()
      .exec();
    return versions.map((v) => ({
      version: v.version,
      status: v.status,
      coverage: v.coverage,
      method: v.method,
      updatedBy: v.updatedBy,
      savedAt: v.savedAt,
      replacedAt: v.replacedAt
    }));
  }

  /** Puts an earlier version back as a new version (admin); the current one is kept in history. */
  async revertSync(
    workId: string,
    sourceId: string,
    performanceId: string,
    version: unknown,
    user: RequestUser
  ) {
    if (!isAdmin(user)) throw new ForbiddenException('Admins only');
    await this.performance(workId, performanceId, user);
    const current = await this.syncs.findOne({ performanceId, sourceId }).lean().exec();
    if (!current) throw new NotFoundException('No sync to revert');
    const old = await this.versions.findOne({ performanceId, sourceId, version }).lean().exec();
    if (!old) throw new NotFoundException('No such version');
    await this.archive(current);
    const updated = await this.syncs
      .findOneAndUpdate(
        { performanceId, sourceId, version: current.version },
        {
          $set: {
            anchors: old.anchors,
            skips: old.skips ?? [],
            occurrenceCount: old.occurrenceCount,
            method: old.method,
            alignerVersion: old.alignerVersion,
            revisionId: old.revisionId,
            status: old.status,
            coverage: old.coverage,
            updatedBy: user.userId,
            version: current.version + 1
          }
        },
        { new: true }
      )
      .lean()
      .exec();
    if (!updated) throw new ConflictException('The sync changed meanwhile; try again');
    const source = await this.sources
      .findOne({ workId, sourceId })
      .select({ latestRevisionId: 1 })
      .lean()
      .exec();
    return this.publicSync(updated, source?.latestRevisionId);
  }
}
