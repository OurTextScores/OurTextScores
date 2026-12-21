import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type SyncMethod = 'auto-tab' | 'auto-mic' | 'tap' | 'mixed';
export const SYNC_METHODS: readonly SyncMethod[] = ['auto-tab', 'auto-mic', 'tap', 'mixed'];

class SyncFields {
  /** (m, f): occurrence index in playback order and fraction through it; t: video seconds; c: confidence. */
  @Prop({ type: [{ _id: false, m: Number, f: Number, t: Number, c: Number }], required: true })
  anchors!: { m: number; f: number; t: number; c?: number }[];

  @Prop({ type: [{ _id: false, fromM: Number, toM: Number }], default: [] })
  skips!: { fromM: number; toM: number }[];

  /** Occurrences in the score's playback order when the anchors were made. */
  @Prop({ required: true })
  occurrenceCount!: number;

  @Prop({ required: true, enum: SYNC_METHODS })
  method!: SyncMethod;

  @Prop({ trim: true })
  alignerVersion?: string;

  /** Source revision the anchors were made against. */
  @Prop({ required: true, trim: true })
  revisionId!: string;

  @Prop({ required: true, enum: ['draft', 'published'] })
  status!: 'draft' | 'published';

  @Prop({ required: true })
  coverage!: number;

  @Prop({ required: true, trim: true })
  updatedBy!: string;
}

/** The time map from one source's score to one performance's video. */
@Schema({ collection: 'performance_syncs', timestamps: true })
export class PerformanceSync extends SyncFields {
  @Prop({ required: true, trim: true })
  performanceId!: string;

  @Prop({ required: true, index: true, trim: true })
  workId!: string;

  @Prop({ required: true, index: true, trim: true })
  sourceId!: string;

  /** Increments on every save; a save names the version it replaces. */
  @Prop({ required: true, default: 1 })
  version!: number;

  @Prop({ type: [String], default: [] })
  contributors!: string[];

  @Prop({ required: true, trim: true })
  createdBy!: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export type PerformanceSyncDocument = HydratedDocument<PerformanceSync>;
export const PerformanceSyncSchema = SchemaFactory.createForClass(PerformanceSync);
PerformanceSyncSchema.index({ performanceId: 1, sourceId: 1 }, { unique: true });

/** A replaced version of a sync, kept so an admin can revert a bad edit. */
@Schema({
  collection: 'performance_sync_versions',
  timestamps: { createdAt: 'replacedAt', updatedAt: false }
})
export class PerformanceSyncVersion extends SyncFields {
  @Prop({ required: true, trim: true })
  performanceId!: string;

  @Prop({ required: true, trim: true })
  sourceId!: string;

  @Prop({ required: true })
  version!: number;

  @Prop({ type: Date, required: true })
  savedAt!: Date;

  replacedAt?: Date;
}

export type PerformanceSyncVersionDocument = HydratedDocument<PerformanceSyncVersion>;
export const PerformanceSyncVersionSchema = SchemaFactory.createForClass(PerformanceSyncVersion);
PerformanceSyncVersionSchema.index(
  { performanceId: 1, sourceId: 1, version: -1 },
  { unique: true }
);
