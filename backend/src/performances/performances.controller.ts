import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards
} from '@nestjs/common';
import { ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthOptionalGuard } from '../auth/guards/auth-optional.guard';
import { AuthRequiredGuard } from '../auth/guards/auth-required.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type { RequestUser } from '../auth/types/auth-user';
import {
  PerformancesService,
  type AddPerformanceBody,
  type SaveSyncBody
} from './performances.service';

@ApiTags('performances')
@Controller('works/:workId')
export class PerformancesController {
  constructor(private readonly performances: PerformancesService) {}

  @Get('performances')
  @UseGuards(AuthOptionalGuard)
  @ApiOperation({
    summary: 'List performances of a work',
    description:
      'YouTube performances of the work. With sourceId, each has a summary of its sync to that source.'
  })
  @ApiParam({ name: 'workId', description: 'Work ID', example: '164349' })
  @ApiQuery({ name: 'sourceId', required: false })
  @ApiResponse({ status: 200, description: 'Performances' })
  list(
    @Param('workId') workId: string,
    @Query('sourceId') sourceId: string | undefined,
    @CurrentUser() user?: RequestUser
  ) {
    return this.performances.list(workId, sourceId || undefined, user);
  }

  @Post('performances')
  @UseGuards(AuthRequiredGuard)
  @ApiOperation({
    summary: 'Add a performance',
    description:
      'Body: { url, performer?, recordedYear?, startSec? }. The server reads title and channel from YouTube oEmbed and rejects duplicates and videos that cannot be embedded.'
  })
  @ApiParam({ name: 'workId', description: 'Work ID', example: '164349' })
  @ApiResponse({ status: 201, description: 'Performance added' })
  @ApiResponse({ status: 409, description: 'Already listed for this work' })
  add(
    @Param('workId') workId: string,
    @Body() body: AddPerformanceBody,
    @CurrentUser() user: RequestUser
  ) {
    return this.performances.add(workId, body ?? {}, user);
  }

  @Patch('performances/:performanceId')
  @UseGuards(AuthRequiredGuard)
  @ApiOperation({
    summary: 'Edit a performance',
    description: 'performer, recordedYear, startSec (who added it, or an admin); hidden (admin).'
  })
  update(
    @Param('workId') workId: string,
    @Param('performanceId') performanceId: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: RequestUser
  ) {
    return this.performances.update(workId, performanceId, body ?? {}, user);
  }

  @Delete('performances/:performanceId')
  @UseGuards(AuthRequiredGuard)
  @ApiOperation({ summary: 'Remove a performance and its syncs (who added it, or an admin)' })
  remove(
    @Param('workId') workId: string,
    @Param('performanceId') performanceId: string,
    @CurrentUser() user: RequestUser
  ) {
    return this.performances.remove(workId, performanceId, user);
  }

  @Get('sources/:sourceId/performances/:performanceId/sync')
  @UseGuards(AuthOptionalGuard)
  @ApiOperation({
    summary: 'Get the sync between a source and a performance',
    description:
      'Anchors (m: occurrence index in playback order, f: fraction through it, t: video seconds) and skips.'
  })
  getSync(
    @Param('workId') workId: string,
    @Param('sourceId') sourceId: string,
    @Param('performanceId') performanceId: string,
    @CurrentUser() user?: RequestUser
  ) {
    return this.performances.getSync(workId, sourceId, performanceId, user);
  }

  @Put('sources/:sourceId/performances/:performanceId/sync')
  @UseGuards(AuthRequiredGuard)
  @ApiOperation({
    summary: 'Save a sync',
    description:
      'Body: { anchors, skips?, occurrenceCount, method, alignerVersion?, revisionId, publish, baseVersion? }. Automatic syncs publish only above the coverage threshold. baseVersion must name the version being replaced.'
  })
  @ApiResponse({ status: 409, description: 'The sync changed since it was loaded' })
  saveSync(
    @Param('workId') workId: string,
    @Param('sourceId') sourceId: string,
    @Param('performanceId') performanceId: string,
    @Body() body: SaveSyncBody,
    @CurrentUser() user: RequestUser
  ) {
    return this.performances.saveSync(workId, sourceId, performanceId, body ?? {}, user);
  }

  @Get('sources/:sourceId/performances/:performanceId/sync/versions')
  @UseGuards(AuthRequiredGuard)
  @ApiOperation({ summary: 'Earlier versions of a sync (admin)' })
  versions(
    @Param('workId') workId: string,
    @Param('sourceId') sourceId: string,
    @Param('performanceId') performanceId: string,
    @CurrentUser() user: RequestUser
  ) {
    return this.performances.listVersions(workId, sourceId, performanceId, user);
  }

  @Post('sources/:sourceId/performances/:performanceId/sync/revert')
  @UseGuards(AuthRequiredGuard)
  @ApiOperation({ summary: 'Put an earlier version of a sync back (admin). Body: { version }' })
  revert(
    @Param('workId') workId: string,
    @Param('sourceId') sourceId: string,
    @Param('performanceId') performanceId: string,
    @Body() body: { version?: unknown },
    @CurrentUser() user: RequestUser
  ) {
    return this.performances.revertSync(
      workId,
      sourceId,
      performanceId,
      Number(body?.version),
      user
    );
  }
}
