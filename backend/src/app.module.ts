import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { WorksModule } from './works/works.module';
import { UsersModule } from './users/users.module';
import { FossilModule } from './fossil/fossil.module';
import { ProgressModule } from './progress/progress.module';
import { SearchModule } from './search/search.module';
import { StorageModule } from './storage/storage.module';
import { ImslpModule } from './imslp/imslp.module';
import { AuthModule } from './auth/auth.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { BranchesModule } from './branches/branches.module';
import { NotificationsModule } from './notifications/notifications.module';
import { ApprovalsModule } from './approvals/approvals.module';
import { HealthModule } from './health/health.module';
import { ProjectsModule } from './projects/projects.module';
import { LegalModule } from './legal/legal.module';
import { PdmxModule } from './pdmx/pdmx.module';
import { ChangeReviewsModule } from './change-reviews/change-reviews.module';
import { ScannerModule } from './scanner/scanner.module';
import { OperationsModule } from './operations/operations.module';
import { PerformancesModule } from './performances/performances.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true
    }),
    OperationsModule,
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const uri = config.get<string>('MONGO_URI', 'mongodb://localhost:27017/ourtextscores');

        return {
          uri,
          autoIndex: config.get<string>('MONGO_AUTO_INDEX', 'false') === 'true'
        };
      }
    }),
    StorageModule,
    ImslpModule,
    AuthModule,
    AnalyticsModule,
    BranchesModule,
    NotificationsModule,
    WorksModule,
    UsersModule,
    FossilModule,
    ProgressModule,
    SearchModule,
    HealthModule,
    ApprovalsModule,
    ProjectsModule,
    LegalModule,
    PdmxModule,
    ChangeReviewsModule,
    ScannerModule,
    PerformancesModule
  ]
})
export class AppModule {}
