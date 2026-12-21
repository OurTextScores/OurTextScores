import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

/** A video of a performance of a work. Added once, it serves every source of the work. */
@Schema({ collection: 'performances', timestamps: true })
export class Performance {
  @Prop({ required: true, unique: true, trim: true })
  performanceId!: string;

  @Prop({ required: true, index: true, trim: true })
  workId!: string;

  @Prop({ required: true, enum: ['youtube'], default: 'youtube' })
  provider!: 'youtube';

  @Prop({ required: true, trim: true })
  videoId!: string;

  @Prop({ required: true, trim: true })
  title!: string;

  @Prop({ trim: true })
  channelTitle?: string;

  @Prop({ trim: true })
  thumbnailUrl?: string;

  /** Free text, editable: "Martha Argerich". */
  @Prop({ trim: true })
  performer?: string;

  @Prop()
  recordedYear?: number;

  /** Where this work begins in a longer video. */
  @Prop()
  startSec?: number;

  @Prop({ required: true, enum: ['ok', 'removed', 'not_embeddable'], default: 'ok' })
  availability!: 'ok' | 'removed' | 'not_embeddable';

  @Prop({ type: Date })
  availabilityCheckedAt?: Date;

  @Prop({ required: true, trim: true })
  addedBy!: string;

  @Prop({ default: false })
  hidden?: boolean;

  createdAt?: Date;
  updatedAt?: Date;
}

export type PerformanceDocument = HydratedDocument<Performance>;
export const PerformanceSchema = SchemaFactory.createForClass(Performance);
PerformanceSchema.index({ workId: 1, provider: 1, videoId: 1 }, { unique: true });
