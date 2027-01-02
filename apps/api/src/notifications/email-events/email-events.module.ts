import { Module } from '@nestjs/common';
import { CommunicationsModule } from '../../communications/communications.module.js';
import { type ScanQueue, SqsScanQueue } from '../../storage/scan-queue/sqs-scan-queue.js';
import { EMAIL_EVENTS_CONFIG, type EmailEventsConfig, loadEmailEventsConfig } from './config.js';
import { EMAIL_EVENTS_QUEUE, EmailEventsConsumer } from './email-events.consumer.js';
import { EmailEventRecorder } from './email-events.service.js';

/** Stands in when no queue is set: the consumer never polls, so nothing calls it. */
const NO_QUEUE: ScanQueue = {
  receive: () => Promise.reject(new Error('No email events queue (EMAIL_EVENTS_QUEUE_URL unset)')),
  delete: () => Promise.reject(new Error('No email events queue')),
  retryAfter: () => Promise.reject(new Error('No email events queue')),
};

/**
 * Clients Review 3 R01: SES's delivered and bounced events for the outbox's emails. The SQS
 * queue is read with the same client as the scan results queue (receive one, long poll, delete).
 */
@Module({
  imports: [CommunicationsModule],
  providers: [
    { provide: EMAIL_EVENTS_CONFIG, useFactory: () => loadEmailEventsConfig() },
    {
      provide: EMAIL_EVENTS_QUEUE,
      inject: [EMAIL_EVENTS_CONFIG],
      useFactory: (config: EmailEventsConfig): ScanQueue =>
        config.queue ? SqsScanQueue.create(config.queue.url, config.queue.region) : NO_QUEUE,
    },
    EmailEventRecorder,
    EmailEventsConsumer,
  ],
  exports: [EmailEventRecorder],
})
export class EmailEventsModule {}
