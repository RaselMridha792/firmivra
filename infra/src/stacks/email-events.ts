import { Duration } from 'aws-cdk-lib';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as actions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as ses from 'aws-cdk-lib/aws-ses';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as subscriptions from 'aws-cdk-lib/aws-sns-subscriptions';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';
import { type EnvConfig, resourceName } from '../config';

/** The event queue's timing. */
export const EMAIL_EVENTS_QUEUE = {
  visibilityTimeoutSeconds: 120,
  maxReceiveCount: 5,
  retentionDays: 4,
  deadLetterRetentionDays: 14,
} as const;

export interface EmailEventsProps {
  config: EnvConfig;
  /** The email stack's configuration set, which every email the API sends goes through. */
  configurationSet: ses.IConfigurationSet;
  alarmTopic: sns.ITopic;
}

/**
 * What happened to each email after SES took it: delivered or bounced. SES publishes the events to
 * a topic, and the topic puts SES's own JSON (raw delivery, no SNS envelope) on a queue the API
 * reads. An event names the recipient and the subject, so the queue is encrypted, keeps a message
 * for days only, and nothing else can read it.
 */
export class EmailEvents extends Construct {
  readonly topic: sns.Topic;
  readonly queue: sqs.Queue;
  readonly deadLetterQueue: sqs.Queue;

  constructor(scope: Construct, id: string, props: EmailEventsProps) {
    super(scope, id);
    const { config, configurationSet, alarmTopic } = props;
    const name = (n: string) => resourceName(config, n);
    const q = EMAIL_EVENTS_QUEUE;

    // Not encrypted at rest: SES cannot publish to a topic under aws/sns, a customer managed key is
    // $1/month, and the topic stores nothing: it hands each event to the queue.
    this.topic = new sns.Topic(this, 'Topic', {
      topicName: name('email-events'),
      enforceSSL: true,
    });
    this.deadLetterQueue = new sqs.Queue(this, 'DeadLetters', {
      queueName: name('email-events-dlq'),
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
      retentionPeriod: Duration.days(q.deadLetterRetentionDays),
    });
    this.queue = new sqs.Queue(this, 'Queue', {
      queueName: name('email-events'),
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
      visibilityTimeout: Duration.seconds(q.visibilityTimeoutSeconds),
      receiveMessageWaitTime: Duration.seconds(20),
      retentionPeriod: Duration.days(q.retentionDays),
      deadLetterQueue: { queue: this.deadLetterQueue, maxReceiveCount: q.maxReceiveCount },
    });
    // Lets only this topic send to the queue; what SNS cannot deliver goes to the dead letters.
    this.topic.addSubscription(
      new subscriptions.SqsSubscription(this.queue, {
        rawMessageDelivery: true,
        deadLetterQueue: this.deadLetterQueue,
      }),
    );

    // Also lets SES publish to the topic, for this account and configuration set only.
    const destination = new ses.ConfigurationSetEventDestination(this, 'Destination', {
      configurationSetEventDestinationName: name('email-events'),
      configurationSet,
      destination: ses.EventDestination.snsTopic(this.topic),
      events: [ses.EmailSendingEvent.DELIVERY, ses.EmailSendingEvent.BOUNCE],
    });
    // SES checks that it may publish when the destination is made.
    destination.node.addDependency(this.topic);

    // No alarm on the queue's age yet: nothing reads it until the API's consumer is live.
    const alarm = new cloudwatch.Alarm(this, 'DeadLettersAlarm', {
      alarmName: name('email-events-dead-letters'),
      alarmDescription:
        'Email delivery events in the dead-letter queue. Stays in ALARM until the queue is redriven or purged.',
      metric: this.deadLetterQueue.metricApproximateNumberOfMessagesVisible({
        statistic: 'Maximum',
        period: Duration.minutes(5),
      }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      // SQS stops sending metrics on an idle queue: keep the state, never a false OK.
      treatMissingData: cloudwatch.TreatMissingData.IGNORE,
    });
    const notify = new actions.SnsAction(alarmTopic);
    alarm.addAlarmAction(notify);
    alarm.addOkAction(notify);
  }
}
