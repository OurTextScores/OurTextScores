import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth/auth.module';
import { Work, WorkSchema } from '../works/schemas/work.schema';
import { Source, SourceSchema } from '../works/schemas/source.schema';
import { SourceRevision, SourceRevisionSchema } from '../works/schemas/source-revision.schema';
import { Performance, PerformanceSchema } from './schemas/performance.schema';
import {
  PerformanceSync,
  PerformanceSyncSchema,
  PerformanceSyncVersion,
  PerformanceSyncVersionSchema
} from './schemas/performance-sync.schema';
import { PerformancesController } from './performances.controller';
import { PerformancesService } from './performances.service';
import { YoutubeOembedService } from './youtube-oembed.service';

@Module({
  imports: [
    AuthModule,
    MongooseModule.forFeature([
      { name: Performance.name, schema: PerformanceSchema },
      { name: PerformanceSync.name, schema: PerformanceSyncSchema },
      { name: PerformanceSyncVersion.name, schema: PerformanceSyncVersionSchema },
      { name: Work.name, schema: WorkSchema },
      { name: Source.name, schema: SourceSchema },
      { name: SourceRevision.name, schema: SourceRevisionSchema }
    ])
  ],
  providers: [PerformancesService, YoutubeOembedService],
  controllers: [PerformancesController]
})
export class PerformancesModule {}
