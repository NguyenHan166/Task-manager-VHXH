import { Global, Module } from '@nestjs/common';
import { RequestContextService } from '../../common/http/request-context.service';
import { OperationsMetricsService } from './operations-metrics.service';
import { SystemErrorLogService } from './system-error-log.service';

@Global()
@Module({
  providers: [
    OperationsMetricsService,
    RequestContextService,
    SystemErrorLogService,
  ],
  exports: [
    OperationsMetricsService,
    RequestContextService,
    SystemErrorLogService,
  ],
})
export class ObservabilityModule {}
